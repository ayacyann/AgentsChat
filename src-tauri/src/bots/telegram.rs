mod api;
mod relay;

use super::{
    im::{self, recipient, scope_from_key, Destination},
    BotMessageInput, BotStore, ExternalSession, MemoryScope,
};
use anyhow::{ensure, Context, Result};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use tauri::State;
use uuid::Uuid;

const PAIR_LIFETIME: i64 = 10 * 60;
const REPLY_LIFETIME: i64 = 30 * 60;
const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS telegram_im_bot (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision TEXT NOT NULL, bot_id INTEGER NOT NULL,
    username TEXT NOT NULL, offset INTEGER NOT NULL DEFAULT 0, last_update INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS telegram_im_bindings (
    kind TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, chat INTEGER NOT NULL, sender INTEGER NOT NULL,
    label TEXT NOT NULL, scope TEXT NOT NULL, bound_at INTEGER NOT NULL, verified INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS telegram_im_pairing (
    kind TEXT PRIMARY KEY, code_hash BLOB NOT NULL, expires INTEGER NOT NULL, scope TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS telegram_im_replies (
    message TEXT PRIMARY KEY, binding TEXT NOT NULL, remote_message INTEGER NOT NULL, topic INTEGER,
    due INTEGER NOT NULL, expires INTEGER NOT NULL, phase TEXT NOT NULL DEFAULT 'pending',
    remote_reply INTEGER, preview TEXT NOT NULL DEFAULT '', draft_disabled INTEGER NOT NULL DEFAULT 0
);";

static CHANGE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static HEALTH: Mutex<Option<(String, &'static str)>> = Mutex::new(None);

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

fn db(store: &BotStore) -> Result<Connection> {
    let db = store.connect()?;
    db.execute_batch(SCHEMA)?;
    Ok(db)
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ChatKind {
    Private,
    Group,
}

impl ChatKind {
    fn key(self) -> &'static str {
        match self {
            Self::Private => "private",
            Self::Group => "group",
        }
    }

    fn from_chat(kind: &str) -> Option<Self> {
        match kind {
            "private" => Some(Self::Private),
            "group" | "supergroup" => Some(Self::Group),
            _ => None,
        }
    }
}

#[derive(Clone)]
struct Bot {
    revision: String,
    bot_id: i64,
    username: String,
    offset: i64,
    last_update: i64,
}

impl Bot {
    fn load(db: &Connection) -> Result<Option<Self>> {
        Ok(db
            .query_row(
                "SELECT revision,bot_id,username,offset,last_update FROM telegram_im_bot",
                [],
                |r| {
                    Ok(Self {
                        revision: r.get(0)?,
                        bot_id: r.get(1)?,
                        username: r.get(2)?,
                        offset: r.get(3)?,
                        last_update: r.get(4)?,
                    })
                },
            )
            .optional()?)
    }

    fn credential(&self) -> String {
        format!("telegram-im:{}", self.revision)
    }

    fn health(&self, status: &'static str) {
        if let Ok(mut health) = HEALTH.lock() {
            *health = Some((self.revision.clone(), status));
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Binding {
    id: String,
    #[serde(skip)]
    chat: i64,
    #[serde(skip)]
    sender: i64,
    label: String,
    scope: MemoryScope,
    verified: bool,
    #[serde(skip)]
    bound_at: i64,
}

fn binding(db: &Connection, kind: ChatKind) -> Result<Option<Binding>> {
    let row = db.query_row(
        "SELECT id,chat,sender,label,scope,verified,bound_at FROM telegram_im_bindings WHERE kind=?1",
        [kind.key()],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get::<_, String>(4)?, r.get(5)?, r.get(6)?)),
    ).optional()?;
    row.map(|(id, chat, sender, label, scope, verified, bound_at)| {
        Ok(Binding {
            id,
            chat,
            sender,
            label,
            scope: scope_from_key(&scope)?,
            verified,
            bound_at,
        })
    })
    .transpose()
}

pub(super) fn binding_is_current(db: &Connection, scope: MemoryScope, id: Uuid) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM telegram_im_bindings WHERE id=?1 AND scope=?2)",
        params![id.to_string(), scope.key()],
        |r| r.get(0),
    )?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    username: Option<String>,
    health: &'static str,
    private: Option<Binding>,
    group: Option<Binding>,
}

#[tauri::command]
pub(crate) async fn telegram_im_status(store: State<'_, BotStore>) -> Result<Status, String> {
    let store = BotStore::new(store.path.clone());
    crate::blocking_command(move || -> Result<Status, String> {
        (|| -> Result<Status> {
            let db = db(&store)?;
            let bot = Bot::load(&db)?;
            let health = bot.as_ref().map_or("disconnected", |bot| {
                HEALTH
                    .lock()
                    .ok()
                    .and_then(|health| {
                        health
                            .as_ref()
                            .filter(|(revision, _)| revision == &bot.revision)
                            .map(|(_, status)| *status)
                    })
                    .unwrap_or("connecting")
            });
            Ok(Status {
                username: bot.map(|bot| bot.username),
                health,
                private: binding(&db, ChatKind::Private)?,
                group: binding(&db, ChatKind::Group)?,
            })
        })()
        .map_err(crate::to_err)
    })
    .await
}

#[tauri::command]
pub(crate) async fn telegram_im_destinations(
    store: State<'_, BotStore>,
) -> Result<Vec<Destination>, String> {
    let store = BotStore::new(store.path.clone());
    crate::blocking_command(move || im::destinations(&store).map_err(crate::to_err)).await
}

#[tauri::command]
pub(crate) async fn telegram_im_configure(
    token: String,
    store: State<'_, BotStore>,
) -> Result<(), String> {
    let path = store.path.clone();
    let token = token.trim().to_owned();
    let client = api::Client::new().map_err(crate::to_err)?;
    let identity = client.identity(&token).await?;
    let _change = CHANGE.lock().await;
    crate::blocking_command(move || {
        let result = (|| -> Result<()> {
            let store = BotStore::new(path);
            let mut db = db(&store)?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            ensure!(Bot::load(&tx)?.is_none(), "请先断开已有的 Telegram 机器人");
            let revision = Uuid::new_v4().to_string();
            let credential = format!("telegram-im:{revision}");
            tx.execute("INSERT INTO telegram_im_bot(singleton,revision,bot_id,username) VALUES(1,?1,?2,?3)",
                params![revision, identity.id, identity.username])?;
            crate::secrets::set(&credential, &token)?;
            if let Err(error) = tx.commit() {
                let _ = crate::secrets::delete(&credential);
                return Err(error.into());
            }
            Ok(())
        })();
        result.map_err(crate::to_err)
    }).await
}

#[derive(Serialize)]
pub(crate) struct Pairing {
    url: Option<String>,
    command: Option<String>,
    expires: i64,
}

#[tauri::command]
pub(crate) async fn telegram_im_pair(
    kind: ChatKind,
    scope: MemoryScope,
    store: State<'_, BotStore>,
) -> Result<Pairing, String> {
    let path = store.path.clone();
    let _change = CHANGE.lock().await;
    crate::blocking_command(move || {
        (|| -> Result<Pairing> {
            let mut db = db(&BotStore::new(path))?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let bot = Bot::load(&tx)?.context("请先连接 Telegram 机器人")?;
            ensure!(recipient(&tx, scope)?.is_some(), "请选择支持只读运行且已设置工作目录的 Bot 或群聊");
            ensure!(binding(&tx, kind)?.is_none(), "请先解除当前绑定");
            ensure!(kind == ChatKind::Private || binding(&tx, ChatKind::Private)?.is_some(), "请先绑定 Telegram 私聊账号");
            let code = Uuid::new_v4().simple().to_string();
            let hash = Sha256::digest(code.as_bytes()).to_vec();
            let expires = now() + PAIR_LIFETIME;
            tx.execute("INSERT OR REPLACE INTO telegram_im_pairing(kind,code_hash,expires,scope) VALUES(?1,?2,?3,?4)",
                params![kind.key(), hash, expires, scope.key()])?;
            tx.commit()?;
            Ok(Pairing {
                url: (kind == ChatKind::Private).then(|| format!("https://t.me/{}?start={code}", bot.username)),
                command: (kind == ChatKind::Group).then(|| format!("/bind@{} {code}", bot.username)),
                expires,
            })
        })().map_err(crate::to_err)
    }).await
}

#[tauri::command]
pub(crate) async fn telegram_im_remove(
    kind: Option<ChatKind>,
    store: State<'_, BotStore>,
) -> Result<(), String> {
    let path = store.path.clone();
    let _change = CHANGE.lock().await;
    crate::blocking_command(move || {
        (|| -> Result<()> {
            let mut db = db(&BotStore::new(path))?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if kind == Some(ChatKind::Group) {
                tx.execute("DELETE FROM telegram_im_bindings WHERE kind='group'", [])?;
                tx.execute("DELETE FROM telegram_im_pairing WHERE kind='group'", [])?;
            } else {
                tx.execute("DELETE FROM telegram_im_bindings", [])?;
                tx.execute("DELETE FROM telegram_im_pairing", [])?;
            }
            tx.execute("DELETE FROM telegram_im_replies WHERE binding NOT IN (SELECT id FROM telegram_im_bindings)", [])?;
            let retired = if kind.is_none() {
                let previous = Bot::load(&tx)?;
                tx.execute("DELETE FROM telegram_im_bot", [])?;
                previous
            } else {
                None
            };
            tx.commit()?;
            if let Some(bot) = retired {
                crate::secrets::delete(&bot.credential()).context("Telegram 已断开，但系统凭据删除失败")?;
            }
            Ok(())
        })().map_err(crate::to_err)
    }).await
}

fn apply_update(store: &BotStore, bot: &Bot, update: api::Update, at: i64) -> Result<()> {
    let mut db = db(store)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let Some(current) = Bot::load(&tx)?.filter(|current| current.revision == bot.revision) else {
        return Ok(());
    };
    // Telegram may choose a new random starting ID after a week without updates.
    if at.saturating_sub(current.last_update) < 6 * 86_400 && update.update_id < current.offset {
        return Ok(());
    }
    if let Some(message) = update.message {
        route(&tx, bot, &message, at)?;
    }
    tx.execute(
        "UPDATE telegram_im_bot SET offset=?1,last_update=?2 WHERE revision=?3",
        params![update.update_id.saturating_add(1), at, bot.revision],
    )?;
    tx.commit()?;
    Ok(())
}

fn route(tx: &Connection, bot: &Bot, message: &api::Message, at: i64) -> Result<()> {
    let Some(kind) = ChatKind::from_chat(&message.chat.kind) else {
        return Ok(());
    };
    let Some(sender) = message
        .sender
        .as_ref()
        .filter(|user| !user.is_bot && user.id > 0 && message.sender_chat.is_none())
    else {
        return Ok(());
    };
    let Some(text) = message
        .text
        .as_deref()
        .map(str::trim)
        .filter(|text| !text.is_empty())
    else {
        return Ok(());
    };
    // Group pairing and group questions only accept the already-paired personal account.
    if kind == ChatKind::Group
        && !binding(tx, ChatKind::Private)?.is_some_and(|owner| owner.sender == sender.id)
    {
        return Ok(());
    }
    let (command, argument) = text.split_once(char::is_whitespace).unwrap_or((text, ""));
    let argument = argument.trim();
    let bind_command = format!("/bind@{}", bot.username);
    if (kind == ChatKind::Private && command == "/start")
        || (kind == ChatKind::Group && command.eq_ignore_ascii_case(&bind_command))
    {
        let hash = Sha256::digest(argument.as_bytes()).to_vec();
        let target: Option<String> = tx.query_row(
            "SELECT scope FROM telegram_im_pairing WHERE kind=?1 AND code_hash=?2 AND expires>?3",
            params![kind.key(), hash, at], |r| r.get(0),
        ).optional()?;
        if let Some(scope) = target.filter(|_| !argument.is_empty()) {
            if recipient(tx, scope_from_key(&scope)?)?.is_some() {
                let label = message
                    .chat
                    .title
                    .as_deref()
                    .or(sender.first_name.as_deref())
                    .unwrap_or("Telegram");
                let inserted = tx.execute("INSERT OR IGNORE INTO telegram_im_bindings(kind,id,chat,sender,label,scope,bound_at)
                    VALUES(?1,?2,?3,?4,?5,?6,?7)",
                    params![kind.key(), Uuid::new_v4().to_string(), message.chat.id, sender.id,
                        label.chars().take(120).collect::<String>(), scope, message.date])?;
                if inserted > 0 {
                    tx.execute(
                        "DELETE FROM telegram_im_pairing WHERE kind=?1",
                        [kind.key()],
                    )?;
                }
            }
        }
        return Ok(());
    }

    let Some(binding) = binding(tx, kind)?.filter(|b| {
        b.chat == message.chat.id && b.sender == sender.id && message.date >= b.bound_at
    }) else {
        return Ok(());
    };
    let prompt = match kind {
        ChatKind::Private if !text.starts_with('/') => text,
        ChatKind::Group if command.eq_ignore_ascii_case(&format!("/ask@{}", bot.username)) => {
            argument
        }
        ChatKind::Group
            if !text.starts_with('/')
                && message
                    .reply_to_message
                    .as_ref()
                    .and_then(|reply| reply.sender.as_ref())
                    .is_some_and(|user| user.id == bot.bot_id && user.is_bot) =>
        {
            text
        }
        _ => return Ok(()),
    };
    if prompt.is_empty()
        || prompt.chars().count() > 4000
        || crate::handoff_privacy::contains_secret(prompt)
    {
        return Ok(());
    }
    let Some(recipient) = recipient(tx, binding.scope)? else {
        return Ok(());
    };
    let pending: i64 = tx.query_row("SELECT COUNT(*) FROM telegram_im_replies WHERE binding=?1 AND expires>?2 AND phase IN ('pending','sending')",
        params![binding.id, at], |r| r.get(0))?;
    if pending >= 8 {
        return Ok(());
    }
    let id = Uuid::new_v4();
    BotStore::insert_message_with_source(
        tx,
        BotMessageInput {
            id,
            scope: binding.scope,
            text: format!("[Telegram 来信] {prompt}"),
            recipients: vec![recipient],
            reply_to: None,
            skill: None,
            attachments: Vec::new(),
            parallel: false,
            report_back: false,
        },
        false,
        &[],
        true,
        Some(ExternalSession::Telegram(Uuid::parse_str(&binding.id)?)),
    )?;
    tx.execute("INSERT INTO telegram_im_replies(message,binding,remote_message,topic,due,expires) VALUES(?1,?2,?3,?4,?5,?6)",
        params![id.to_string(), binding.id, message.message_id, message.message_thread_id, at, at + REPLY_LIFETIME])?;
    Ok(())
}

pub(crate) use relay::start;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn insert_code(db: &Connection, kind: ChatKind, code: &str, target: MemoryScope, expires: i64) {
        db.execute(
            "INSERT INTO telegram_im_pairing VALUES(?1,?2,?3,?4)",
            params![
                kind.key(),
                Sha256::digest(code.as_bytes()).to_vec(),
                expires,
                target.key()
            ],
        )
        .unwrap();
    }

    fn update(id: i64, chat: i64, sender: i64, body: &str, date: i64, reply: Value) -> api::Update {
        serde_json::from_value(json!({ "update_id": id, "message": {
            "message_id": id, "message_thread_id": (chat < 0).then_some(4),
            "date": date, "chat": { "id":chat, "type":if chat < 0 { "supergroup" } else { "private" }, "title": "Fixture" },
            "from":{"id":sender,"is_bot":false,"first_name":"Fixture"},
            "text":body,"reply_to_message":reply,
        }})).unwrap()
    }

    #[test]
    fn pairing_and_routing_enforce_sender_chat_expiry_and_channel_isolation() {
        let root = tempfile::tempdir().unwrap();
        let store = BotStore::new(root.path().join("bots.db"));
        let mut role = super::super::templates().remove(0);
        role.directory = Some(root.path().to_owned());
        let role = store.save_profile(role).unwrap().id.unwrap();
        let target = MemoryScope::Bot { id: role };
        let db = db(&store).unwrap();
        db.execute("INSERT INTO telegram_im_bot(singleton,revision,bot_id,username) VALUES(1,'fixture',900,'crewvela_testbot')", []).unwrap();
        let bot = Bot::load(&db).unwrap().unwrap();
        let at = now();
        insert_code(&db, ChatKind::Private, "expired", target, at);
        let send = |id, chat, sender, body, date, reply| {
            apply_update(
                &store,
                &bot,
                update(id, chat, sender, body, date, reply),
                at,
            )
            .unwrap()
        };
        send(1, 10, 10, "/start expired", at, Value::Null);
        assert!(binding(&db, ChatKind::Private).unwrap().is_none());
        db.execute("DELETE FROM telegram_im_pairing", []).unwrap();
        insert_code(&db, ChatKind::Private, "pair-secret", target, at + 60);
        send(2, 10, 10, "/start pair-secret", at, Value::Null);
        send(3, 11, 11, "/start pair-secret", at, Value::Null);
        send(4, 11, 11, "Other account", at, Value::Null);
        send(5, 10, 10, "Old text", at - 1, Value::Null);
        send(6, 10, 10, "Private request", at, Value::Null);
        send(6, 10, 10, "Duplicate update", at, Value::Null);
        assert_eq!(binding(&db, ChatKind::Private).unwrap().unwrap().sender, 10);

        insert_code(&db, ChatKind::Group, "group-secret", target, at + 60);
        send(
            7,
            -100,
            11,
            "/bind@crewvela_testbot group-secret",
            at,
            Value::Null,
        );
        assert!(binding(&db, ChatKind::Group).unwrap().is_none());
        send(
            8,
            -100,
            10,
            "/bind@crewvela_testbot group-secret",
            at,
            Value::Null,
        );
        send(
            9,
            -101,
            10,
            "/bind@crewvela_testbot group-secret",
            at,
            Value::Null,
        );
        send(
            10,
            -101,
            10,
            "/ask@crewvela_testbot Wrong group",
            at,
            Value::Null,
        );
        send(
            11,
            -100,
            11,
            "/ask@crewvela_testbot Wrong sender",
            at,
            Value::Null,
        );
        send(12, -100, 10, "Ordinary message", at, Value::Null);
        send(
            13,
            -100,
            10,
            "/ask@wrong_bot Wrong mention",
            at,
            Value::Null,
        );
        send(
            14,
            -100,
            10,
            "/ask@crewvela_testbot Group request",
            at,
            Value::Null,
        );
        send(
            15,
            -100,
            10,
            "Follow-up",
            at,
            json!({"from":{"id":900,"is_bot":true}}),
        );
        assert_eq!(binding(&db, ChatKind::Group).unwrap().unwrap().chat, -100);

        let messages = BotStore::messages(&db, target).unwrap();
        assert_eq!(
            messages.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(),
            [
                "[Telegram 来信] Private request",
                "[Telegram 来信] Group request",
                "[Telegram 来信] Follow-up"
            ]
        );
        assert!(messages
            .iter()
            .all(|m| m.runs[0].read_only && m.feishu_session.is_none()));
        assert_ne!(messages[0].runs[0].thread_id, messages[1].runs[0].thread_id);
        assert_eq!(messages[1].runs[0].thread_id, messages[2].runs[0].thread_id);
        let topic: i64 = db
            .query_row(
                "SELECT topic FROM telegram_im_replies WHERE remote_message=14",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(topic, 4);
        assert_eq!(Bot::load(&db).unwrap().unwrap().offset, 16);
    }
}
