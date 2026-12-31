//! Use the same host-owned set for the review prompt and reply validation.
//! A completed test supplies evidence, never a target for file rework.
use super::super::{context::Prompt, evidence, external, modules, types::*, workspace};
use serde_json::json;

pub fn visible_path(spec: &Spec, task: &Task, path: &str) -> bool {
    if external::absolute(path) {
        external::can_inspect(spec, task)
    } else {
        spec.permitted(task).is_ok_and(|cap| cap >= Access::Read)
            && workspace::access(&spec.rules, path) >= Access::Read
    }
}

struct Input<'a> {
    cell: &'a Cell,
    stamp: &'a Stamp,
    kind: Kind,
}

impl Input<'_> {
    fn target(&self) -> bool {
        !self.cell.task.writes.is_empty()
            || (!self.cell.output.is_empty() && matches!(self.kind, Kind::Build | Kind::Analysis))
    }
}

struct Scope<'a> {
    inputs: Vec<Input<'a>>,
    tests: Vec<&'a Proof>,
    paths: Vec<&'a str>,
}

impl<'a> Scope<'a> {
    fn new(spec: &Spec, v: &'a View, task: &Task) -> Self {
        let tests: Vec<_> = v
            .tests
            .iter()
            .filter(|p| {
                p.current
                    && p.stage < task.stage
                    && p.evidence.run_id == v.id
                    && p.evidence.spec_version == v.spec_version
                    && p.evidence.snapshot_id == v.snapshot_id
                    && !p.evidence.evidence_id.is_empty()
            })
            .collect();
        let inputs = modules::upstream(v, task)
            .filter(|c| c.task.enabled && c.task.stage < task.stage)
            .filter_map(|cell| {
                let stamp = modules::valid(v, cell)?;
                let kind = spec.stage(cell.task.stage).ok()?.kind;
                let actor = evidence::actor(spec.member(cell.task.model).ok()?);
                if stamp.actor != actor || stamp.evidence_id.is_empty() {
                    return None;
                }
                // A preflight or earlier review may still be useful history
                // after a write, but it cannot certify the new candidate.
                if matches!(kind, Kind::Test | Kind::Review | Kind::Summary)
                    && stamp.snapshot_id != v.snapshot_id
                {
                    return None;
                }
                if kind == Kind::Test
                    && !tests.iter().any(|p| {
                        p.stage == cell.task.stage && p.evidence.evidence_id == stamp.proof_id
                    })
                {
                    return None;
                }
                Some(Input { cell, stamp, kind })
            })
            .collect();
        let paths = v
            .changes
            .iter()
            .map(|p| p.path.as_str())
            .filter(|path| visible_path(spec, task, path))
            .collect();
        Self {
            inputs,
            tests,
            paths,
        }
    }

    fn evidence_ids(&self) -> impl Iterator<Item = &str> {
        self.inputs
            .iter()
            .map(|i| i.stamp.evidence_id.as_str())
            .chain(self.tests.iter().map(|p| p.evidence.evidence_id.as_str()))
    }

    fn targets(&self) -> impl Iterator<Item = &Input<'a>> {
        self.inputs.iter().filter(|i| i.target())
    }
}

