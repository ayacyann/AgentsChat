//! Per-task editing. A slice is never a new approval, task ID, or visible change.
//! Intermediate bytes are local to the frozen workspace until all paths validate.
use super::{
    context::segments::PACKET_BYTES,
    evidence,
    types::*,
    worker::Product,
    workspace::{Artifact, Workspace},
};
use super::{plan, worker};
use std::collections::BTreeMap;

pub const TECHNICAL: &str = "可恢复的编辑阻塞 · ";

/// Only explicit technical reports and recognizable legacy editor reports
/// can bypass the generic clarification path. A model cannot grant authority.
pub fn technical(kind: &str, detail: &str) -> bool {
    let detail = detail.to_lowercase();
    if [
        "未授权",
        "未获授权",
        "需要授权",
        "权限不足",
        "缺少权限",
        "无权访问",
        "禁止读取",
        "禁止写入",
        "需要用户确认",
        "需要用户裁决",
        "请用户确认",
        "需求冲突",
        "用户选择",
        "业务决策",
        "用户澄清",
        "user approval",
        "permission denied",
        "not authorized",
        "requires user confirmation",
    ]
    .iter()
    .any(|key| detail.contains(key))
    {
        return false;
    }
    kind == "technical"
        || [
            "补读",
            "分段预览",
            "提取记录",
            "文件预览",
            "精确替换",
            "精确匹配",
            "上下文不足",
            "缺少原文",
            "未截断原文",
            "上游候选",
            "edits.find",
            "truncated source",
            "source excerpt",
        ]
        .iter()
        .any(|key| detail.contains(key))
}

#[derive(Clone, Default)]
pub struct Progress {
    key: String,
    files: BTreeMap<String, Artifact>,
    summaries: Vec<String>,
    complete: bool,
}

// A transfer may keep a validated slice. Bind it to the authorized task,
// original bytes, dependency evidence and command receipts, not a pool slot.
fn key(t: &Task, v: &View, w: &Workspace, stamp: &Stamp) -> String {
    let mut h = evidence::Manifest::default();
    h.part(&v.id);
    h.part(&v.spec_version);
    h.part(
        serde_json::to_vec(&Task {
            model: 0,
            ..t.clone()
        })
        .unwrap(),
    );
    h.part(serde_json::to_vec(&stamp.upstream).unwrap());
    h.part(&stamp.proof_id);
    for path in t.reads.iter().chain(&t.writes) {
        h.file(path, w.text(path).map(str::as_bytes));
    }
    if let Some(c) = v.cells.iter().find(|c| c.task.task_id == t.task_id) {
        h.part(serde_json::to_vec(&(&c.command_results, &c.external_reads)).unwrap());
    }
    h.finish()
}

impl Progress {
    pub fn owns(&self, a: &Artifact) -> bool {
        self.files.get(&a.path).is_some_and(|old| {
            old.author == a.author && old.bytes == a.bytes && old.description == a.description
        })
    }
    pub fn keep(&mut self, part: &Task, result: Product) -> Res<()> {
        if !result.accepted
            || !result.gaps.is_empty()
            || result.artifacts.len() != part.writes.len()
            || result.artifacts.iter().any(|a| {
                a.author != part.model
                    || !part.writes.contains(&a.path)
                    || self.files.contains_key(&a.path)
            })
        {
            return Err("文件分批交付与授权不一致".into());
        }
        self.summaries.push(result.summary);
        for a in result.artifacts {
            self.files.insert(a.path.clone(), a);
        }
        Ok(())
    }
    pub fn finish(&mut self, task: &Task, product: &mut Product) -> Res<()> {
        if self.files.len() + product.artifacts.len() != task.writes.len()
            || task.writes.iter().any(|p| {
                !self.files.contains_key(p) && !product.artifacts.iter().any(|a| &a.path == p)
            })
        {
            return Err("分批交付缺少文件，未采纳".into());
        }
        product.artifacts.extend(self.files.values().cloned());
        self.summaries.push(std::mem::take(&mut product.summary));
        product.summary = self.summaries.join("\n\n");
        self.complete = true;
        Ok(())
    }
    pub fn handoff(&self) -> String {
        self.summaries.join("\n\n")
    }
}

pub(super) fn subset(task: &Task, writes: Vec<String>) -> Task {
    let reads = task
        .reads
        .iter()
        .filter(|p| !task.writes.contains(p) || writes.contains(p))
        .cloned()
        .collect();
    Task {
        writes,
        reads,
        ..task.clone()
    }
}

