mod api;
mod gateway;
mod relay;
#[cfg(test)]
mod tests;

use super::{
    im::{self, recipient, scope_from_key, Destination},
    BotMessageInput, BotStore, ExternalSession, MemoryScope,
};
use anyhow::{ensure, Context, Result};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{path::PathBuf, sync::Mutex};
use tauri::State;
use uuid::Uuid;

const PAIR_LIFETIME: i64 = 600;
const REPLY_LIFETIME: i64 = 1800;
const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS discord_im_bot (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision TEXT NOT NULL,
    bot_id TEXT NOT NULL, application TEXT NOT NULL, username TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS discord_im_bindings (
    kind TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, guild TEXT,
    sender TEXT NOT NULL, label TEXT NOT NULL, scope TEXT NOT NULL, bound_at INTEGER NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS discord_im_pairing (
    kind TEXT PRIMARY KEY, code_hash BLOB NOT NULL, expires INTEGER NOT NULL, scope TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS discord_im_replies (
    message TEXT PRIMARY KEY, binding TEXT NOT NULL, source TEXT NOT NULL, due INTEGER NOT NULL,
    expires INTEGER NOT NULL, phase TEXT NOT NULL DEFAULT 'pending', reply TEXT,
    preview TEXT NOT NULL DEFAULT '', UNIQUE(binding,source)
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

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    Private,
    Channel,
}

impl Kind {
    fn key(self) -> &'static str {
        match self {
            Self::Private => "private",
            Self::Channel => "channel",
        }
    }
}

#[derive(Clone)]
struct Bot {
    revision: String,
    id: String,
    application: String,
    username: String,
}

impl Bot {
    fn load(db: &Connection) -> Result<Option<Self>> {
        Ok(db
            .query_row(
                "SELECT revision,bot_id,application,username FROM discord_im_bot",
                [],
                |r| {
                    Ok(Self {
                        revision: r.get(0)?,
                        id: r.get(1)?,
                        application: r.get(2)?,
                        username: r.get(3)?,
                    })
                },
            )
            .optional()?)
    }

    fn credential(&self) -> String {
        format!("discord-im:{}", self.revision)
    }

    fn health(&self, status: &'static str) {
        if let Ok(mut health) = HEALTH.lock() {
            *health = Some((self.revision.clone(), status));
        }
    }
}

fn configured_bot(store: &BotStore) -> Result<Option<Bot>> {
    if !store.path.is_file() {
        return Ok(None);
    }
    Bot::load(&db(store)?)
}

#[derive(Serialize)]
struct Binding {
    id: String,
    label: String,
    scope: MemoryScope,
    verified: bool,
    url: String,
    #[serde(skip)]
    channel: String,
    #[serde(skip)]
    guild: Option<String>,
    #[serde(skip)]
    sender: String,
    #[serde(skip)]
    bound_at: i64,
}

fn binding(db: &Connection, kind: Kind) -> Result<Option<Binding>> {
    let row = db.query_row("SELECT id,channel,guild,sender,label,scope,bound_at,verified FROM discord_im_bindings WHERE kind=?1",
        [kind.key()],
        |r| Ok((r.get(0)?, r.get::<_,String>(1)?, r.get::<_,Option<String>>(2)?, r.get(3)?, r.get(4)?, r.get::<_,String>(5)?, r.get(6)?, r.get(7)?))
    ).optional()?;
    row.map(
        |(id, channel, guild, sender, label, scope, bound_at, verified)| {
            let url = format!(
                "https://discord.com/channels/{}/{channel}",
                guild.as_deref().unwrap_or("@me")
            );
            Ok(Binding {
                id,
                channel,
                guild,
                sender,
                label,
                scope: scope_from_key(&scope)?,
                bound_at,
                verified,
                url,
            })
        },
    )
    .transpose()
}

pub(super) fn binding_is_current(db: &Connection, scope: MemoryScope, id: Uuid) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM discord_im_bindings WHERE id=?1 AND scope=?2)",
        params![id.to_string(), scope.key()],
        |r| r.get(0),
    )?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    username: Option<String>,
    invite_url: Option<String>,
    health: &'static str,
    private: Option<Binding>,
    channel: Option<Binding>,
}

#[tauri::command]
pub(crate) async fn discord_im_status(store: State<'_, BotStore>) -> Result<Status, String> {
    let store = BotStore::new(store.path.clone());
    crate::blocking_command(move || {
        (|| -> Result<Status> {
            let db = db(&store)?;
            let bot = Bot::load(&db)?;
            let health = bot.as_ref().map_or("disconnected", |bot| {
                HEALTH.lock().ok().and_then(|health| health.as_ref()
                    .filter(|(revision, _)| revision == &bot.revision).map(|(_, status)| *status))
                    .unwrap_or("connecting")
            });
            Ok(Status {
                invite_url: bot.as_ref().map(|bot| format!(
                    "https://discord.com/oauth2/authorize?client_id={}&scope=bot&permissions=68608", bot.application)),
                username: bot.map(|bot| bot.username),
                health,
                private: binding(&db, Kind::Private)?,
                channel: binding(&db, Kind::Channel)?,
            })
        })().map_err(crate::to_err)
    }).await
}