pub(super) fn validate(
    spec: &Spec,
    v: &View,
    task: &Task,
    report: &mut ReviewReport,
) -> Result<(), &'static str> {
    let scope = Scope::new(spec, v, task);
    if report
        .evidence_refs
        .iter()
        .any(|id| !scope.evidence_ids().any(|e| e == id))
    {
        return Err("审查引用的证据不属于本轮有效记录，请核对 evidenceRefs");
    }
    if report
        .paths
        .iter()
        .any(|path| !scope.paths.contains(&path.as_str()))
    {
        return Err("审查引用的文件不在本轮候选差异中，请核对 paths");
    }

    let valid = |id: &String| scope.targets().any(|i| i.cell.task.task_id == *id);
    if report.task_ids.iter().all(valid) {
        return Ok(());
    }

    // Repair only a known field mix-up. Do not invent evidence, reassign
    // rework, drop unknown IDs, or infer a target from free-form text.
    let known_extra = |id: &String| {
        *id == task.task_id
            || scope
                .inputs
                .iter()
                .any(|i| i.kind == Kind::Test && i.cell.task.task_id == *id)
    };
    if report.legacy
        || !matches!(report.decision.as_str(), "pass" | "findings")
        || report.evidence_refs.is_empty()
        || report
            .task_ids
            .iter()
            .any(|id| !valid(id) && !known_extra(id))
    {
        return Err("审查对象编号无效，请仅在 taskIds 引用本轮可审查的前序交付");
    }

    let mut ids: Vec<_> = report
        .task_ids
        .iter()
        .filter(|id| valid(id))
        .cloned()
        .collect();
    if ids.is_empty() {
        // Only one referenced deliverable can explain the entire selection.
        // An analysis alongside a file writer is not an owner of its paths.
        let mut matching = scope.targets().filter(|i| {
            report.evidence_refs.contains(&i.stamp.evidence_id)
                && report
                    .paths
                    .iter()
                    .all(|path| i.cell.task.writes.contains(path))
        });
        let (Some(only), None) = (matching.next(), matching.next()) else {
            return Err("无法根据本轮证据和路径唯一确定审查对象，已保留原始引用");
        };
        ids.push(only.cell.task.task_id.clone());
    }
    if !report.paths.iter().all(|path| {
        scope
            .targets()
            .any(|i| ids.contains(&i.cell.task.task_id) && i.cell.task.writes.contains(path))
    }) {
        return Err("审查任务与候选文件不匹配，已保留原始引用");
    }
    report.original_task_ids = std::mem::replace(&mut report.task_ids, ids);
    Ok(())
}

// Some structured reviews put a workflow fact in unverified. Match only
// complete, closed clauses. Extra text (even in the same item) stays blocking.
fn pending_notice(text: &str) -> bool {
    let mut clauses = text
        .trim()
        .trim_end_matches(['。', '.'])
        .split(['，', ','])
        .map(str::trim);
    matches!(
        clauses.next(),
        Some(
            "候选尚未应用"
                | "候选尚未写入磁盘"
                | "候选尚未落盘"
                | "候选文件尚未写入"
                | "尚待用户确认写入"
        )
    ) && matches!(
        clauses.next(),
        None | Some("未验证落盘后的文件状态" | "未核验落盘后的文件状态" | "未验证写入后的文件状态")
    ) && clauses.next().is_none()
}

pub(super) fn only_pending_application(
    spec: &Spec,
    v: &View,
    task: &Task,
    report: &ReviewReport,
) -> bool {
    if report.unverified.is_empty()
        || report.decision != "pass"
        || report.legacy
        || !report.independent
        || v.changes.is_empty()
        || v.files_applied
        || v.preview_written
        || v.main_takeover
        || task.integration.is_some()
        || task.high_risk
        || v.cells
            .iter()
            .any(|c| c.task.enabled && (c.task.high_risk || !c.gaps.is_empty()))
        || !report.unverified.iter().all(|s| pending_notice(s))
    {
        return false;
    }
    // Require both current host checks and a referenced author for every
    // changed file. An assertion about future disk state proves neither.
    let scope = Scope::new(spec, v, task);
    !scope.tests.is_empty()
        && scope
            .tests
            .iter()
            .all(|p| p.ok && !p.skipped && report.evidence_refs.contains(&p.evidence.evidence_id))
        && v.changes.iter().all(|change| {
            report.paths.contains(&change.path)
                && scope.targets().any(|i| {
                    let author = &i.cell.task;
                    author.model == change.author
                        && author.writes.contains(&change.path)
                        && report.task_ids.contains(&author.task_id)
                        && report.evidence_refs.contains(&i.stamp.evidence_id)
                        && v.contributions.iter().any(|c| {
                            c.current
                                && c.path == change.path
                                && c.task_id == author.task_id
                                && c.evidence_id == i.stamp.evidence_id
                        })
                })
        })
}

