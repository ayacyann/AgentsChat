use super::{api, apply_update, binding, db, now, recipient, Bot, BotStore, ChatKind, CHANGE};
use crate::bots::im::{self, Output};
use crate::{bots::BotMessage, roundtable::RoundtableManager, sessions::SessionManager};
use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{path::PathBuf, time::Duration};

struct Job {
    row: i64,
    message: String,
    binding: String,
    remote_message: i64,
    topic: Option<i64>,
    remote_reply: Option<i64>,
    preview: String,
    draft_disabled: bool,
}

pub(crate) fn start(path: PathBuf, manager: RoundtableManager, sessions: SessionManager) {
    if crate::test_profile::active() {
        return;
    }
    let poll_path = path.clone();
    tauri::async_runtime::spawn(async move { poll_loop(BotStore::new(poll_path)).await });
    tauri::async_runtime::spawn(
        async move { reply_loop(BotStore::new(path), manager, sessions).await },
    );
}

fn configured_bot(store: &BotStore) -> Result<Option<Bot>> {
    if !store.path.is_file() {
        return Ok(None);
    }
    Bot::load(&db(store)?)
}

async fn poll_loop(store: BotStore) {
    let mut cached = api::Client::new().ok();
    loop {
        let delay = match poll(&store, &mut cached).await {
            Ok(delay) => delay,
            Err(_) => {
                tracing::warn!("Telegram 收信状态读取失败");
                5
            }
        };
        tokio::time::sleep(Duration::from_secs(delay)).await;
    }
}

async fn poll(store: &BotStore, cached: &mut Option<api::Client>) -> Result<u64> {
    let Some(bot) = configured_bot(store)? else {
        return Ok(4);
    };
    let Some(token) = crate::secrets::get(&bot.credential()).ok().flatten() else {
        bot.health("tokenInvalid");
        return Ok(10);
    };
    if cached.is_none() {
        *cached = api::Client::new().ok();
    }
    let Some(client) = cached.as_ref() else {
        return Ok(5);
    };
    let offset = if now().saturating_sub(bot.last_update) >= 6 * 86_400 {
        0
    } else {
        bot.offset
    };
    let mut updates: Vec<api::Update> = match client
        .call(
            &token,
            "getUpdates",
            json!({"offset":offset,"timeout":3,"limit":30,"allowed_updates":["message"]}),
        )
        .await
    {
        Ok(updates) => updates,
        Err(error) => {
            bot.health(error.health());
            *cached = None;
            return Ok(error.retry_after.unwrap_or(5).clamp(2, 120));
        }
    };
    bot.health("online");
    updates.sort_unstable_by_key(|update| update.update_id);
    let at = now();
    for update in updates {
        apply_update(store, &bot, update, at)?;
    }
    Ok(0)
}

async fn reply_loop(store: BotStore, manager: RoundtableManager, sessions: SessionManager) {
    let mut recovered = false;
    let mut client = api::Client::new().ok();
    loop {
        let delay = match reply_tick(&store, &manager, &sessions, &mut client, &mut recovered).await
        {
            Ok(delay) => delay,
            Err(_) => {
                tracing::warn!("Telegram 回复队列处理失败");
                5
            }
        };
        tokio::time::sleep(Duration::from_secs(delay)).await;
    }
}