#[tauri::command]
pub(crate) async fn discord_im_destinations(
    store: State<'_, BotStore>,
) -> Result<Vec<Destination>, String> {
    let store = BotStore::new(store.path.clone());
    crate::blocking_command(move || im::destinations(&store).map_err(crate::to_err)).await
}

#[tauri::command]
pub(crate) async fn discord_im_configure(
    token: String,
    store: State<'_, BotStore>,
) -> Result<(), String> {
    let path = store.path.clone();
    let token = token.trim().to_owned();
    let client = api::Client::new().map_err(crate::to_err)?;
    let identity = client.identity(&token).await?;
    let _change = CHANGE.lock().await;
    crate::blocking_command(move || {
        (|| -> Result<()> {
            let mut db = db(&BotStore::new(path))?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            ensure!(Bot::load(&tx)?.is_none(), "请先断开已有的 Discord 机器人");
            let bot = Bot {
                revision: Uuid::new_v4().to_string(),
                id: identity.id,
                application: identity.application,
                username: identity.username,
            };
            tx.execute(
                "INSERT INTO discord_im_bot VALUES(1,?1,?2,?3,?4)",
                params![bot.revision, bot.id, bot.application, bot.username],
            )?;
            crate::secrets::set(&bot.credential(), &token)?;
            if let Err(error) = tx.commit() {
                let _ = crate::secrets::delete(&bot.credential());
                return Err(error.into());
            }
            Ok(())
        })()
        .map_err(crate::to_err)
    })
    .await
}

#[derive(Serialize)]
pub(crate) struct Pairing {
    command: String,
    expires: i64,
}

#[tauri::command]
pub(crate) async fn discord_im_pair(
    kind: Kind,
    scope: MemoryScope,
    store: State<'_, BotStore>,
) -> Result<Pairing, String> {
    let path = store.path.clone();
    let _change = CHANGE.lock().await;
    crate::blocking_command(move || {
        (|| -> Result<Pairing> {
            let mut db = db(&BotStore::new(path))?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            ensure!(Bot::load(&tx)?.is_some(), "请先连接 Discord 机器人");
            ensure!(
                recipient(&tx, scope)?.is_some(),
                "请选择支持只读运行且已设置工作目录的 Bot 或群聊"
            );
            ensure!(binding(&tx, kind)?.is_none(), "请先解除当前绑定");
            ensure!(
                kind == Kind::Private || binding(&tx, Kind::Private)?.is_some(),
                "请先绑定 Discord 私聊账号"
            );
            let code = Uuid::new_v4().simple().to_string();
            let expires = now() + PAIR_LIFETIME;
            tx.execute(
                "INSERT OR REPLACE INTO discord_im_pairing VALUES(?1,?2,?3,?4)",
                params![
                    kind.key(),
                    Sha256::digest(code.as_bytes()).to_vec(),
                    expires,
                    scope.key()
                ],
            )?;
            tx.commit()?;
            Ok(Pairing {
                command: format!("!bind {code}"),
                expires,
            })
        })()
        .map_err(crate::to_err)
    })
    .await
}

#[tauri::command]
pub(crate) async fn discord_im_remove(
    kind: Option<Kind>,
    store: State<'_, BotStore>,
) -> Result<(), String> {
    let path = store.path.clone();
    let _change = CHANGE.lock().await;
    crate::blocking_command(move || {
        (|| -> Result<()> {
            let mut db = db(&BotStore::new(path))?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if kind == Some(Kind::Channel) {
                tx.execute("DELETE FROM discord_im_bindings WHERE kind='channel'", [])?;
                tx.execute("DELETE FROM discord_im_pairing WHERE kind='channel'", [])?;
            } else {
                tx.execute("DELETE FROM discord_im_bindings", [])?;
                tx.execute("DELETE FROM discord_im_pairing", [])?;
            }
            tx.execute("DELETE FROM discord_im_replies WHERE binding NOT IN (SELECT id FROM discord_im_bindings)", [])?;
            let retired = if kind.is_none() {
                let bot = Bot::load(&tx)?;
                tx.execute("DELETE FROM discord_im_bot", [])?;
                bot
            } else { None };
            tx.commit()?;
            if let Some(bot) = retired {
                crate::secrets::delete(&bot.credential()).context("Discord 已断开，但系统凭据删除失败")?;
            }
            Ok(())
        })().map_err(crate::to_err)
    }).await
}

#[derive(Deserialize)]
struct User {
    id: String,
    #[serde(default)]
    bot: bool,
    #[serde(default)]
    username: String,
}

#[derive(Deserialize)]
struct Incoming {
    id: String,
    channel_id: String,
    guild_id: Option<String>,
    author: User,
    webhook_id: Option<String>,
    #[serde(rename = "type")]
    message_type: u8,
    content: String,
    timestamp: String,
    #[serde(default)]
    mentions: Vec<User>,
}

