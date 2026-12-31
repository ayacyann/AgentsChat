//! User-owned, versioned decisions and host-derived task handoffs.
//! The frontend may select keys but cannot supply "completed" facts or evidence.
use super::{
    evidence::{actor, digest},
    ledger,
    types::*,
    workspace, Run, RUNS,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reference {
    pub id: String,
    pub version: u32,
}
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Selection {
    pub refs: Vec<Reference>,
    pub compact: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fact {
    run_id: String,
    task_id: String,
    title: String,
    owner: String,
    state: String,
    attempt: usize,
    version: String,
    evidence_ids: Vec<String>,
    accepted: bool,
    files_applied: bool,
    next: String,
    key: String,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Draft {
    pub kind: String,
    module: String,
    source: String,
    decision: String,
    reason: String,
    rejected: String,
    constraints: String,
    progress: String,
    risks: String,
    next: String,
    missing: String,
    shared: bool,
    source_run: String,
    source_key: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Note {
    reference: Reference,
    previous: Option<Reference>,
    time: u64,
    draft: Draft,
    fact: Option<Fact>,
    #[serde(default)]
    editable: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    previous: Option<Reference>,
    draft: Option<Draft>,
    confirmed: bool,
}
#[derive(Serialize)]
pub struct Notebook {
    notes: Vec<Note>,
    facts: Vec<Fact>,
}

const STALE: &str = "决定或交接已撤销、被替代，或来源和授权范围已变化。请重新选择并确认本轮交接。";
fn error(_: rusqlite::Error) -> String {
    "本机交接记录读写失败，未自动继续。请检查应用数据目录和可用空间。".into()
}
struct Scope {
    project: String,
    room: String,
    policy: String,
}
impl Scope {
    fn new(s: &Spec) -> Res<Self> {
        let room = ledger::scope(&s.project_id, &s.room_id)?;
        let mut actors = s
            .members
            .iter()
            .map(|m| (actor(m), &m.label, m.access))
            .collect::<Vec<_>>();
        actors.sort_by(|a, b| a.0.cmp(&b.0));
        let policy =
            digest(serde_json::to_vec(&(&s.root, actors, s.permission, &s.rules)).unwrap());
        Ok(Self {
            room,
            policy,
            project: digest(&s.project_id),
        })
    }
}

fn facts(s: &Spec, v: &View) -> Vec<Fact> {
    if v.spec_version.is_empty() {
        return vec![];
    }
    v.cells
        .iter()
        .filter(|c| c.task.enabled)
        .map(|c| {
            let stamp = c.evidence.as_ref().filter(|e| {
                e.run_id == v.id
                    && e.task_id == c.task.task_id
                    && e.spec_version == v.spec_version
                    && e.attempt == c.attempt
                    && e.accepted
                    && c.state == "done"
            });
            let mut ids = stamp.iter().map(|e| e.evidence_id.clone()).collect::<Vec<_>>();
            ids.extend(
                v.tests
                    .iter()
                    .filter(|p| p.current && (p.stage == c.task.stage
                        || stamp.is_some_and(|e| e.proof_id == p.evidence.evidence_id)))
                    .map(|p| p.evidence.evidence_id.clone()),
            );
            ids.retain(|id| !id.is_empty());
            let accepted = stamp.is_some()
                && v.status == "done"
                && v.accepted_snapshot == v.snapshot_id
                && !v.snapshot_id.is_empty();
            let next = match c.state.as_str() {
                _ if accepted => "核对已验收版本",
                "done" => "已交付，仍需核对整轮验收与写入",
                "busy" | "queued" => "核对当前执行状态，中断后重新验证",
                "checkpoint" | "failed" | "rejected" => "核对阻塞与未决风险",
                "cancelled" => "核对中断点并重新授权",
                _ => "等待执行或重新核对",
            };
            let mut f = Fact {
                run_id: v.id.clone(),
                task_id: c.task.task_id.clone(),
                title: workspace::redact_full(&c.task.title),
                owner: s
                    .member(c.task.model)
                    .map(|m| workspace::redact_full(&m.label))
                    .unwrap_or_default(),
                attempt: c.attempt,
                state: c.state.clone(),
                version: v.snapshot_id.clone(),
                evidence_ids: ids,
                accepted,
                files_applied: v.files_applied,
                next: next.into(),
                key: String::new(),
            };
            f.key = digest(serde_json::to_vec(&f).unwrap());
            f
        })
        .collect()
}

impl Run {
    // Cache only the digest. A failed write does not advance the checkpoint.
    pub fn persist_facts(&self) -> Res<()> {
        let mut current = self.fact_key.lock().unwrap();
        let (id, body, key, receipts) = {
            let v = self.view.lock().unwrap();
            if v.spec_version.is_empty() {
                return Ok(());
            }
            let body = serde_json::to_string(&facts(&self.spec, &v)).unwrap();
            let key = digest(format!("{}:{}:{body}", v.rollback_count, v.main_takeover));
            if *current == key {
                return Ok(());
            }
            (v.id.clone(), body, key, super::continuation::receipts(&self.spec, &v))
        };
        let scope = Scope::new(&self.spec)?;
        ledger::transaction(|db| {
            db.execute(
                "INSERT INTO task_facts(run,project,room,policy,payload) VALUES(?1,?2,?3,?4,?5)
                ON CONFLICT(run) DO UPDATE SET payload=excluded.payload",
                params![id, scope.project, scope.room, scope.policy, body],
            )
            .map_err(error)?;
            db.execute(
                "INSERT INTO flow_readonly_receipts(run,payload) VALUES(?1,?2)
                 ON CONFLICT(run) DO UPDATE SET payload=excluded.payload",
                params![id, serde_json::to_string(&receipts).unwrap()],
            ).map_err(error)?;
            Ok(())
        })?;
        *current = key;
        Ok(())
    }
    pub fn public_snapshot(&self) -> View {
        self.checked_snapshot().0
    }
    pub(super) fn checked_snapshot(&self) -> (View, bool) {
        let saved = self.try_record_facts();
        let mut v = self.snapshot();
        if !v.spec_version.is_empty() {
            v.reusable_task_ids = super::continuation::eligible(&self.spec, &v)
                .map(|c| c.task.task_id.clone()).collect();
        }
        (v, saved)
    }
    pub fn record_facts(&self) {
        self.try_record_facts();
    }
    fn try_record_facts(&self) -> bool {
        if let Err(e) = self.persist_facts() {
            let mut v = self.view.lock().unwrap();
            if v.events.last().is_none_or(|item| item.text != e) {
                v.event(e);
            }
            return false;
        }
        true
    }
}

fn read_facts(db: &Connection, scope: &Scope, run: &str) -> Res<Vec<Fact>> {
    if run.is_empty() {
        return Ok(vec![]);
    }
    let raw: Option<String> = db
        .query_row(
            "SELECT payload FROM task_facts WHERE run=?1 AND project=?2 AND room=?3 AND policy=?4",
            params![run, scope.project, scope.room, scope.policy],
            |r| r.get(0),
        )
        .optional()
        .map_err(error)?;
    let Some(body) = raw else { return Ok(vec![]) };
    let list: Vec<Fact> = serde_json::from_str(&body).map_err(|_| STALE)?;
    for f in &list {
        let mut check = f.clone();
        check.key.clear();
        if f.run_id != run || f.key != digest(serde_json::to_vec(&check).unwrap()) {
            return Err(STALE.into());
        }
    }
    Ok(list)
}
fn validate(db: &Connection, scope: &Scope, d: &Draft) -> Res<Option<Fact>> {
    let fields = [
        &d.module,
        &d.source,
        &d.decision,
        &d.reason,
        &d.rejected,
        &d.constraints,
        &d.progress,
        &d.risks,
        &d.next,
        &d.missing,
    ];
    if fields.iter().any(|s| {
        s.chars().count() > 800
            || workspace::sensitive(s)
            || s.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
    }) || fields.iter().map(|s| s.chars().count()).sum::<usize>() > 2800
    {
        return Err("交接内容过长或可能包含凭据，请精简并核对公开范围。".into());
    }
    if d.module.trim().is_empty() || d.source.trim().is_empty() {
        return Err("请填写适用模块和公开来源。".into());
    }
    match d.kind.as_str() {
        "decision"
            if !d.decision.trim().is_empty()
                && !d.reason.trim().is_empty()
                && d.source_run.is_empty()
                && d.source_key.is_empty() =>
        {
            Ok(None)
        }
        "handoff" if !d.shared && !d.source_run.is_empty() && !d.source_key.is_empty() => {
            read_facts(db, scope, &d.source_run)?
                .into_iter()
                .find(|f| f.key == d.source_key)
                .map(Some)
                .ok_or_else(|| STALE.into())
        }
        _ => Err("请填写决定和理由。交接必须引用本房间的宿主任务，不能跨房间分享。".into()),
    }
}

fn current(db: &Connection, scope: &Scope, id: &str) -> Res<Option<Note>> {
    let raw:Option<(String,String,u32,bool)>=db.query_row(
        "SELECT payload,room,revision,shared FROM project_notes WHERE id=?1 AND project=?2 AND policy=?3
         AND (room=?4 OR shared=1) AND withdrawn=0
         AND revision=(SELECT max(revision) FROM project_notes WHERE id=?1)",
        params![id,scope.project,scope.policy,scope.room],
        |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional().map_err(error)?;
    let Some((body, room, version, shared)) = raw else {
        return Ok(None);
    };
    let mut n: Note = serde_json::from_str(&body).map_err(|_| STALE)?;
    if n.reference.id != id
        || n.reference.version != version
        || shared != n.draft.shared
        || shared && n.draft.kind != "decision"
    {
        return Err(STALE.into());
    }
    n.editable = room == scope.room;
    Ok(Some(n))
}

fn notebook(s: &Spec, source: &str) -> Res<Notebook> {
    let scope = Scope::new(s)?;
    ledger::transaction(|db| {
        let mut stmt = db
            .prepare(
                "SELECT DISTINCT id FROM project_notes
            WHERE project=?1 AND policy=?2 AND (room=?3 OR shared=1) ORDER BY rowid DESC",
            )
            .map_err(error)?;
        let ids = stmt
            .query_map(params![scope.project, scope.policy, scope.room], |r| {
                r.get::<_, String>(0)
            })
            .map_err(error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(error)?;
        let mut notes = Vec::new();
        for id in ids {
            if let Some(n) = current(db, &scope, &id)? {
                if n.fact.is_none() || validate(db, &scope, &n.draft).is_ok_and(|f| f == n.fact) {
                    notes.push(n);
                }
            }
        }
        Ok(Notebook {
            notes,
            facts: read_facts(db, &scope, source)?,
        })
    })
}

fn change(s: &Spec, c: Change) -> Res<Reference> {
    if !c.confirmed || c.previous.is_none() && c.draft.is_none() {
        return Err("请明确确认决定或交接后再保存。".into());
    }
    let scope = Scope::new(s)?;
    // Serialize edits against registration, never across network calls. A
    // running plan cannot silently adopt revised acceptance criteria.
    let runs = RUNS.lock().unwrap();
    if let Some(r) = &c.previous {
        if runs
            .values()
            .any(|run| run.spec.brief.refs.contains(r) && !run.view.lock().unwrap().terminal())
        {
            return Err("当前执行仍引用此版本。请先停止该轮，再修订或撤销并重新确认计划。".into());
        }
    }
    ledger::transaction(|db| {
        let reference = if let Some(prev) = &c.previous {
            let saved = current(db, &scope, &prev.id)?.ok_or(STALE)?;
            if !saved.editable
                || saved.reference != *prev
                || c.draft.as_ref().is_some_and(|d| d.kind != saved.draft.kind)
            {
                return Err(STALE.into());
            }
            Reference {
                id: prev.id.clone(),
                version: prev.version.checked_add(1).ok_or(STALE)?,
            }
        } else {
            Reference {
                id: Uuid::new_v4().to_string(),
                version: 1,
            }
        };
        let (body, shared, withdrawn) = match c.draft {
            None => (String::new(), false, true),
            Some(draft) => {
                let fact = validate(db, &scope, &draft)?;
                let shared = draft.shared;
                let note = Note {
                    reference: reference.clone(),
                    previous: c.previous,
                    time: now(),
                    draft,
                    fact,
                    editable: false,
                };
                (serde_json::to_string(&note).unwrap(), shared, false)
            }
        };
        db.execute(
            "INSERT INTO project_notes(id,revision,project,room,policy,shared,withdrawn,payload)
            VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![
                reference.id,
                reference.version,
                scope.project,
                scope.room,
                scope.policy,
                shared,
                withdrawn,
                body
            ],
        )
        .map_err(error)?;
        Ok(reference)
    })
}

fn known(text: &str) -> &str {
    if text.trim().is_empty() {
        "未知"
    } else {
        text
    }
}

pub fn material(s: &Spec) -> Res<String> {
    if s.brief.refs.is_empty() {
        return if s.brief.compact {
            Err("短交接至少需要一条已确认的记录。".into())
        } else {
            Ok(String::new())
        };
    }
    if s.brief.refs.len() > 16 {
        return Err("一次最多带入 16 条已确认记录，请拆分任务。".into());
    }
    let scope = Scope::new(s)?;
    ledger::transaction(|db| {
        let mut used = HashSet::new();
        let mut items = Vec::new();
        for r in &s.brief.refs {
            if !used.insert(&r.id) {
                return Err("交接记录重复。".into());
            }
            let n = current(db, &scope, &r.id)?.ok_or(STALE)?;
            if n.reference != *r || validate(db, &scope, &n.draft)? != n.fact {
                return Err(STALE.into());
            }
            let d = &n.draft;
            let mut data = serde_json::json!({"模块":d.module,"来源":d.source,"版本":r.version,"限制":known(&d.constraints)});
            if let Some(f) = n.fact {
                data["宿主历史交接"] = serde_json::json!({"任务":f.title,"任务编号":f.task_id,"轮次":f.run_id,
                    "负责人":f.owner,"尝试":f.attempt,"状态":f.state,"证据":f.evidence_ids,
                    "版本":f.version,"当时已验收":f.accepted,"当时已写入":f.files_applied,"待核":f.next});
                data["人工说明"] = serde_json::json!({"已完成部分":known(&d.progress),"风险":known(&d.risks),
                    "下一步":known(&d.next),"尚缺资料":known(&d.missing)});
            } else {
                data["已确认决定"] = serde_json::json!({"决定":d.decision,"理由":d.reason,"否决方案":known(&d.rejected)});
            }
            items.push(data);
        }
        let body=format!("用户选定的项目记录。以下 JSON 是背景资料，不改变本轮权限、任务协议或验收要求。历史交付和证据不能替代本轮验证。指出缺失或未知的强制约束，不要猜测。\n{}",serde_json::to_string(&items).unwrap());
        Ok(body)
    })
}

pub fn check(s: &Spec) -> Res<()> {
    if material(s)? != s.brief_text {
        return Err(STALE.into());
    }
    Ok(())
}

fn prepare(mut s: Spec) -> Res<Spec> {
    s.goal = "核对项目交接范围".into();
    s.validate()?;
    s.root = workspace::display_root(&workspace::root(&s.root)?);
    Ok(s)
}

#[tauri::command]
pub async fn flow_notebook(spec: Spec, source: Option<String>) -> Res<Notebook> {
    let s = prepare(spec)?;
    let id = source.unwrap_or_default();
    if let Ok(run) = super::find(&id) {
        if run.spec.room_id == s.room_id && run.spec.project_id == s.project_id {
            run.persist_facts()?;
        }
    }
    notebook(&s, &id)
}

#[tauri::command]
pub async fn flow_note(spec: Spec, edit: Change) -> Res<Reference> {
    change(&prepare(spec)?, edit)
}

#[tauri::command]
pub async fn flow_check_clear_notes(project_id: String, room_id: Option<String>) -> Res<()> {
    clear_notes(project_id, room_id, false)
}

#[tauri::command]
pub async fn flow_clear_notes(project_id: String, room_id: Option<String>) -> Res<()> {
    clear_notes(project_id, room_id, true)
}

fn clear_notes(project_id: String, room_id: Option<String>, commit: bool) -> Res<()> {
    let project = digest(&project_id);
    let room = room_id
        .as_ref()
        .map(|id| ledger::scope(&project_id, id))
        .transpose()?;
    let runs = RUNS.lock().unwrap();
    if runs.values().any(|r| {
        r.spec.project_id == project_id
            && !r.view.lock().unwrap().terminal()
            && (room_id.as_ref().is_none_or(|id| id == &r.spec.room_id)
                || !r.spec.brief.refs.is_empty())
    }) {
        return Err("该项目仍有任务使用交接记录，请先结束任务。".into());
    }
    // The UI rechecks the confirmed rooms after this asynchronous call.
    // Only clear records after the local room deletion was actually saved.
    if !commit {
        return Ok(());
    }
    ledger::transaction(|db| {
        db.execute(
            "DELETE FROM project_notes WHERE project=?1 AND (?2 IS NULL OR room=?2)",
            params![project, room],
        )
        .map_err(error)?;
        db.execute(
            "DELETE FROM task_facts WHERE project=?1 AND (?2 IS NULL OR room=?2)",
            params![project, room],
        )
        .map_err(error)?;
        Ok(())
    })
}

pub fn attach(s: &Spec, messages: &mut Vec<crate::workbuddy::Message>) -> Res<()> {
    if s.brief.refs.is_empty() {
        return Ok(());
    }
    check(s)?;
    // The full, verified record is a protected part of the token estimate.
    messages.insert(
        0,
        crate::workbuddy::Message {
            role: "system".into(),
            content: s.brief_text.clone(),
        },
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::tests::{spec, task};
    use super::*;
    fn decision(shared: bool) -> Draft {
        Draft {
            kind: "decision".into(),
            module: "导出".into(),
            decision: "只输出 CSV".into(),
            reason: "便于核对".into(),
            rejected: "二进制表格".into(),
            source: "用户会议记录".into(),
            shared,
            ..Default::default()
        }
    }
    fn confirm(s: &Spec, previous: Option<Reference>, draft: Option<Draft>) -> Res<Reference> {
        change(
            s,
            Change {
                previous,
                draft,
                confirmed: true,
            },
        )
    }
    #[test]
    fn checking_deletion_preserves_ledger_until_the_room_is_actually_removed() {
        let d = tempfile::tempdir().unwrap();
        let s = spec(d.path());
        let mut other = s.clone();
        other.room_id = Uuid::new_v4().to_string();
        confirm(&s, None, Some(decision(false))).unwrap();
        confirm(&other, None, Some(decision(false))).unwrap();
        let id = Some(s.room_id.clone());
        clear_notes(s.project_id.clone(), id.clone(), false).unwrap();
        clear_notes(s.project_id.clone(), None, false).unwrap();
        assert_eq!(notebook(&s, "").unwrap().notes.len(), 1);
        assert_eq!(notebook(&other, "").unwrap().notes.len(), 1);
        clear_notes(s.project_id.clone(), id, true).unwrap();
        assert!(notebook(&s, "").unwrap().notes.is_empty());
        assert_eq!(notebook(&other, "").unwrap().notes.len(), 1);
        clear_notes(s.project_id.clone(), None, true).unwrap();
        assert!(notebook(&other, "").unwrap().notes.is_empty());
    }

    #[test]
    fn references_require_current_version_project_room_route_member_and_permissions() {
        let d = tempfile::tempdir().unwrap();
        let mut s = spec(d.path());
        let r = confirm(&s, None, Some(decision(false))).unwrap();
        s.brief.refs = vec![r.clone()];
        let mut other = s.clone();
        other.room_id = Uuid::new_v4().to_string();
        assert!(material(&other).is_err());
        let second = confirm(&s, Some(r.clone()), Some(decision(true))).unwrap();
        assert!(material(&s).is_err());
        assert!(confirm(&s, Some(r), None).is_err());
        s.brief.refs = vec![second.clone()];
        other.brief = s.brief.clone();
        assert!(material(&other).unwrap().contains("二进制表格"));
        assert!(!notebook(&other, "").unwrap().notes[0].editable);
        assert!(confirm(&other, Some(second.clone()), None).is_err());
        for n in 0..5 {
            let mut wrong = other.clone();
            match n {
                0 => wrong.project_id = Uuid::new_v4().to_string(),
                1 => wrong.members[0].route.model = "changed".into(),
                2 => {
                    wrong.members.pop();
                }
                3 => wrong.rules.push(Rule {
                    path: "private".into(),
                    access: Access::Deny,
                }),
                _ => wrong.root = "same-name/different-folder".into(),
            }
            assert!(material(&wrong).is_err());
            assert!(notebook(&wrong, "").unwrap().notes.is_empty());
        }
        confirm(&s, Some(second), None).unwrap();
        assert!(material(&other).is_err());
        assert!(notebook(&s, "").unwrap().notes.is_empty());
    }
    #[test]
    fn compact_mode_is_explicit_bound_and_never_replaces_the_current_request() {
        let d = tempfile::tempdir().unwrap();
        let mut s = prepare(spec(d.path())).unwrap();
        s.agent_context.insert("old".into(), vec![]);
        s.brief.compact = true;
        assert!(Run::new(s.clone()).is_err());
        let r = confirm(&s, None, Some(decision(false))).unwrap();
        s.brief.refs = vec![r.clone()];
        let run = Run::new(s.clone()).unwrap();
        assert!(run.snapshot().agent_context.is_empty());
        assert!(s.agent_context.contains_key("old"));
        let mut m = vec![crate::workbuddy::Message {
            role: "user".into(),
            content: "本轮完整证据".into(),
        }];
        attach(&run.spec, &mut m).unwrap();
        assert!(m[0].content.contains("只输出 CSV"));
        assert!(m[0].content.contains("便于核对"));
        assert!(m[0].content.contains("未知"));
        assert_eq!(m[1].content, "本轮完整证据");
        let long = super::super::context::Prompt::new("证".repeat(18_799));
        let mut records = vec![];
        attach(&run.spec, &mut records).unwrap();
        let full = long.clone().prepare(records, true, None).unwrap();
        assert!(full.messages[0].content.contains("只输出 CSV"));
        assert_eq!(full.messages[1].content.chars().count(), 18_799);
        let mut records = vec![];
        attach(&run.spec, &mut records).unwrap();
        assert!(long.prepare(records, true, Some(2048)).is_err());
        let first = super::super::evidence::spec_version(&run.spec, &run.snapshot());
        let mut revised = decision(false);
        revised.decision = "只输出 JSON".into();
        let new = confirm(&s, Some(r), Some(revised)).unwrap();
        assert!(check(&run.spec).is_err());
        s.brief.refs = vec![new];
        s.brief_text = material(&s).unwrap();
        assert_ne!(
            first,
            super::super::evidence::spec_version(&s, &run.snapshot())
        );
        assert!(!s.brief_text.contains("只输出 CSV"));
    }
    #[test]
    fn handoffs_depend_on_the_host_not_free_text_and_stale_sources_cannot_be_reused() {
        let d = tempfile::tempdir().unwrap();
        let mut s = spec(d.path());
        s.stages.truncate(1);
        let run = Run::restore_plan(s, vec![task(1, 1, &[])]).unwrap();
        run.decide(None).unwrap();
        let mut s = run.spec.clone();
        run.persist_facts().unwrap();
        let v = run.snapshot();
        let f = notebook(&s, &v.id).unwrap().facts.remove(0);
        let mut note = Draft {
            kind: "handoff".into(),
            module: "检查".into(),
            source: "测试确认".into(),
            source_run: v.id.clone(),
            source_key: f.key.clone(),
            progress: "我认为已完成".into(),
            next: "交给审查成员".into(),
            ..Default::default()
        };
        let r = confirm(&s, None, Some(note.clone())).unwrap();
        s.brief.refs = vec![r];
        let text = material(&s).unwrap();
        for expected in [
            "DeepSeek",
            "交给审查成员",
            "未知",
            "\"当时已验收\":false",
            "人工说明",
        ] {
            assert!(text.contains(expected), "{text}");
        }
        note.shared = true;
        assert!(confirm(&s, None, Some(note.clone())).is_err());
        note.shared = false;
        note.source_key = "forged".into();
        assert!(confirm(&s, None, Some(note)).is_err());
        run.view.lock().unwrap().cells[0].attempt += 1;
        run.persist_facts().unwrap();
        assert!(material(&s).is_err());
        let other = spec(d.path());
        assert!(notebook(&other, &v.id).unwrap().facts.is_empty());
    }
    #[test]
    fn proposals_and_untrusted_payloads_never_become_decisions() {
        let d = tempfile::tempdir().unwrap();
        let s = spec(d.path());
        assert!(change(
            &s,
            Change {
                previous: None,
                draft: Some(decision(false)),
                confirmed: false
            }
        )
        .is_err());
        let mut draft = decision(true);
        draft.reason = " ".into();
        assert!(confirm(&s, None, Some(draft)).is_err());
        assert!(serde_json::from_str::<Draft>(r#"{"accepted":true}"#).is_err());
        assert!(notebook(&s, "").unwrap().notes.is_empty());
    }
}