async fn reply_tick(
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
    let worker_manager = manager.clone();
    let sessions = sessions.clone();
    let recover = !*recovered;
    let batch = tauri::async_runtime::spawn_blocking(move || {
        prepare(&BotStore::new(path), &worker_manager, &sessions, recover)
    })
    .await??;
    *recovered = true;
    let Some((bot, jobs)) = batch else {
        return Ok(4);
    };
    if jobs.is_empty() {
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
    for (job, output) in jobs {
        let _change = CHANGE.lock().await;
        // Recheck binding after preparing the response. Disconnect and delivery are serialized.
        let address = {
            let db = db(store)?;
            if !Bot::load(&db)?.is_some_and(|current| current.revision == bot.revision) {
                return Ok(1);
            }
            [
                (ChatKind::Private, binding(&db, ChatKind::Private)?),
                (ChatKind::Group, binding(&db, ChatKind::Group)?),
            ]
            .into_iter()
            .filter_map(|(kind, binding)| binding.map(|binding| (kind, binding)))
            .find(|(_, binding)| binding.id == job.binding)
        };
        if let Some((kind, binding)) = address {
            let output = match output {
                Output::Working(Some(text)) if text.contains(&token) => Output::Working(None),
                Output::Done(text) if text.contains(&token) => {
                    Output::Done("回复可能包含凭据，请在 CrewVela 中查看。".into())
                }
                output => output,
            };
            deliver(store, client, &token, kind, binding.chat, &job, output).await?;
        }
    }
    Ok(1)
}

type Batch = Option<(Bot, Vec<(Job, Output)>)>;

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
            "UPDATE telegram_im_replies SET phase='uncertain' WHERE phase='sending'",
            [],
        )?;
    }
    db.execute("DELETE FROM telegram_im_replies WHERE expires<=?1", [at])?;
    let jobs = db.prepare("SELECT rowid,message,binding,remote_message,topic,remote_reply,preview,draft_disabled
        FROM telegram_im_replies r WHERE phase='pending' AND due<=?1 AND NOT EXISTS (
          SELECT 1 FROM telegram_im_replies prior WHERE prior.binding=r.binding AND prior.rowid<r.rowid AND prior.phase='pending'
        ) ORDER BY rowid LIMIT 2")?
        .query_map([at], |r| Ok(Job {
            row: r.get(0)?, message: r.get(1)?, binding: r.get(2)?, remote_message: r.get(3)?,
            topic: r.get(4)?, remote_reply: r.get(5)?, preview: r.get(6)?, draft_disabled: r.get(7)?,
        }))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let targets = [
        binding(&db, ChatKind::Private)?,
        binding(&db, ChatKind::Group)?,
    ];
    let mut batch = Vec::new();
    for job in jobs {
        let Some(target) = targets
            .iter()
            .flatten()
            .find(|binding| binding.id == job.binding)
        else {
            finish(&db, &job, "cancelled")?;
            continue;
        };
        let Some(profile) = recipient(&db, target.scope)? else {
            finish(&db, &job, "cancelled")?;
            continue;
        };
        let message: Option<String> = db
            .query_row(
                "SELECT payload FROM bot_messages WHERE scope=?1 AND id=?2",
                params![target.scope.key(), job.message],
                |r| r.get(0),
            )
            .optional()?;
        let Some(message) = message else {
            finish(&db, &job, "cancelled")?;
            continue;
        };
        let message: BotMessage = serde_json::from_str(&message)?;
        let Some(run) = message.runs.first().filter(|run| {
            message
                .telegram_session
                .is_some_and(|session| session.to_string() == job.binding)
                && run.bot_id == profile
                && run.read_only
        }) else {
            finish(&db, &job, "cancelled")?;
            continue;
        };
        let output = if run.cancelled || run.error.is_some() {
            Output::Done("这次回复未完成，请在 CrewVela 查看。".into())
        } else {
            // Use the same dispatcher as local Bots. Background use does not require an open chat.
            if !run.dispatched {
                store.conversations(target.scope, manager, sessions)?;
            }
            let round = manager.bot_round_snapshot(&run.thread_id, &run.id.to_string())?;
            im::output(round.as_ref(), 4096)
        };
        batch.push((job, output));
    }
    Ok(Some((bot, batch)))
}

enum Delivery {
    Draft(String),
    Send { text: String, final_reply: bool },
    Edit { text: String, final_reply: bool },
    Wait,
}

fn next(kind: ChatKind, job: &Job, output: Output) -> Delivery {
    match (kind, output, job.remote_reply) {
        (ChatKind::Private, Output::Working(Some(text)), _)
            if !job.draft_disabled && text != job.preview =>
        {
            Delivery::Draft(text)
        }
        (ChatKind::Private, Output::Working(_), _) => Delivery::Wait,
        (ChatKind::Private, Output::Done(text), _) => Delivery::Send {
            text,
            final_reply: true,
        },
        (ChatKind::Group, Output::Working(text), None) => Delivery::Send {
            text: text.unwrap_or_else(|| "正在处理…".into()),
            final_reply: false,
        },
        (ChatKind::Group, Output::Working(Some(text)), Some(_)) if text != job.preview => {
            Delivery::Edit {
                text,
                final_reply: false,
            }
        }
        (ChatKind::Group, Output::Working(_), Some(_)) => Delivery::Wait,
        (ChatKind::Group, Output::Done(text), Some(_)) => Delivery::Edit {
            text,
            final_reply: true,
        },
        (ChatKind::Group, Output::Done(text), None) => Delivery::Send {
            text,
            final_reply: true,
        },
    }
}

