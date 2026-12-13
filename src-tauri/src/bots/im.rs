use super::{find_group, find_profile, BotStore, MemoryScope};
use anyhow::{Context, Result};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;

pub(super) fn scope_from_key(value: &str) -> Result<MemoryScope> {
    let (kind, id) = value.split_once(':').context("即时通信回复目标无效")?;
    let id = Uuid::parse_str(id)?;
    match kind {
        "bot" => Ok(MemoryScope::Bot { id }),
        "group" => Ok(MemoryScope::Group { id }),
        _ => anyhow::bail!("即时通信回复目标无效"),
    }
}

pub(super) fn recipient(db: &Connection, scope: MemoryScope) -> Result<Option<Uuid>> {
    let id = match scope {
        MemoryScope::Bot { id } => {
            return Ok(find_profile(db, id)?
                .filter(|bot| bot.directory.is_some() && bot.agent.supports_read_only_parallel())
                .map(|_| id));
        }
        MemoryScope::Group { id } => match find_group(db, id)?.filter(|group| !group.archived) {
            Some(group) => group.lead,
            None => return Ok(None),
        },
    };
    Ok(find_profile(db, id)?
        .filter(|bot| bot.agent.supports_read_only_parallel())
        .map(|_| id))
}

#[derive(Serialize)]
pub(crate) struct Destination {
    scope: MemoryScope,
    name: String,
}

pub(super) fn destinations(store: &BotStore) -> Result<Vec<Destination>> {
    let workspace = store.workspace()?;
    let db = store.connect()?;
    let bots = workspace
        .profiles
        .into_iter()
        .filter_map(|bot| bot.id.map(|id| (MemoryScope::Bot { id }, bot.name)));
    let groups = workspace
        .groups
        .into_iter()
        .filter_map(|group| group.id.map(|id| (MemoryScope::Group { id }, group.name)));
    let mut result = Vec::new();
    for (scope, name) in bots.chain(groups) {
        if recipient(&db, scope)?.is_some() {
            result.push(Destination { scope, name });
        }
    }
    Ok(result)
}

pub(super) enum Output {
    Working(Option<String>),
    Done(String),
}

pub(super) const SENSITIVE_REPLY: &str = "回复可能包含凭据，请在 CrewVela 中查看。";
pub(super) const INCOMPLETE_REPLY: &str = "这次回复未完成，请在 CrewVela 查看。";

pub(super) fn output(round: Option<&Value>, limit: usize) -> Output {
    let Some(round) = round else {
        return Output::Working(None);
    };
    let step = &round["steps"][0];
    let text = step["text"].as_str().unwrap_or_default().trim();
    let secret = crate::handoff_privacy::contains_secret(text);
    match round["status"].as_str() {
        Some("completed") if step["submissionUncertain"] != true => Output::Done(if secret {
            SENSITIVE_REPLY.into()
        } else if text.is_empty() {
            "本轮已结束，暂无文字回复。".into()
        } else {
            limited(text, limit)
        }),
        Some("completed" | "failed" | "cancelled" | "interrupted") => {
            Output::Done(INCOMPLETE_REPLY.into())
        }
        _ => Output::Working((!secret && !text.is_empty()).then(|| limited(text, limit))),
    }
}

pub(super) fn limited(text: &str, limit: usize) -> String {
    const SUFFIX: &str = "\n\n（完整回复请在 CrewVela 中查看）";
    if text.encode_utf16().count() <= limit {
        return text.to_owned();
    }
    let mut remaining = limit - SUFFIX.encode_utf16().count();
    let mut result = String::new();
    for ch in text.chars() {
        if ch.len_utf16() > remaining {
            break;
        }
        result.push(ch);
        remaining -= ch.len_utf16();
    }
    result.push_str(SUFFIX);
    result
}
