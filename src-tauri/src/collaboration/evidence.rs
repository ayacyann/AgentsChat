//! Evidence belongs to a host run. A saved View is never a source of authority.
use super::{types::*, Workspace};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

#[derive(Default)]
pub struct Manifest(Sha256);
impl Manifest {
    pub fn part(&mut self, bytes: impl AsRef<[u8]>) {
        let data = bytes.as_ref();
        self.0.update((data.len() as u64).to_be_bytes());
        self.0.update(data);
    }
    pub fn file(&mut self, path: &str, data: Option<&[u8]>) {
        self.part(path.replace('\\', "/"));
        self.part([u8::from(data.is_some())]);
        if let Some(bytes) = data {
            self.part(bytes);
        }
    }
    pub fn finish(self) -> String {
        format!("{:x}", self.0.finalize())
    }
}

pub fn digest(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub fn actor(member: &Member) -> String {
    let r = &member.route;
    // No labels, credentials or pool positions in the public identifier.
    digest(serde_json::to_vec(&(&r.id, &r.engine, &r.base, &r.model, &r.auth, r.via_magpie)).unwrap())
}

pub fn spec_version(spec: &Spec, v: &View) -> String {
    let members: Vec<_> = spec.members.iter().map(|m| (actor(m), m.access)).collect();
    // The actor is checked on each ticket. An explicit reassignment keeps
    // the criteria of unrelated branches stable.
    let tasks: Vec<_> = v.cells.iter().map(|c| Task { model: 0, ..c.task.clone() }).collect();
    let base = digest(serde_json::to_vec(&(
        &spec.goal, &spec.title, &spec.root, &spec.stages, &spec.rules,
        spec.permission, v.test_kind(spec), spec.report_on_failure, members, tasks,
        &spec.brief, digest(&spec.brief_text),
    )).unwrap());
    match spec.delivery_mode {
        None => base,
        Some(mode) => digest(serde_json::to_vec(&(base, mode, &spec.report_source_id, digest(&spec.report_text))).unwrap()),
    }
}

fn files<'a>(w: &Workspace, paths: impl Iterator<Item = &'a String>, m: &mut Manifest) {
    for path in paths.collect::<BTreeSet<_>>() {
        m.part("baseline");
        m.file(path, w.base.get(path).and_then(Option::as_deref));
        w.bind_protected_input(path, m);
        if let Some(a) = w.changes.get(path) {
            m.part("candidate");
            m.file(path, Some(&a.bytes));
            m.part((a.author as u64).to_be_bytes());
            if let Some(description) = &a.description {
                m.part(description);
            }
        }
    }
}

pub fn snapshot(v: &View, w: &Workspace) -> String {
    let mut m = Manifest::default();
    m.part("agentschat/overlay/1");
    m.part(&v.id);
    m.part(&v.spec_version);
    files(w, w.base.keys(), &mut m);
    m.finish()
}

pub fn refresh(v: &mut View, w: &Workspace) {
    v.snapshot_id = snapshot(v, w);
    v.changes = w.list();
    for p in &mut v.tests {
        p.current &= p.evidence.snapshot_id == v.snapshot_id
            && p.evidence.run_id == v.id && p.evidence.spec_version == v.spec_version;
    }
}

pub fn begin(spec: &Spec, v: &mut View, w: &Workspace) {
    v.spec_version = spec_version(spec, v);
    refresh(v, w);
}

pub fn ticket(spec: &Spec, v: &View, w: &Workspace, index: usize) -> Res<Stamp> {
    let c = &v.cells[index];
    let t = &c.task;
    let kind = spec.stage(t.stage)?.kind;
    let mut stamp = Stamp {
        evidence_id: uuid::Uuid::new_v4().to_string(),
        run_id: v.id.clone(),
        task_id: t.task_id.clone(),
        attempt: c.attempt,
        actor: actor(spec.member(t.model)?),
        spec_version: v.spec_version.clone(),
        snapshot_id: v.snapshot_id.clone(),
        upstream: super::modules::upstream(v, t)
            .filter_map(|p| p.evidence.as_ref().map(|e| e.evidence_id.clone())).collect(),
        proof_id: v.tests.iter().rev().find(|p| p.current)
            .map(|p| p.evidence.evidence_id.clone()).unwrap_or_default(),
        ..Default::default()
    };
    let mut m = Manifest::default();
    if matches!(kind, Kind::Review | Kind::Test | Kind::Summary) {
        m.part(snapshot(v, w));
    } else {
        files(w, t.reads.iter().chain(&t.writes), &mut m);
    }
    m.part(serde_json::to_vec(t).unwrap());
    if !c.command_results.is_empty() || !c.external_reads.is_empty() {
        m.part(serde_json::to_vec(&(&c.command_results, &c.external_reads)).unwrap());
    }
    stamp.input_id = m.finish();
    if super::continuation::readonly(spec, t) && c.external_reads.is_empty() {
        stamp.read_fingerprints = t.reads.iter().map(|path| {
            let mut file = Manifest::default();
            file.part(&t.task_id);
            files(w, std::iter::once(path), &mut file);
            file.finish()
        }).collect();
    }
    Ok(stamp)
}