async fn deliver(
    store: &BotStore,
    client: &api::Client,
    token: &str,
    kind: ChatKind,
    chat: i64,
    job: &Job,
    output: Output,
) -> Result<()> {
    let delivery = next(kind, job, output);
    let (method, mut data, preview, final_reply) = match delivery {
        Delivery::Wait => return Ok(()),
        Delivery::Draft(text) => (
            "sendMessageDraft",
            json!({"chat_id":chat,"draft_id":job.row,"text":text}),
            text,
            false,
        ),
        Delivery::Edit { text, final_reply } => (
            "editMessageText",
            json!({"chat_id":chat,"message_id":job.remote_reply,"text":text}),
            text,
            final_reply,
        ),
        Delivery::Send { text, final_reply } => (
            "sendMessage",
            json!({"chat_id":chat,"text":text,
            "reply_parameters":{"message_id":job.remote_message,"allow_sending_without_reply":true}}),
            text,
            final_reply,
        ),
    };
    if method != "editMessageText" {
        if let Some(topic) = job.topic {
            data["message_thread_id"] = json!(topic);
        }
    }
    {
        let db = db(store)?;
        let phase = if method == "sendMessage" {
            "sending"
        } else {
            "pending"
        };
        if db.execute(
            "UPDATE telegram_im_replies SET phase=?2,due=?3 WHERE message=?1 AND phase='pending'",
            params![job.message, phase, now() + 2],
        )? != 1
        {
            return Ok(());
        }
    }
    let result: Result<Value, api::Error> = client.call(token, method, data).await;
    let db = db(store)?;
    let response = match result {
        Ok(value) => value,
        Err(error) if method == "editMessageText" && error.unchanged => Value::Null,
        Err(error) if error.status == 429 => {
            let delay = error.retry_after.unwrap_or(5).clamp(2, 120) as i64;
            db.execute(
                "UPDATE telegram_im_replies SET phase='pending',due=?2 WHERE message=?1",
                params![job.message, now() + delay],
            )?;
            return Ok(());
        }
        Err(_) if method == "sendMessageDraft" => {
            db.execute(
                "UPDATE telegram_im_replies SET draft_disabled=1 WHERE message=?1",
                [&job.message],
            )?;
            return Ok(());
        }
        Err(error) if error.uncertain && method == "editMessageText" => return Ok(()),
        Err(error) => {
            return finish(
                &db,
                job,
                if error.uncertain {
                    "uncertain"
                } else {
                    "failed"
                },
            );
        }
    };
    if final_reply {
        let tx = db.unchecked_transaction()?;
        finish(&tx, job, "sent")?;
        tx.execute(
            "UPDATE telegram_im_bindings SET verified=1 WHERE id=?1",
            [&job.binding],
        )?;
        tx.commit()?;
    } else {
        let remote_reply = if method == "sendMessage" {
            match response["message_id"].as_i64() {
                Some(id) if id > 0 => Some(id),
                _ => return finish(&db, job, "uncertain"),
            }
        } else {
            job.remote_reply
        };
        db.execute("UPDATE telegram_im_replies SET phase='pending',remote_reply=?2,preview=?3 WHERE message=?1",
            params![job.message, remote_reply, preview])?;
    }
    Ok(())
}