/// Identifiers and decisions stay in the final prompt. Verbose logs and
/// source text may use the existing receipt-checked segmentation path.
pub fn append_context(spec: &Spec, v: &View, task: &Task, request: &mut Prompt) {
    let scope = Scope::new(spec, v, task);
    let reviewer = spec.stage(task.stage).is_ok_and(|s| s.kind == Kind::Review);
    let mut tasks = Vec::new();
    let mut supporting = Vec::new();
    let mut details = Vec::new();
    for i in &scope.inputs {
        let c = i.cell;
        let t = &c.task;
        let mut item = json!({
            "stage":t.stage, "kind":i.kind, "title": workspace::redact_full(&t.title),
            "evidenceId":i.stamp.evidence_id,
        });
        if let Some(seat) = c.approved_member.filter(|_| v.implementation.is_some()) {
            item["approvedMember"] = json!(seat);
            item["executingMember"] = json!(t.model);
            item["access"] = json!(spec.permitted(t).ok());
        }
        if reviewer && !i.target() {
            supporting.push(item);
            continue;
        }
        item["taskId"] = json!(t.task_id);
        item["writes"] = json!(t
            .writes
            .iter()
            .filter(|p| visible_path(spec, task, p))
            .collect::<Vec<_>>());
        let mut criteria = json!({
            "accept": workspace::redact_full(&t.accept), "criteria": t.criteria,
        });
        if !reviewer {
            criteria["goal"] = json!(workspace::redact_full(&t.goal));
            if let Some(review) = &c.review {
                item["review"] = json!(review);
            }
        }
        // A full plan can contain 16 lengthy specifications with multiple
        // counterexamples each. Keep the IDs fixed and let long descriptions
        // participate in the existing integrity-checked packing, without clipping.
        if criteria.to_string().len() > 1024 {
            criteria["taskId"] = json!(t.task_id);
            details.push(criteria);
        } else {
            item.as_object_mut()
                .unwrap()
                .append(criteria.as_object_mut().unwrap());
        }
        tasks.push(item);
    }
    let tests = scope
        .tests
        .iter()
        .map(|p| {
            json!({
                "stage":p.stage, "evidenceId":p.evidence.evidence_id,
                "passed":(!p.skipped).then_some(p.ok), "skipped":p.skipped, "command":p.command,
                "fileCount":p.file_count, "verifiedCases":p.verified_cases,
            })
        })
        .collect::<Vec<_>>();
    let mut data = json!({
        "snapshotId":v.snapshot_id, "tasks":tasks, "tests":tests, "missingCases":super::missing(v),
    });
    if let Some(approved) = &v.implementation {
        // Never put the current task or a supporting check in the review
        // target list. The current dispatch is not a completed result.
        if let Some(seat) = v.cells.iter()
            .find(|c| c.task.task_id == task.task_id)
            .and_then(|c| c.approved_member)
        {
            data["currentTask"] = json!({
                "stage":task.stage, "approvedMember":seat, "executingMember":task.model,
                "access":spec.permitted(task).ok(),
            });
        }
        data["implementationApproval"] = json!({
            "mode":spec.delivery_mode, "version":approved.version, "confirmedAt":approved.confirmed_at,
            "beforeSnapshot":approved.snapshot_id, "writeDuringRun":v.write_during_run,
            "writtenToProject":v.preview_written || v.files_applied,
            "accepted":v.files_applied && !v.accepted_snapshot.is_empty() && v.accepted_snapshot == v.snapshot_id,
        });
    }
    if reviewer {
        data["allowedTaskIds"] = json!(scope
            .targets()
            .map(|i| &i.cell.task.task_id)
            .collect::<Vec<_>>());
        data["allowedEvidenceRefs"] = json!(scope.evidence_ids().collect::<Vec<_>>());
        data["allowedPaths"] = json!(scope.paths);
        data["supportingEvidence"] = json!(supporting);
        request
            .text
            .push_str(&format!("\n本轮已确认标准与证据 {data}\n"));
    } else {
        request.text.push_str(&format!("\n本轮验收记录 {data}\n"));
    }
    if !details.is_empty() {
        request
            .text
            .push_str("按 taskId 对应的任务原文与验收条件\n");
        request.material(
            "任务目标与验收条件",
            &serde_json::to_string(&details).unwrap(),
        );
        request.text.push('\n');
    }
    for p in scope.tests {
        let status = if p.skipped {
            "无候选文件，未执行"
        } else if p.ok {
            "通过"
        } else {
            "未通过"
        };
        request.text.push_str(&format!(
            "\n宿主检查 {} · {} · 证据 {}\n",
            p.command, status, p.evidence.evidence_id
        ));
        request.material("宿主检查输出", &workspace::redact_full(&p.text));
        request.text.push('\n');
    }
}