/// Recheck only the upstream deliveries that were actually handed off.
/// Another parallel branch finishing after dispatch is not an invalidation.
pub fn valid(spec: &Spec, v: &View, w: &Workspace, index: usize, sent: &Stamp) -> bool {
    if v.terminal() || v.cells.get(index).is_none_or(|c| c.state != "busy") {
        return false;
    }
    ticket(spec, v, w, index).is_ok_and(|n| {
        n.run_id == sent.run_id && n.task_id == sent.task_id && n.actor == sent.actor
            && n.attempt == sent.attempt && n.spec_version == sent.spec_version
            && n.input_id == sent.input_id
            && sent.upstream.iter().all(|id| n.upstream.contains(id))
            && (sent.proof_id.is_empty() || n.proof_id == sent.proof_id)
    })
}

pub fn blockers(spec: &Spec, v: &View) -> Vec<String> {
    let mut issues = super::review::missing(v).into_iter().map(|name|format!("反例未核验 · {name}")).collect::<Vec<_>>();
    if super::modules::status(v).iter().any(|m| !m.integrated()) {
        issues.push("模块交付版本已变化，需重新完成独立集成审查".into());
    }
    let last_write = v.cells.iter().filter(|c| c.task.enabled && !c.task.writes.is_empty())
        .map(|c| c.task.stage).max().unwrap_or_default();
    if v.main_takeover && last_write > 0 && !v.cells.iter().any(|c|
        c.task.enabled && c.task.stage > last_write && c.state == "done"
            && c.review.as_ref().is_some_and(|r| r.independent && r.decision == "pass" && r.blocker.is_none())
            && super::review::identity(spec, v, &c.task).is_ok_and(|pair| pair.0))
    {
        issues.push("主控接管后的文件交付仍需独立审查".into());
    }
    for (i, c) in v.cells.iter().enumerate().filter(|(_, c)| c.task.enabled) {
        let t = &c.task;
        let Ok(stage) = spec.stage(t.stage) else {
            issues.push(format!("任务 #{} 阶段无效", i + 1));
            continue;
        };
        // A planned review of a design before implementation is not a final code review.
        let final_check = matches!(stage.kind, Kind::Review | Kind::Test | Kind::Summary)
            && t.stage >= last_write;
        if c.state != "done" || !c.evidence.as_ref().is_some_and(|e| {
            e.accepted && e.run_id == v.id && e.spec_version == v.spec_version
                && e.task_id == t.task_id && e.attempt == c.attempt
                && spec.member(t.model).is_ok_and(|m| actor(m) == e.actor)
                && (!final_check || e.snapshot_id == v.snapshot_id)
                && e.upstream.iter().all(|id| v.cells.iter().any(|up|
                    up.evidence.as_ref().is_some_and(|a| a.accepted && &a.evidence_id == id)))
        }) {
            issues.push(format!("任务 #{}「{}」缺少当前有效交付", i + 1, t.title));
        }
        if !c.gaps.is_empty() && (!v.changes.is_empty() || last_write > 0) {
            issues.push(format!("任务 #{} 仍有材料缺口，暂不能通过验收", i + 1));
        }
        if stage.kind == Kind::Review && !c.review.as_ref().is_some_and(|r| {
            let findings = r.decision == "findings" && !c.gaps.is_empty()
                && super::review::findings_allowed(v, t);
            let approved = r.decision == "pass" && (!super::review::requirements(v,t) ||
                (r.independent && !r.legacy && super::review::identity(spec,v,t).is_ok_and(|pair|pair.0)));
            r.blocker.is_none() && (approved || findings)
        }) {
            issues.push(format!("第 {} 阶段尚未满足审查条件",t.stage));
        }
        if stage.kind == Kind::Test {
            let proof = v.tests.iter().rev().find(|p| p.stage == t.stage && p.evidence.run_id == v.id);
            // A pre-implementation stage can have no candidates yet. This
            // never qualifies it as verification of a later file change.
            let no_candidate_expected = !final_check || (last_write == 0 && v.changes.is_empty());
            if !proof.is_some_and(|p| (p.ok || (p.skipped && no_candidate_expected))
                && p.evidence.spec_version == v.spec_version
                && (!final_check || (p.current && p.evidence.snapshot_id == v.snapshot_id))
                && c.evidence.as_ref().is_some_and(|e| e.proof_id == p.evidence.evidence_id)) {
                issues.push(format!("第 {} 阶段缺少匹配的宿主检查", t.stage));
            }
        }
    }
    issues
}

pub fn confirm(v: &View, supplied: Option<&str>, apply: bool) -> Res<()> {
    if v.snapshot_id.is_empty() || supplied != Some(v.snapshot_id.as_str()) {
        return Err("候选版本已变化，请刷新差异后重新确认".into());
    }
    if apply && !v.blockers.is_empty() {
        return Err(v.blockers.join("、"));
    }
    Ok(())
}
