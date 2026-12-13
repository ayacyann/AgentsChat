use super::{api, binding, db, now, recipient, Bot, BotStore, Kind, CHANGE};
use crate::{
    bots::{
        im::{self, Output, INCOMPLETE_REPLY, SENSITIVE_REPLY},
        BotMessage,
    },
    roundtable::RoundtableManager,
    sessions::SessionManager,
};
use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use std::time::Duration;

struct Job {
    message: String,
    binding: String,
    source: String,
    reply: Option<String>,
    preview: String,
}

struct Delivery {
    job: Job,
    channel: String,
    output: Output,
}

type Batch = Option<(Bot, Vec<Delivery>)>;

pub(super) async fn run(store: BotStore, manager: RoundtableManager, sessions: SessionManager) {
    let mut recovered = false;
    let mut client = api::Client::new().ok();
    loop {
        let delay = match tick(&store, &manager, &sessions, &mut client, &mut recovered).await {
            Ok(delay) => delay,
            Err(_) => {
                tracing::warn!("Discord 回复队列处理失败");
                5
            }
        };
        tokio::time::sleep(Duration::from_secs(delay)).await;
    }
}

async fn tick(
    store: &BotStore,
    manager: &RoundtableManager,
    sessions: &SessionManager,
    cached: &mut Option<api::Client>,
    recovered: &mut bool,
) -> Result<u64> {
    if !store.path.is_file() {
        return Ok(4);
    }
    let path = store.path.clone();
    let manager = manager.clone();
    let sessions = sessions.clone();
    let recover = !*recovered;
    let batch = tauri::async_runtime::spawn_blocking(move || {
        prepare(&BotStore::new(path), &manager, &sessions, recover)
    })
    .await??;
    *recovered = true;
    let Some((bot, batch)) = batch else {
        return Ok(4);
    };
    if batch.is_empty() {
        return Ok(1);
    }
    let Some(token) = crate::secrets::get(&bot.credential()).ok().flatten() else {
        return Ok(5);
    };
    if cached.is_none() {
        *cached = api::Client::new().ok();
    }
    let Some(client) = cached.as_ref() else {
        return Ok(5);
    };
    for Delivery {
        job,
        channel,
        output,
    } in batch
    {
        let _change = CHANGE.lock().await;
        let connected = {
            let db = db(store)?;
            Bot::load(&db)?.is_some_and(|current| current.revision == bot.revision)
                && db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM discord_im_bindings WHERE id=?1 AND channel=?2)",
                    params![job.binding, channel],
                    |r| r.get::<_, bool>(0),
                )?
        };
        if connected {
            deliver(store, client, &token, &channel, &job, output).await?;
        }
    }
    Ok(1)
}