fn finish(db: &Connection, job: &Job, phase: &str) -> Result<()> {
    db.execute(
        "UPDATE telegram_im_replies SET phase=?2,preview='' WHERE message=?1",
        params![job.message, phase],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    #[tokio::test]
    async fn private_drafts_and_group_edits_share_the_final_reply_route() {
        let listeners = TcpListener::bind("127.0.0.1:0").unwrap();
        let client = api::Client::fixture(format!("http://{}", listeners.local_addr().unwrap()));
        let (send, receive) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            for response in [
                json!(true),
                json!({"message_id":8}),
                json!({"message_id":9}),
                json!({"message_id":9}),
                json!({"message_id":9}),
            ] {
                let (mut socket, _) = listeners.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&socket);
                let mut request = String::new();
                reader.read_line(&mut request).unwrap();
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if let Some((key, value)) = line.split_once(':') {
                        if key.eq_ignore_ascii_case("content-length") {
                            length = value.trim().parse().unwrap();
                        }
                    }
                    if line.trim().is_empty() {
                        break;
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                drop(reader);
                send.send((request, serde_json::from_slice::<Value>(&body).unwrap()))
                    .unwrap();
                let response = json!({"ok":true,"result":response}).to_string();
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    response.len(),
                    response
                )
                .unwrap();
            }
        });
        let root = tempfile::tempdir().unwrap();
        let store = BotStore::new(root.path().join("bots.db"));
        let db = db(&store).unwrap();
        let token = "123:fixture-token-for-tests-only";
        for kind in [ChatKind::Private, ChatKind::Group] {
            db.execute(
                "INSERT INTO telegram_im_bindings VALUES(?1,?1,1,1,'test','bot:test',0,0)",
                [kind.key()],
            )
            .unwrap();
            db.execute(
                "INSERT INTO telegram_im_replies(message,binding,remote_message,topic,due,expires)
                VALUES(?1,?1,42,?2,0,?3)",
                params![
                    kind.key(),
                    (kind == ChatKind::Group).then_some(4),
                    now() + 60
                ],
            )
            .unwrap();
            let mut job = Job {
                row: 1,
                message: kind.key().into(),
                binding: kind.key().into(),
                remote_message: 42,
                topic: (kind == ChatKind::Group).then_some(4),
                remote_reply: None,
                preview: String::new(),
                draft_disabled: false,
            };
            let chat = if kind == ChatKind::Group { -100 } else { 10 };
            deliver(
                &store,
                &client,
                token,
                kind,
                chat,
                &job,
                Output::Working(Some("first part".into())),
            )
            .await
            .unwrap();
            if kind == ChatKind::Group {
                job.remote_reply = db
                    .query_row(
                        "SELECT remote_reply FROM telegram_im_replies WHERE binding='group'",
                        [],
                        |r| r.get(0),
                    )
                    .unwrap();
                assert_eq!(job.remote_reply, Some(9));
                deliver(
                    &store,
                    &client,
                    token,
                    kind,
                    chat,
                    &job,
                    Output::Working(Some("more text".into())),
                )
                .await
                .unwrap();
            }
            deliver(
                &store,
                &client,
                token,
                kind,
                chat,
                &job,
                Output::Done("final answer".into()),
            )
            .await
            .unwrap();
            let delivered: bool = db
                .query_row(
                    "SELECT verified FROM telegram_im_bindings WHERE kind=?1",
                    [kind.key()],
                    |r| r.get(0),
                )
                .unwrap();
            assert!(delivered);
        }
        let calls: Vec<_> = (0..5)
            .map(|_| receive.recv_timeout(Duration::from_secs(5)).unwrap())
            .collect();
        server.join().unwrap();
        assert!(calls[0].0.contains("/sendMessageDraft "));
        assert_eq!(calls[0].1["draft_id"], 1);
        assert_eq!(calls[1].1["reply_parameters"]["message_id"], 42);
        assert_eq!(calls[2].1["message_thread_id"], 4);
        assert_eq!(calls[2].1["reply_parameters"]["message_id"], 42);
        assert!(
            calls[3].0.contains("/editMessageText ") && calls[4].0.contains("/editMessageText ")
        );
        assert_eq!(calls[3].1["message_id"], 9);
        assert_eq!(calls[4].1["message_id"], 9);
        assert_eq!(calls[4].1["text"], "final answer");
    }

    #[test]
    fn long_output_respects_telegram_limit_without_splitting_unicode() {
        assert_eq!(im::limited("普通回复", 4096), "普通回复");
        let reply = im::limited(&"🎉".repeat(4000), 4096);
        assert!(reply.encode_utf16().count() <= 4096);
        assert!(reply.ends_with("（完整回复请在 CrewVela 中查看）"));
    }
}