fn route(store: &BotStore, bot: &Bot, message: Incoming, at: i64) -> Result<()> {
    if message.author.bot
        || message.webhook_id.is_some()
        || !matches!(message.message_type, 0 | 19)
        || ![&message.id, &message.author.id, &message.channel_id]
            .into_iter()
            .all(|id| api::snowflake(id))
        || message
            .guild_id
            .as_deref()
            .is_some_and(|id| !api::snowflake(id))
    {
        return Ok(());
    }
    let Some(date) = chrono::DateTime::parse_from_rfc3339(&message.timestamp)
        .ok()
        .map(|date| date.timestamp())
        .filter(|date| *date >= at - 3600 && *date <= at + 60)
    else {
        return Ok(());
    };
    let kind = if message.guild_id.is_some() {
        Kind::Channel
    } else {
        Kind::Private
    };
    let cleaned;
    let body = if kind == Kind::Channel {
        if !message.mentions.iter().any(|user| user.id == bot.id) {
            return Ok(());
        }
        cleaned = message
            .content
            .replace(&format!("<@{}>", bot.id), " ")
            .replace(&format!("<@!{}>", bot.id), " ");
        cleaned.trim()
    } else {
        message.content.trim()
    };
    if body.is_empty() {
        return Ok(());
    }
    let mut db = db(store)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if !Bot::load(&tx)?.is_some_and(|current| current.revision == bot.revision) {
        return Ok(());
    }
    if kind == Kind::Channel
        && !binding(&tx, Kind::Private)?.is_some_and(|owner| owner.sender == message.author.id)
    {
        return Ok(());
    }

    let (command, argument) = body.split_once(char::is_whitespace).unwrap_or((body, ""));
    if command == "!bind" {
        let hash = Sha256::digest(argument.trim().as_bytes()).to_vec();
        let scope: Option<String> = tx.query_row(
            "SELECT scope FROM discord_im_pairing WHERE kind=?1 AND code_hash=?2 AND expires>?3",
            params![kind.key(),hash,at], |r| r.get(0),
        ).optional()?;
        if let Some(scope) = scope {
            if recipient(&tx, scope_from_key(&scope)?)?.is_some() {
                let label = if kind == Kind::Private {
                    message
                        .author
                        .username
                        .chars()
                        .take(100)
                        .collect::<String>()
                } else {
                    format!("#{}", message.channel_id)
                };
                if tx.execute("INSERT OR IGNORE INTO discord_im_bindings(kind,id,channel,guild,sender,label,scope,bound_at)
                    VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                    params![kind.key(),Uuid::new_v4().to_string(),message.channel_id,message.guild_id,
                        message.author.id,label,scope,date])? == 1 {
                    tx.execute("DELETE FROM discord_im_pairing WHERE kind=?1", [kind.key()])?;
                }
            }
        }
        tx.commit()?;
        return Ok(());
    }
    let Some(target) = binding(&tx, kind)?.filter(|b| {
        b.channel == message.channel_id
            && b.sender == message.author.id
            && b.guild == message.guild_id
            && date >= b.bound_at
    }) else {
        return Ok(());
    };
    if body.chars().count() > 4000 || crate::handoff_privacy::contains_secret(body) {
        return Ok(());
    }
    let Some(recipient) = recipient(&tx, target.scope)? else {
        return Ok(());
    };
    let pending: i64 = tx.query_row("SELECT COUNT(*) FROM discord_im_replies WHERE binding=?1 AND expires>?2 AND phase IN ('pending','sending')",
        params![target.id, at], |r| r.get(0))?;
    if pending >= 8 {
        return Ok(());
    }

    let id = Uuid::new_v4();
    if tx.execute(
        "INSERT OR IGNORE INTO discord_im_replies(message,binding,source,due,expires)
        VALUES(?1,?2,?3,?4,?5)",
        params![
            id.to_string(),
            target.id,
            message.id,
            at,
            at + REPLY_LIFETIME
        ],
    )? == 1
    {
        BotStore::insert_message_with_source(
            &tx,
            BotMessageInput {
                id,
                scope: target.scope,
                text: format!("[Discord 来信] {body}"),
                recipients: vec![recipient],
                attachments: Vec::new(),
                reply_to: None,
                skill: None,
                parallel: false,
                report_back: false,
            },
            false,
            &[],
            true,
            Some(ExternalSession::Discord(Uuid::parse_str(&target.id)?)),
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub(crate) fn start(
    path: PathBuf,
    manager: crate::roundtable::RoundtableManager,
    sessions: crate::sessions::SessionManager,
) {
    if crate::test_profile::active() {
        return;
    }
    let gateway_path = path.clone();
    tauri::async_runtime::spawn(async move { gateway::listen(BotStore::new(gateway_path)).await });
    tauri::async_runtime::spawn(
        async move { relay::run(BotStore::new(path), manager, sessions).await },
    );
}