/// A complete JSON reply may contain a good file beside a missing file or
/// an invalid patch. Re-validate the *entire* output for each path. Never
/// merge across paths on an unknown field, foreign path, or broken envelope.
pub(super) fn retain_valid(
    spec: &Spec,
    v: &View,
    w: &mut Workspace,
    i: usize,
    stamp: &Stamp,
    part: &Task,
    reply: &super::context::Reply,
) -> Res<Vec<String>> {
    if part.writes.len() < 2 || spec.stage(part.stage)?.kind != Kind::Build || !spec.repair {
        return Ok(vec![]);
    }
    let doc = plan::parse::<serde_json::Value>(&reply.text)?;
    let Some(obj) = doc.as_object() else {
        return Ok(vec![]);
    };
    if obj
        .keys()
        .any(|k| !matches!(k.as_str(), "summary" | "files" | "edits"))
        || !doc["summary"]
            .as_str()
            .is_some_and(|s| !s.trim().is_empty())
    {
        return Ok(vec![]);
    }
    for name in ["files", "edits"] {
        if let Some(list) = obj.get(name) {
            if !list.as_array().is_some_and(|rows| {
                rows.iter().all(|r| {
                    r["path"]
                        .as_str()
                        .is_some_and(|path| part.writes.iter().any(|p| p == path))
                })
            }) {
                return Ok(vec![]);
            }
        }
    }
    let mut valid = Vec::new();
    for path in &part.writes {
        let mut item = doc.clone();
        for name in ["files", "edits"] {
            if let Some(rows) = item.get_mut(name).and_then(|x| x.as_array_mut()) {
                rows.retain(|r| r["path"].as_str() == Some(path));
            }
        }
        let sub = subset(part, vec![path.clone()]);
        if let Ok(worker::Outcome::Done(mut product)) =
            worker::decode_reply(spec, &sub, w, &item.to_string(), &reply.excerpts)
        {
            if !product
                .artifacts
                .iter()
                .any(|a| w.text(path).map(str::as_bytes) != Some(&a.bytes))
            {
                continue;
            }
            // The overall claim could describe a rejected sibling.
            product.summary = format!("{path} 已独立核对并保留候选，尚未应用。");
            valid.push((sub, product));
        }
    }
    if valid.is_empty() || valid.len() == part.writes.len() {
        return Ok(vec![]);
    }
    let task = &v.cells[i].task;
    let identity = key(task, v, w, stamp);
    let saved = w
        .slices
        .entry(task.task_id.clone())
        .or_insert_with(|| Progress {
            key: identity.clone(),
            ..Default::default()
        });
    if saved.key != identity || saved.complete {
        return Err("分批交付已失效，未合并".into());
    }
    let mut names = vec![];
    for (sub, product) in valid {
        saved.keep(&sub, product)?;
        names.extend(sub.writes);
    }
    Ok(names)
}

/// Split *before* asking for an edit. Count escaped bodies for the CLI,
/// reserve capacity for instructions/notes, and still let the real serializer
/// enforce both ceilings. A large individual file uses exact read windows.
pub fn batches(
    spec: &Spec,
    v: &View,
    w: &mut Workspace,
    i: usize,
    stamp: &Stamp,
) -> Res<Vec<Task>> {
    let c = &v.cells[i];
    let task = &c.task;
    if task.writes.len() < 2 || spec.stage(task.stage)?.kind != Kind::Build {
        return Ok(vec![task.clone()]);
    }
    let identity = key(task, v, w, stamp);
    if w.slices
        .get(&task.task_id)
        .is_some_and(|p| p.key != identity || p.complete)
    {
        w.slices.remove(&task.task_id);
    }
    let cached = w.slices.get(&task.task_id);
    let member = spec.member(task.model)?;
    let bounded = member.route.engine != "codex";
    let single = c.checkpoints > 0 || c.repairs > 0 || cached.is_some();
    let mut bytes = 0;
    let mut tokens = 0;
    let mut groups: Vec<Vec<String>> = vec![];
    for path in &task.writes {
        if cached.is_some_and(|p| p.files.contains_key(path)) {
            continue;
        }
        let raw = w.text(path).unwrap_or_default();
        let content = serde_json::to_string(raw).unwrap();
        let n = spec.context_token_limit.map_or(0, |_| {
            tiktoken_rs::o200k_base_singleton().count_ordinary(&content)
        });
        if groups.is_empty()
            || single
            || (bounded && bytes + content.len() > PACKET_BYTES / 2)
            || spec
                .context_token_limit
                .is_some_and(|cap| tokens + n > cap as usize / 2)
        {
            groups.push(vec![]);
            bytes = 0;
            tokens = 0;
        }
        bytes += content.len();
        tokens += n;
        groups.last_mut().unwrap().push(path.clone());
    }
    if groups.len() == 1 && cached.is_none() {
        return Ok(vec![task.clone()]);
    }
    if groups.is_empty() {
        return Err("分批交付状态已变化".into());
    }
    w.slices
        .entry(task.task_id.clone())
        .or_insert_with(|| Progress {
            key: identity,
            ..Default::default()
        });
    Ok(groups
        .into_iter()
        .map(|writes| subset(task, writes))
        .collect())
}