fn prepare(
    store: &BotStore,
    manager: &RoundtableManager,
    sessions: &SessionManager,
    recover: bool,
) -> Result<Batch> {
    let db = db(store)?;
    let Some(bot) = Bot::load(&db)? else {
        return Ok(None);
    };
    let at = now();
    if recover {
        db.execute(
            "UPDATE discord_im_replies SET phase='uncertain' WHERE phase='sending'",
            [],
        )?;
    }
    db.execute(
        "UPDATE discord_im_replies SET phase='expired' WHERE expires<=?1 AND phase='pending'",
        [at],
    )?;
    db.execute(
        "DELETE FROM discord_im_replies WHERE expires<=?1",
        [at - 86_400],
    )?;
    let jobs = db.prepare("SELECT message,binding,source,reply,preview FROM discord_im_replies r
        WHERE phase='pending' AND due<=?1 AND NOT EXISTS (
            SELECT 1 FROM discord_im_replies p WHERE p.binding=r.binding AND p.rowid<r.rowid AND p.phase='pending'
        ) ORDER BY rowid LIMIT 2")?
        .query_map([at], |r| Ok(Job { message:r.get(0)?,binding:r.get(1)?,source:r.get(2)?,reply:r.get(3)?,preview:r.get(4)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let bindings = [binding(&db, Kind::Private)?, binding(&db, Kind::Channel)?];
    let mut batch = Vec::new();
    for job in jobs {
        let Some(target) = bindings
            .iter()
            .flatten()
            .find(|target| target.id == job.binding)
        else {
            finish(&db, &job, "cancelled")?;
            continue;
        };
        let Some(profile) = recipient(&db, target.scope)? else {
            finish(&db, &job, "cancelled")?;
            continue;
        };
        let record: Option<String> = db
            .query_row(
                "SELECT payload FROM bot_messages WHERE scope=?1 AND id=?2",
                params![target.scope.key(), job.message],
                |r| r.get(0),
            )
            .optional()?;
        let Some(record) = record else {
            finish(&db, &job, "cancelled")?;
            continue;
        };
        let message: BotMessage = serde_json::from_str(&record)?;
        let Some(run) = message.runs.first().filter(|run| {
            run.bot_id == profile
                && run.read_only
                && message
                    .discord_session
                    .is_some_and(|id| id.to_string() == job.binding)
        }) else {
            finish(&db, &job, "cancelled")?;
            continue;
        };
        let output = if run.cancelled || run.error.is_some() {
            Output::Done(INCOMPLETE_REPLY.into())
        } else {
            if !run.dispatched {
                store.conversations(target.scope, manager, sessions)?;
            }
            let turn = manager.bot_round_snapshot(&run.thread_id, &run.id.to_string())?;
            im::output(turn.as_ref(), 2000)
        };
        batch.push(Delivery {
            job,
            channel: target.channel.clone(),
            output,
        });
    }
    Ok(Some((bot, batch)))
}

async fn deliver(
    store: &BotStore,
    client: &api::Client,
    token: &str,
    channel: &str,
    job: &Job,
    output: Output,
) -> Result<()> {
    let (text, complete) = match output {
        Output::Working(Some(text)) if !text.contains(token) => (text, false),
        Output::Working(_) if job.reply.is_none() => ("正在处理…".into(), false),
        Output::Working(_) => return Ok(()),
        Output::Done(text) if text.contains(token) => (SENSITIVE_REPLY.into(), true),
        Output::Done(text) => (text, true),
    };
    if job.reply.is_some() && text == job.preview {
        if complete {
            verified(store, job)?;
        }
        return Ok(());
    }
    let sending = job.reply.is_none();
    {
        let db = db(store)?;
        if db.execute(
            "UPDATE discord_im_replies SET phase=?2,due=?3 WHERE message=?1 AND phase='pending'",
            params![
                job.message,
                if sending { "sending" } else { "pending" },
                now() + 2
            ],
        )? != 1
        {
            return Ok(());
        }
    }
    let response = if let Some(reply) = &job.reply {
        client.edit_reply(token, channel, reply, &text).await
    } else {
        let nonce = uuid::Uuid::parse_str(&job.message)?.simple().to_string();
        client
            .send_reply(token, channel, &job.source, &nonce[..24], &text)
            .await
    };
    let db = db(store)?;
    match response {
        Ok(response) => {
            let Some(reply) = response["id"].as_str().filter(|id| api::snowflake(id)) else {
                return finish(&db, job, "uncertain");
            };
            if complete {
                verified(store, job)?;
            } else {
                db.execute("UPDATE discord_im_replies SET phase='pending',reply=?2,preview=?3 WHERE message=?1",
                    params![job.message,reply,text])?;
            }
        }
        Err(error) if error.status == 429 => {
            let retry = (error.retry_after.unwrap_or(5).clamp(2, 1800)) as i64;
            db.execute(
                "UPDATE discord_im_replies SET phase='pending',due=?2 WHERE message=?1",
                params![job.message, now() + retry],
            )?;
        }
        Err(error) if error.uncertain && !sending => {}
        Err(error) => finish(
            &db,
            job,
            if error.uncertain {
                "uncertain"
            } else {
                "failed"
            },
        )?,
    }
    Ok(())
}

fn finish(db: &Connection, job: &Job, phase: &str) -> Result<()> {
    db.execute(
        "UPDATE discord_im_replies SET phase=?2,preview='' WHERE message=?1",
        params![job.message, phase],
    )?;
    Ok(())
}

fn verified(store: &BotStore, job: &Job) -> Result<()> {
    let mut db = db(store)?;
    let tx = db.transaction()?;
    finish(&tx, job, "sent")?;
    tx.execute(
        "UPDATE discord_im_bindings SET verified=1 WHERE id=?1",
        [&job.binding],
    )?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    #[tokio::test]
    async fn validates_bot_identity_and_streams_edits_to_one_reply_without_ping() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let client = api::Client::fixture(format!("http://{}", listener.local_addr().unwrap()));
        let (send, receive) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            for response in [
                json!({"id":"900","username":"testbot","bot":true}),
                json!({"id":"901"}),
                json!({"id":"81"}),
                json!({"id":"81"}),
                json!({"id":"81"}),
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&socket);
                let mut request = String::new();
                reader.read_line(&mut request).unwrap();
                let mut length = 0;
                let mut has_auth = false;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if let Some((key, value)) = line.split_once(':') {
                        if key.eq_ignore_ascii_case("content-length") {
                            length = value.trim().parse().unwrap();
                        }
                        if key.eq_ignore_ascii_case("authorization") {
                            has_auth = value.trim() == "Bot fixture.token.only";
                        }
                    }
                    if line.trim().is_empty() {
                        break;
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                drop(reader);
                send.send((
                    request,
                    has_auth,
                    serde_json::from_slice::<Value>(&body).unwrap_or(Value::Null),
                ))
                .unwrap();
                let data = response.to_string();
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    data.len(),
                    data
                )
                .unwrap();
            }
        });
        let token = "fixture.token.only";
        let identity = client.identity(token).await.unwrap();
        assert_eq!(identity.application, "901");
        let root = tempfile::tempdir().unwrap();
        let store = BotStore::new(root.path().join("bots.db"));
        let db = db(&store).unwrap();
        let mut job = Job {
            message: uuid::Uuid::new_v4().to_string(),
            binding: "fixture".into(),
            source: "42".into(),
            reply: None,
            preview: String::new(),
        };
        db.execute("INSERT INTO discord_im_bindings VALUES('channel','fixture','123','3000','10','fixture','bot:test',0,0)", []).unwrap();
        db.execute("INSERT INTO discord_im_replies(message,binding,source,due,expires) VALUES(?1,'fixture','42',0,?2)",
            params![job.message,now()+600]).unwrap();
        deliver(&store, &client, token, "123", &job, Output::Working(None))
            .await
            .unwrap();
        job.reply = db
            .query_row("SELECT reply FROM discord_im_replies", [], |r| r.get(0))
            .unwrap();
        assert_eq!(job.reply.as_deref(), Some("81"));
        deliver(
            &store,
            &client,
            token,
            "123",
            &job,
            Output::Working(Some("partial".into())),
        )
        .await
        .unwrap();
        deliver(
            &store,
            &client,
            token,
            "123",
            &job,
            Output::Done("complete @everyone".into()),
        )
        .await
        .unwrap();
        let calls: Vec<_> = (0..5)
            .map(|_| receive.recv_timeout(Duration::from_secs(5)).unwrap())
            .collect();
        server.join().unwrap();
        assert!(calls.iter().all(|call| call.1));
        assert!(calls[0].0.starts_with("GET /users/@me "));
        assert!(calls[1].0.starts_with("GET /oauth2/applications/@me "));
        assert!(calls[2].0.starts_with("POST /channels/123/messages "));
        assert_eq!(calls[2].2["message_reference"]["message_id"], "42");
        assert_eq!(calls[2].2["enforce_nonce"], true);
        for call in &calls[3..] {
            assert!(call.0.starts_with("PATCH /channels/123/messages/81 "));
            assert_eq!(call.2["allowed_mentions"]["parse"], json!([]));
        }
        assert_eq!(calls[4].2["content"], "complete @everyone");
        assert!(db
            .query_row("SELECT verified FROM discord_im_bindings", [], |r| r
                .get::<_, bool>(0))
            .unwrap());
    }
}
