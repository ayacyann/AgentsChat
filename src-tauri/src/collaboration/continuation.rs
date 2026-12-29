//! An offline view is not an execution lease. Only the text of a previously
//! verified, read-only delivery may cross into a freshly approved plan.
//! The local ledger stores digests only. Never restore files or test proofs.
use super::{evidence, ledger, types::*, Run, Workspace};
use rusqlite::OptionalExtension;
use std::collections::BTreeMap;

pub(super) type Verified = BTreeMap<String, (Stamp, String, Vec<String>)>;
const STALE: &str = "只读成果、前置输入或授权已变化，未重复调用模型。请核对后选择重新开始。";

fn readonly(spec: &Spec, task: &Task) -> bool {
    task.enabled
        && task.commands.is_empty()
        && task.writes.is_empty()
        && task.integration.is_none()
        && task.module.is_none()
        && !task.high_risk
        && !task.independent_required
        && spec
            .stage(task.stage)
            .is_ok_and(|s| matches!(s.kind, Kind::Analysis | Kind::Build))
}

pub(super) fn eligible<'a>(spec: &Spec, v: &'a View) -> impl Iterator<Item = &'a Cell> {
    // Include a result only if its complete evidence chain can also be reused.
    // Tasks in the same parallel stage can finish in any order.
    let mut ids = std::collections::HashSet::new();
    loop {
        let before = ids.len();
        for c in &v.cells {
            if !readonly(spec, &c.task) || !c.external_reads.is_empty() || c.state != "done" || c.output.is_empty() {
                continue;
            }
            let Some(e) = &c.evidence else {
                continue;
            };
            if e.accepted
                && e.run_id == v.id
                && e.task_id == c.task.task_id
                && e.attempt == c.attempt
                && e.spec_version == v.spec_version
                && e.proof_id.is_empty()
                && e.upstream.iter().all(|id| ids.contains(id))
            {
                ids.insert(e.evidence_id.clone());
            }
        }
        if ids.len() == before {
            break;
        }
    }
    v.cells.iter().filter(move |c| {
        c.evidence
            .as_ref()
            .is_some_and(|e| ids.contains(&e.evidence_id))
    })
}

fn signature(v: &View, cell: &Cell) -> String {
    // Preserve earlier receipts byte-for-byte when the optional field is
    // absent. Neither adding nor deleting findings can reuse the signature.
    let mut payload = serde_json::to_vec(&(
        &v.project_id,
        &v.room_id,
        &v.id,
        v.rollback_count,
        v.main_takeover,
        &cell.evidence,
        &cell.output,
    ))
    .unwrap();
    if !cell.gaps.is_empty() {
        serde_json::to_writer(&mut payload, &cell.gaps).unwrap();
    }
    evidence::digest(payload)
}

pub(super) fn receipts(spec: &Spec, v: &View) -> BTreeMap<String, String> {
    eligible(spec, v)
        .map(|c| (c.task.task_id.clone(), signature(v, c)))
        .collect()
}

pub(super) fn attach(run: &Run, old: View) -> Res<()> {
    if old.project_id != run.spec.project_id
        || old.room_id != run.spec.room_id
        || !matches!(
            old.status.as_str(),
            "saved" | "interrupted" | "failed" | "partial"
        )
        || old.files_applied
        || old.preview_written
    {
        return Err(STALE.into());
    }
    let proofs: BTreeMap<String, String> = ledger::transaction(|db| {
        let payload: Option<String> = db
            .query_row(
                "SELECT payload FROM flow_readonly_receipts WHERE run=?1",
                [&old.id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| STALE)?;
        serde_json::from_str(&payload.ok_or(STALE)?).map_err(|_| STALE.to_owned())
    })?;
    let mut prior = Verified::new();
    for c in eligible(&run.spec, &old) {
        if proofs.get(&c.task.task_id) != Some(&signature(&old, c)) {
            return Err(STALE.into());
        }
        prior.insert(
            c.task.task_id.clone(),
            (c.evidence.clone().ok_or(STALE)?, c.output.clone(), c.gaps.clone()),
        );
    }
    if prior.is_empty() || prior.len() != proofs.len() {
        return Err(STALE.into());
    }
    let mut view = run.view.lock().unwrap();
    view.source_run_id = old.id;
    view.rollback_count = old.rollback_count.min(run.spec.max_rollback);
    view.round = view.rollback_count;
    view.main_takeover = old.main_takeover;
    view.reusable_task_ids = prior.keys().cloned().collect();
    view.set(
        "plan",
        format!(
            "继续执行 · 批准后将重新核对 {} 项只读成果。文件、测试和审查会重新执行。",
            prior.len()
        ),
    );
    *run.continuation.lock().unwrap() = prior;
    Ok(())
}

pub(super) fn reuse(spec: &Spec, v: &mut View, w: &Workspace, prior: &Verified) -> Res<()> {
    let mut renewed = BTreeMap::new();
    for i in 0..v.cells.len() {
        let task = &v.cells[i].task;
        let Some((old, text, gaps)) = prior.get(&task.task_id) else {
            continue;
        };
        if !readonly(spec, task) || old.spec_version != v.spec_version {
            return Err(STALE.into());
        }
        let member = spec.member(task.model)?;
        let mut stamp = evidence::ticket(spec, v, w, i)?;
        if stamp.actor != old.actor || stamp.input_id != old.input_id {
            return Err(STALE.into());
        }
        stamp.accepted = true;
        stamp.attempt = 1;
        renewed.insert(old.evidence_id.clone(), stamp.evidence_id.clone());
        let c = &mut v.cells[i];
        c.state = "done".into();
        c.attempt = stamp.attempt;
        c.actual = member.route.model.clone();
        c.output = text.clone();
        c.gaps.clone_from(gaps);
        c.ended = now();
        c.note = "沿用已重新核对的只读成果，本轮未重复请求".into();
        c.evidence = Some(stamp);
    }
    if renewed.len() != prior.len() {
        return Err(STALE.into());
    }
    for cell in &mut v.cells {
        if let Some(stamp) = &mut cell.evidence {
            stamp.upstream = prior[&cell.task.task_id]
                .0
                .upstream
                .iter()
                .map(|id| renewed.get(id).cloned())
                .collect::<Option<_>>()
                .ok_or(STALE)?;
            cell.responses.push(AgentResponse {
                time: cell.ended,
                attempt: cell.attempt,
                model: cell.actual.clone(),
                text: cell.output.clone(),
                evidence: Some(stamp.clone()),
                accepted: true,
                kind: "reply".into(),
            });
        }
    }
    Ok(())
}
