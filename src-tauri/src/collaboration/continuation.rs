//! An offline view is not an execution lease. Only the text of a previously
//! verified, read-only delivery may cross into a freshly approved plan.
//! The local ledger stores digests only. Never restore files or test proofs.
use super::{evidence, external, ledger, types::*, workspace::Index, Run, Workspace};
use rusqlite::OptionalExtension;
use std::collections::{BTreeMap, HashSet};

pub(super) type Verified = BTreeMap<String, (Stamp, String, Vec<String>)>;
const STALE: &str =
    "原轮只读成果与本机核验记录不匹配，无法继续复用。请返回选择“重新开始”，原记录会保留。";

pub(super) fn readonly(spec: &Spec, task: &Task) -> bool {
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
    let mut ids = HashSet::new();
    loop {
        let before = ids.len();
        for c in &v.cells {
            if !readonly(spec, &c.task)
                || !c.external_reads.is_empty()
                || c.state != "done"
                || c.output.is_empty()
            {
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

pub(super) fn attach(run: &Run, old: View, requested: Option<&[String]>) -> Res<()> {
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
            (
                c.evidence.clone().ok_or(STALE)?,
                c.output.clone(),
                c.gaps.clone(),
            ),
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
    // Check the contract immediately, without reading any file content.
    // A saved continuation may narrow the verified set, never enlarge it.
    let work = run.work.lock().unwrap();
    let inputs = Inputs::Plan(&work.index, requested);
    let review = Review::check(&run.spec, &view, &prior, inputs)?;
    if review.reasons.is_empty() {
        view.reusable_task_ids = prior.keys().cloned().collect();
        view.set(
            "plan",
            format!(
                "继续执行 · 批准后将重新核对 {} 项只读成果。文件、测试和审查会重新执行。",
                prior.len()
            ),
        );
    } else {
        review.revise(&mut view, &mut prior);
    }
    *run.continuation.lock().unwrap() = prior;
    Ok(())
}

fn input_change(task: &Task, old: &Stamp, current: &Stamp) -> String {
    if !old.read_fingerprints.is_empty() && old.read_fingerprints.len() == task.reads.len() {
        let changed: Vec<_> = task
            .reads
            .iter()
            .zip(old.read_fingerprints.iter().zip(&current.read_fingerprints))
            .filter(|(_, (a, b))| a != b)
            .map(|(path, _)| path.as_str())
            .collect();
        if !changed.is_empty() {
            return format!("读取内容已变化 · {}", changed.join("、"));
        }
    }
    // Older versions signed the complete input, not each file individually.
    match task.reads.as_slice() {
        [] => "任务输入与原轮记录不一致".into(),
        [path] => format!("读取内容已变化 · {path}"),
        paths => format!("读取内容已变化 · 旧记录仅能核对整组 {} 个文件", paths.len()),
    }
}

/// Only an approved plan can compare frozen file bytes. An unapproved
/// restore may check names in the existing project index, never probe
/// external paths. A saved plan can only narrow the set of old receipts.
pub(super) enum Inputs<'a> {
    Plan(&'a Index, Option<&'a [String]>),
    Approved(&'a Workspace),
}

/// Check every old ticket before copying any output. The signed upstream
/// list records what each model actually saw, including parallel handoffs.
#[derive(Default)]
pub(super) struct Review {
    reasons: BTreeMap<String, String>,
    tickets: Vec<(usize, Stamp)>,
    scope_changed: bool,
}

impl Review {
    pub(super) fn check(spec: &Spec, v: &View, prior: &Verified, inputs: Inputs<'_>) -> Res<Self> {
        let mut review = Self::default();
        let version = match inputs {
            Inputs::Approved(_) => v.spec_version.clone(),
            Inputs::Plan(..) => {
                let version = evidence::spec_version(spec, v);
                // A per-run recipe is deliberately not restored as a grant.
                // Keep the receipts provisional if that one choice explains
                // the entire mismatch. Approval checks the actual new choice
                // and every input again before any output can be reused.
                if v.case_test.is_none() && spec.test == "static" && !prior.is_empty()
                    && prior.values().all(|(stamp, _, _)| stamp.spec_version != version) {
                    v.cells.iter().filter(|c| c.task.enabled)
                        .flat_map(|c| &c.task.criteria)
                        .filter(|c| c.required)
                        .find_map(|c| super::review::planning::known_test(&c.source))
                        .map(|test| evidence::spec_version(&Spec {
                            test: test.into(), ..spec.clone()
                        }, v))
                        .filter(|id| prior.values().all(|(stamp, _, _)| stamp.spec_version == *id))
                        .unwrap_or(version)
                } else { version }
            },
        };
        let mut seen = HashSet::new();
        for (index, cell) in v.cells.iter().enumerate() {
            let task = &cell.task;
            let id = &task.task_id;
            let Some((old, _, _)) = prior.get(id) else {
                continue;
            };
            if !seen.insert(id) {
                return Err(STALE.into());
            }
            let reason = if !readonly(spec, task) {
                Some("任务已不满足只读复用条件".to_owned())
            } else if evidence::actor(spec.member(task.model)?) != old.actor {
                Some("执行模型或通道已变化".to_owned())
            } else if old.spec_version != version {
                Some("计划、权限或交接版本与原轮不一致".to_owned())
            } else if let Inputs::Plan(index, requested) = inputs {
                if let Some(path) = task.reads.iter().find(|p| {
                    !external::absolute(p) && !index.files.contains_key(&p.to_lowercase())
                }) {
                    Some(format!("当前清单缺少 {path}，请调整读取路径"))
                } else {
                    requested
                        .filter(|ids| !ids.contains(id))
                        .map(|_| "暂存前已列入重跑".to_owned())
                }
            } else {
                None
            };
            if let Some(reason) = reason {
                review.scope_changed = true;
                review.reasons.insert(id.clone(), reason);
            } else if let Inputs::Approved(work) = inputs {
                let stamp = evidence::ticket(spec, v, work, index)?;
                if stamp.input_id != old.input_id {
                    // Opt-in only covers changed file inputs. An otherwise
                    // unexplained mismatch must go back to the user.
                    if task.reads.is_empty() || stamp.read_fingerprints == old.read_fingerprints {
                        review.scope_changed = true;
                        review
                            .reasons
                            .insert(id.clone(), "任务输入与原轮记录不一致".into());
                    } else {
                        review
                            .reasons
                            .insert(id.clone(), input_change(task, old, &stamp));
                    }
                }
                review.tickets.push((index, stamp));
            }
        }
        if seen.len() != prior.len() {
            return Err(STALE.into());
        }
        // A downstream ticket may precede its upstream in the plan. Resolve
        // the complete chain before deciding which tasks can be skipped.
        let by_evidence: BTreeMap<_, _> = prior
            .iter()
            .map(|(id, (stamp, _, _))| (&stamp.evidence_id, id))
            .collect();
        loop {
            let before = review.reasons.len();
            for (id, (old, _, _)) in prior {
                if review.reasons.contains_key(id) {
                    continue;
                }
                for upstream in &old.upstream {
                    let key = *by_evidence.get(upstream).ok_or(STALE)?;
                    if review.reasons.contains_key(key) {
                        let n = v
                            .cells
                            .iter()
                            .position(|c| c.task.task_id == *key)
                            .ok_or(STALE)?
                            + 1;
                        review
                            .reasons
                            .insert(id.clone(), format!("原答复引用的任务 #{n} 需要重跑"));
                        break;
                    }
                }
            }
            if before == review.reasons.len() {
                break;
            }
        }
        Ok(review)
    }

    pub(super) fn needs_approval(&self, allow_changed_inputs: bool) -> bool {
        !self.reasons.is_empty() && (self.scope_changed || !allow_changed_inputs)
    }

    pub(super) fn revise(self, v: &mut View, prior: &mut Verified) {
        prior.retain(|id, _| !self.reasons.contains_key(id));
        v.reusable_task_ids = prior.keys().cloned().collect();
        v.rerun_reasons.extend(self.reasons);
        let count = v.rerun_reasons.len();
        let kept = prior.len();
        v.set("plan", format!("已将 {count} 项无法复用的任务列入重跑，另有 {kept} 项可复核复用。未重复调用模型，未写入文件。"));
    }

    pub(super) fn reuse(self, spec: &Spec, v: &mut View, prior: &Verified) -> Res<usize> {
        let mut renewed = BTreeMap::new();
        let mut rerun = Vec::new();
        for (i, mut stamp) in self.tickets {
            let c = &mut v.cells[i];
            if let Some(reason) = self.reasons.get(&c.task.task_id) {
                rerun.push(format!("#{} · {}", i + 1, reason));
                continue;
            }
            let (old, text, gaps) = &prior[&c.task.task_id];
            stamp.accepted = true;
            stamp.attempt = 1;
            renewed.insert(old.evidence_id.clone(), stamp.evidence_id.clone());
            c.state = "done".into();
            c.attempt = stamp.attempt;
            c.actual = spec.member(c.task.model)?.route.model.clone();
            c.output = text.clone();
            c.gaps.clone_from(gaps);
            c.ended = now();
            c.note = "沿用已重新核对的只读成果，本轮未重复请求".into();
            c.evidence = Some(stamp);
        }
        if renewed.len() + rerun.len() != prior.len() {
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
        if !rerun.is_empty() {
            for reason in rerun {
                v.event(format!("已获准重跑只读任务 {reason}"));
            }
        }
        Ok(renewed.len())
    }
}
