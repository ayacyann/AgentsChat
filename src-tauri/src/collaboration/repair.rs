//! Recovery is a host decision. Scheduling-only waits are deliberately absent
//! from the dependency closure. A whole-file write chain replays from base.
use super::{context::segments, evidence, plan, types::*, workspace, Run};
use std::collections::BTreeSet;

impl Failure {
    pub fn new(v: &View, kind: FailureKind, detail: &str) -> Self {
        let (owner, next) = match kind {
            FailureKind::Defect => ("原作者", "核对缺陷，修订关联任务后重新验收"),
            FailureKind::Technical => ("执行成员", "按文件续做并定位必要原文，保留已核对的批次"),
            FailureKind::TestEvidence => ("主控", "核对测试环境与用例，满足运行条件后再申请复验"),
            FailureKind::Clarify => ("用户", "核对实际与期望，选择需要修订的任务或重新规划"),
            FailureKind::Protocol => ("执行成员", "原答复未采纳，需按当前证据重新提交完整结果"),
            FailureKind::Permission => ("用户", "检查权限、文件和目录后重新规划"),
            FailureKind::Handoff if segments::oversized(detail) =>
                ("主控", "单批所需请求超过上限，需拆分任务或减少单批材料后再执行"),
            FailureKind::Handoff if segments::is_budget(detail) =>
                ("用户", "剩余调用额度不足，请点击“继续执行”确认额度与分工，已完成的工作会保留"),
            FailureKind::Handoff if detail.contains(super::context::TOO_SMALL) =>
                ("用户", "保留报告后，在项目设置中提高或清空输入上下文 Token 上限，再重新规划"),
            FailureKind::Handoff if detail.contains(super::context::segments::INCOMPLETE) =>
                ("执行成员", "分段或汇总未通过完整性核对，未采用该答复。请根据缺口补充材料或缩小范围"),
            FailureKind::Handoff => ("用户", "拆分过长的任务或补齐原文后重新规划"),
            FailureKind::Unknown => ("用户", "核对原调用，可能已执行或计费，未自动重发"),
            FailureKind::Cancelled => ("用户", "本轮已停止"),
            FailureKind::IndependentReview => ("用户", "另选无贡献记录且获授权的审查者"),
            FailureKind::Counterexample => ("主控", "安排执行成员核对异常情况测试，再申请运行并独立审查"),
        };
        Self {
            kind,
            stage: v.stage,
            tasks: vec![],
            paths: vec![],
            evidence_id: String::new(),
            snapshot_id: v.snapshot_id.clone(),
            detail: workspace::redact_full(detail),
            owner: owner.into(),
            next: next.into(),
        }
    }
    pub fn host_test(v: &View, p: &Proof) -> Self {
        let mut issue = Self::new(v, p.failure.unwrap_or(FailureKind::TestEvidence), &p.text);
        if !p.ok && p.current && !p.failed_cases.is_empty() && p.failure == Some(FailureKind::Clarify)
            && p.evidence.run_id == v.id && p.evidence.snapshot_id == v.snapshot_id
            && p.evidence.spec_version == v.spec_version && p.stage == v.stage
        {
            // The host already checked the approved case literals against
            // the frozen source. Don't infer a writer from a stack trace.
            let paths: Vec<_> = v.cells.iter()
                .filter(|c| c.task.enabled && c.task.stage < p.stage)
                .flat_map(|c| &c.task.criteria)
                .filter(|c| c.required && p.failed_cases.contains(&c.case_name))
                .map(|c| c.source.clone())
                .collect::<BTreeSet<_>>().into_iter().collect();
            if !paths.is_empty() {
                issue = Self::new(v, FailureKind::Counterexample, &p.text);
                issue.assign_test_authors(v, paths);
                if !issue.tasks.is_empty() {
                    issue.next = "必测用例运行失败。请原作者核对测试和实现，修订后重新授权测试。".into();
                }
            }
        }
        issue.evidence_id = p.evidence.evidence_id.clone();
        issue.stage = p.stage;
        if let Some(path) = &p.failed_path {
            issue.paths.push(path.clone());
            issue.tasks = writers(v, &issue.paths);
            if issue.tasks.is_empty() {
                issue.kind = FailureKind::Clarify;
            }
        }
        issue
    }
    pub fn worker(v: &View, index: usize, kind: FailureKind, detail: &str) -> Self {
        let c = &v.cells[index];
        let mut issue = Self::new(v, kind, detail);
        issue.stage = c.task.stage;
        issue.tasks.push(c.task.task_id.clone());
        issue.paths = c.task.writes.clone();
        issue.evidence_id = c
            .evidence
            .as_ref()
            .map(|e| e.evidence_id.clone())
            .unwrap_or_default();
        issue
    }
    pub fn review(v: &View, index: usize) -> Self {
        let c = &v.cells[index];
        if let Some(r) = &c.review {
            if let Some(kind) = r.blocker {
                // Only the host can identify an invalid citation. Do not turn
                // a genuine escalation or missing test into a format retry.
                if r.retry_reference {
                    return Self::worker(v, index, FailureKind::Protocol,
                        &format!("审查引用未通过核对，请用当前证据重新审查 · {}", r.unverified.join("、")));
                }
                let mut issue = Self::worker(
                    v,
                    index,
                    kind,
                    &format!("{} · {}", c.output, r.unverified.join("、")),
                );
                if kind == FailureKind::Counterexample {
                    issue.target_tests(v);
                } else if kind != FailureKind::IndependentReview {
                    issue.tasks.clear();
                }
                return issue;
            }
            if !r.legacy || !r.task_ids.is_empty() {
                let mut ids = writers(v, &r.paths);
                ids.extend(r.task_ids.clone());
                ids.sort();
                ids.dedup();
                let mut issue = Self::worker(
                    v,
                    index,
                    FailureKind::Defect,
                    &format!("{} · 复现 {}", c.output, r.repro),
                );
                issue.tasks = ids;
                issue.paths = r.paths.clone();
                return issue;
            }
        }
        if c.state == "unverified" {
            return Self::worker(v, index, FailureKind::IndependentReview, &c.note);
        }
        let mut paths: Vec<_> = v
            .changes
            .iter()
            .filter(|a| c.output.contains(&a.path))
            .map(|a| a.path.clone())
            .collect();
        // A legacy rejection can be scoped without guessing an author only
        // when the reviewed delivery has exactly one changed file.
        if paths.is_empty() && v.changes.len() == 1 {
            paths.push(v.changes[0].path.clone());
        }
        let ids = writers(v, &paths);
        let kind = if ids.is_empty() {
            FailureKind::Clarify
        } else {
            FailureKind::Defect
        };
        let mut issue = Self::worker(v, index, kind, &c.output);
        issue.paths = paths;
        issue.tasks = ids;
        issue
    }

    // A missing receipt is not proof of a defect. Offer an explicit repair
    // by the approved test authors without guessing who wrote the feature.
    pub(super) fn target_tests(&mut self, v: &View) {
        let missing = super::review::missing(v);
        let paths = v.cells.iter().filter(|c| c.task.enabled)
            .flat_map(|c| &c.task.criteria)
            .filter(|case| missing.contains(&case.case_name))
            .map(|case| case.source.clone())
            .collect::<BTreeSet<_>>().into_iter().collect();
        self.assign_test_authors(v, paths);
    }

    fn assign_test_authors(&mut self, v: &View, paths: Vec<String>) {
        self.paths = paths;
        self.tasks = writers(v, &self.paths);
        if self.tasks.is_empty() {
            self.next = "当前测试文件没有获准的写入成员。可补验原用例或让主控重新规划测试。".into();
        }
    }
}

pub fn writers(v: &View, paths: &[String]) -> Vec<String> {
    v.cells
        .iter()
        .filter(|c| {
            c.task.enabled && c.attempt > 0 && c.task.writes.iter().any(|p| paths.contains(p))
        })
        .map(|c| c.task.task_id.clone())
        .collect()
}

fn closure(spec: &Spec, v: &View, mut affected: BTreeSet<usize>) -> BTreeSet<usize> {
    loop {
        let before = affected.len();
        // A failed dispatch does not own any candidate yet. Replaying its
        // predecessors merely because it also intended to write their file
        // discards the very input needed to recover the failure.
        let paths: BTreeSet<_> = affected.iter()
            .filter(|i| v.cells[**i].evidence.is_some() || v.cells[**i].state=="done")
            .flat_map(|i| &v.cells[*i].task.writes)
            .collect();
        let evidence: BTreeSet<_> = affected
            .iter()
            .filter_map(|i| v.cells[*i].evidence.as_ref().map(|e| &e.evidence_id))
            .collect();
        let start = affected
            .iter()
            .map(|i| v.cells[*i].task.stage)
            .min()
            .unwrap_or(usize::MAX);
        for (i, c) in v.cells.iter().enumerate() {
            let t = &c.task;
            if !t.enabled || affected.contains(&i) {
                continue;
            }
            let writer = t.writes.iter().any(|p| paths.contains(p));
            let consumer = t.stage >= start
                && (t.reads.iter().any(|p| paths.contains(p))
                    || t.dependencies().any(|n| affected.contains(&(n - 1)))
                    || c.evidence
                        .as_ref()
                        .is_some_and(|e| e.upstream.iter().any(|id| evidence.contains(id)))
                    || spec.stage(t.stage).is_ok_and(|s| {
                        matches!(s.kind, Kind::Test | Kind::Review | Kind::Summary)
                    })
                    || (c.attempt > 0 && c.evidence.is_none()));
            if writer || consumer {
                affected.insert(i);
            }
        }
        if before == affected.len() {
            return affected;
        }
    }
}

fn repairable(v: &View) -> bool {
    !v.failures.is_empty()
        && v.failures
            .iter()
            .all(|e| matches!(e.kind, FailureKind::Defect | FailureKind::Technical | FailureKind::Clarify)
                || (e.kind == FailureKind::Counterexample && !e.tasks.is_empty()))
}

/// Only retry a task with a definite, rejected response. An uncertain
/// transport, missing permission or impossible token budget is not a retry.
pub fn can_rework(issue: &Failure) -> bool {
    !issue.tasks.is_empty() && match issue.kind {
        FailureKind::Defect | FailureKind::Protocol | FailureKind::Technical => true,
        FailureKind::Handoff => super::context::segments::can_reextract(&issue.detail),
        _ => false,
    }
}

fn recoverable(spec: &Spec, v: &View) -> bool {
    spec.repair
        && !v.failures.is_empty()
        && v.failures.iter().all(can_rework)
        && v.calls < v.call_limit()
}

pub fn automatic(spec: &Spec, v: &View) -> bool {
    !v.main_takeover && recoverable(spec, v) && v.rollback_count < spec.max_rollback
}

pub fn takeover_due(spec: &Spec, v: &View) -> bool {
    !v.main_takeover && recoverable(spec, v) && v.rollback_count >= spec.max_rollback
}

// A takeover can keep the same member. If that member already retried the
// same failed packet on this version, another automatic correction merely
// repeats the takeover. A new assignee or a different split still gets a try.
fn repeated_handoff(v: &View, issue: &Failure) -> bool {
    let [id] = issue.tasks.as_slice() else { return false };
    if issue.kind != FailureKind::Handoff || !can_rework(issue) || issue.snapshot_id.is_empty() {
        return false;
    }
    let Some(c) = v.cells.iter().find(|c| c.task.task_id == *id) else { return false };
    c.attempt >= 2
        && v.resolved.iter().rev().find(|f| f.tasks.contains(id)).is_some_and(|prior| {
            prior.kind == issue.kind && prior.detail == issue.detail
                && prior.snapshot_id == issue.snapshot_id
        })
        && v.failed_on_current_member(c, c.attempt - 1)
        && v.failed_on_current_member(c, c.attempt)
}

/// One bounded completion pass for a newly identified, correctable issue.
/// A manual takeover keeps the user's selected writers and pinned roles.
pub fn lead_correction(spec: &Spec, v: &View, issues: &[Failure]) -> bool {
    v.main_takeover && spec.repair && v.calls < v.call_limit()
        && !issues.is_empty() && issues.iter().all(|issue| can_rework(issue) && !repeated_handoff(v, issue)
            && issue.tasks.iter().all(|id| !v.lead_corrections.contains(id)
                && v.cells.iter().any(|c| c.task.task_id == *id && c.attempt > 0
                    && c.task.commands.is_empty())))
}

pub fn budget_block(issue: &Failure) -> bool {
    matches!(issue.kind, FailureKind::Handoff | FailureKind::Unknown)
        && segments::is_budget(&issue.detail)
}

fn failed_check(v: &View, stage: usize) -> bool {
    v.tests.iter().any(|p| p.current && !p.ok && !p.skipped && p.stage == stage
        && p.evidence.run_id == v.id && p.evidence.snapshot_id == v.snapshot_id
        && p.evidence.spec_version == v.spec_version)
}

fn retry_cell(spec: &Spec, v: &View, c: &Cell) -> bool {
    c.task.enabled && (matches!(c.state.as_str(), "failed" | "rejected" | "unverified" | "checkpoint")
        || (spec.stage(c.task.stage).is_ok_and(|s| s.kind == Kind::Test) && failed_check(v, c.task.stage))
        || (c.state == "done" && ((!c.gaps.is_empty() && !v.changes.is_empty())
            || v.failures.iter().any(|f| f.kind == FailureKind::Defect
                && f.tasks.contains(&c.task.task_id)))))
}

fn resume_seeds(spec: &Spec, v: &View) -> BTreeSet<usize> {
    v.cells.iter().enumerate().filter_map(|(i, c)| retry_cell(spec, v, c).then_some(i)).collect()
}

fn resume_scope(spec: &Spec, v: &View, seeds: BTreeSet<usize>) -> BTreeSet<usize> {
    let mut affected = closure(spec, v, seeds);
    affected.extend(v.cells.iter().enumerate().filter_map(|(i,c)|
        (c.task.enabled && matches!(c.state.as_str(), "pending" | "queued")).then_some(i)));
    affected
}

fn resume_takeover(spec: &Spec, v: &View) -> bool {
    !v.main_takeover && spec.repair && v.rollback_count >= spec.max_rollback
        && v.failures.iter().all(|f| can_rework(f) || budget_block(f))
}

// A user-requested completion is separate from automatic rework. In
// particular, "main_takeover" may already be true after a previous attempt.
pub(super) struct LeadPlan {
    seeds: BTreeSet<usize>,
    pub tasks: Vec<usize>,
    pub independent: Vec<usize>,
    pub extra_budget: bool,
}

pub(super) fn lead_plan(spec: &Spec, v: &View) -> Option<LeadPlan> {
    if v.status != "needsAction" || v.failures.is_empty() || v.failures.iter().any(|f|
        matches!(f.kind, FailureKind::Permission | FailureKind::Cancelled)
            || (f.kind == FailureKind::Unknown && !budget_block(f))
            || (f.kind == FailureKind::Handoff && (segments::oversized(&f.detail)
                || f.detail.contains(super::context::TOO_SMALL)))) {
        return None;
    }
    let spec = &*v.execution_spec(spec);
    let mut seeds = resume_seeds(spec, v);
    let targets: BTreeSet<_> = v.failures.iter().flat_map(|f| &f.tasks).collect();
    let failed_test = v.tests.iter().any(|p| failed_check(v, p.stage));
    // If the host could not even start the test process there is no Proof
    // to retry. Keep its pending interpretation and explicit authorization.
    for f in v.failures.iter().filter(|f| f.kind == FailureKind::TestEvidence) {
        seeds.extend(v.cells.iter().enumerate().filter_map(|(i, c)|
            (c.task.enabled && c.task.stage == f.stage &&
             spec.stage(f.stage).is_ok_and(|s| s.kind == Kind::Test)).then_some(i)));
    }
    let missing_case = v.failures.iter().any(|f| f.kind == FailureKind::Counterexample);
    // A failed test may carry no file-level attribution. With explicit user
    // approval, let the lead inspect the implementation instead of merely
    // repeating that test. Never infer a target from untrusted log text.
    let writers: Vec<_> = v.cells.iter().enumerate().filter(|(_, c)|
        c.task.enabled && c.attempt > 0 && !c.task.writes.is_empty()).collect();
    let localized = writers.iter().any(|(_, c)| targets.contains(&c.task.task_id));
    for (i, c) in writers {
        if targets.contains(&c.task.task_id) || (!localized && (failed_test || missing_case)) {
            seeds.insert(i);
        }
    }
    if seeds.is_empty() { return None; }
    let mut tasks = Vec::new();
    let mut independent = Vec::new();
    let affected = resume_scope(spec, v, seeds.clone());
    for i in &affected {
        let task = &v.cells[*i].task;
        if !task.commands.is_empty() || task.writes.iter().any(|p| super::external::absolute(p)) {
            return None;
        }
        if keep_reviewer(spec, v, task).ok()? {
            independent.push(i + 1);
        } else if transfer_problem(spec, task).ok()?.is_some() {
            return None;
        } else {
            tasks.push(i + 1);
        }
    }
    if tasks.is_empty() { return None; }
    let left = v.call_limit().saturating_sub(v.calls);
    let extra_budget = left < segments::CALL_LIMIT && (left < affected.len() || v.failures.iter().any(budget_block));
    Some(LeadPlan { seeds, tasks, independent, extra_budget })
}

fn keep_reviewer(spec: &Spec, v: &View, task: &Task) -> Res<bool> {
    let stage = spec.stage(task.stage)?;
    Ok(stage.kind == Kind::Review
        && (v.cells.iter().any(|c| c.task.enabled && !c.task.writes.is_empty())
            || super::review::requirements(v, task))
        && (stage.pinned != 0 || super::review::identity(spec, v, task)?.0))
}

// Do not offer the same operation for a batch the host has already established
// cannot fit even a fresh allowance. A complete retry is a new user decision.
fn continuation(spec: &Spec, v: &View) -> Option<&'static str> {
    if v.failures.is_empty() || v.failures.iter().any(|f| match f.kind {
        FailureKind::Handoff => segments::oversized(&f.detail) || f.detail.contains(super::context::TOO_SMALL),
        FailureKind::Permission | FailureKind::IndependentReview | FailureKind::Cancelled => true,
        _ => false,
    }) {
        return None;
    }
    let retry = resume_seeds(spec, v);
    if retry.is_empty() {
        return None;
    }
    // A failed test alone keeps its explicit retest/repair actions. It may
    // also need to be rechecked before a rejected review can be resumed.
    let minimum = resume_scope(spec, v, retry.clone()).len();
    let remaining = v.call_limit().saturating_sub(v.calls);
    if remaining < segments::CALL_LIMIT && (v.failures.iter().any(budget_block) || remaining < minimum) {
        return Some("continueBudget");
    }
    retry.iter().any(|i| !matches!(v.cells[*i].state.as_str(), "done" | "pending" | "queued")
        || !v.cells[*i].gaps.is_empty())
        .then_some("continue")
}

fn transfer_problem(spec: &Spec, task: &Task) -> Res<Option<&'static str>> {
    let stage = spec.stage(task.stage)?;
    if stage.pinned != 0 && stage.pinned != spec.main {
        return Ok(Some("阶段固定了其他模型，主控未获改派授权"));
    }
    let level = spec.permitted(&Task { model: spec.main, ..task.clone() })?;
    if (super::external::requested(task) && level != Access::Full)
        || (!task.writes.is_empty() && level < Access::Write)
        || (stage.kind == Kind::Test && spec.test != "static" && level < Access::Full)
    {
        return Ok(Some("主控未获此任务所需权限"));
    }
    Ok(None)
}

/// An event review may move a project-local edit between approved writers.
/// Commands, external paths, pinned roles and independent reviewers stay fixed.
pub(super) fn can_reassign(spec: &Spec, v: &View, t: &Task, model: usize) -> bool {
    if t.writes.is_empty()
        || t.model == model
        || model == spec.main
        || v.main_takeover
        || super::external::requested(t)
        || !spec
            .stage(t.stage)
            .is_ok_and(|s| s.kind == Kind::Build && s.pinned == 0)
        || v.cells.iter().any(|c| {
            c.task.enabled
                && c.task.model == model
                && spec
                    .stage(c.task.stage)
                    .is_ok_and(|s| s.kind == Kind::Review)
        })
    {
        return false;
    }
    let changed = Task { model, ..t.clone() };
    matches!((spec.permitted(t),spec.permitted(&changed)),(Ok(old),Ok(new)) if new>=Access::Write && new<=old)
}

/// Only the staged changes tell us which members actually contributed,
/// including a file retained from a prior slice. Prefer the original reviewer.
pub(super) fn assign_reviewers(run: &Run, v: &mut View, stage: usize) -> Res<()> {
    let spec = &*v.execution_spec(&run.spec);
    let phase = spec.stage(stage)?;
    if !v.main_takeover
        || phase.kind != Kind::Review
        || phase.pinned != 0
        || v.changes.is_empty()
        || v.changes.iter().any(|a| super::external::absolute(&a.path))
    {
        return Ok(());
    }
    let mut tasks = v.cells.iter().map(|c| c.task.clone()).collect::<Vec<_>>();
    let mut swaps = vec![];
    for (i, t) in tasks.iter_mut().enumerate() {
        if !t.enabled
            || t.stage != stage
            || super::external::requested(t)
            || !matches!(v.cells[i].state.as_str(), "queued" | "pending")
            || super::review::identity(spec, v, t)?.0
        {
            continue;
        }
        let before = spec.permitted(t)?;
        for model in 1..=spec.members.len() {
            let candidate = Task { model, ..t.clone() };
            let cap = spec.permitted(&candidate)?;
            // A takeover can invalidate a writer's contribution without
            // changing the contents of their file. Never automatically
            // nominate that author to certify a replacement on the same path.
            // An explicit manual choice still checks the current evidence.
            let actor = evidence::actor(spec.member(model)?);
            let prior_author = v.contributions.iter().any(|c| {
                !c.current && (c.member == model || c.actor == actor)
                    && v.changes.iter().any(|a| a.path == c.path)
            });
            if cap >= Access::Read
                && cap <= before
                && !prior_author
                && super::review::identity(spec, v, &candidate)?.0
            {
                swaps.push((i, model));
                *t = candidate;
                break;
            }
        }
    }
    if swaps.is_empty() {
        return Ok(());
    }
    plan::validate(spec, &run.work.lock().unwrap(), &mut tasks)?;
    super::review::validate(spec, &mut tasks)?;
    for (i, model) in swaps {
        v.cells[i].task.model = model;
        v.event(format!(
            "主控接管后隔离作者 · 审查 #{} 改派给未参与实现的第 {model} 位成员",
            i + 1
        ));
    }
    Ok(())
}

/// Static inspection describes the surviving candidate only. It runs no
/// project command, and its explanation cannot validate the missing input.
pub fn requires_complete_inputs(spec: &Spec, task: &Task, parent: &Task) -> bool {
    !task.writes.is_empty()
        || (spec.test != "static" && spec.stage(task.stage).is_ok_and(|s| s.kind == Kind::Test))
        || task.reads.iter().any(|p| parent.writes.contains(p))
}

/// Walk the approved DAG. Do not write, run an external test, or read
/// the old version of a file that a missing predecessor was meant to supply.
pub fn protect_dependencies(spec: &Spec, v: &mut View) {
    let spec = &*v.execution_spec(spec);
    for i in 0..v.cells.len() {
        let c = &v.cells[i];
        if !c.task.enabled || !matches!(c.state.as_str(), "pending" | "queued") {
            continue;
        }
        let blocked = c.task.dependencies().copied().find(|&n| {
            let parent = &v.cells[n - 1];
            matches!(parent.state.as_str(), "failed" | "unverified" | "rejected")
                && requires_complete_inputs(spec, &c.task, &parent.task)
        });
        if let Some(n) = blocked {
            let reason = format!("前置任务 #{n} 未通过核验，未执行依赖它的文件或测试操作");
            let c = &mut v.cells[i];
            c.state = "unverified".into();
            c.note = reason.clone();
            c.ended = now();
            v.failures.push(Failure::worker(v, i, FailureKind::Clarify, &reason));
        }
    }
}

fn actions(spec: &Spec, v: &View) -> Vec<String> {
    let mut result = vec![];
    // A deliberate retry is distinct from automatic repair. In particular,
    // a transport error may already have incurred a charge.
    if let Some(action) = continuation(spec, v) {
        result.push(action.into());
    }
    if !v.failures.is_empty()
        && v.failures
            .iter()
            .all(|f| f.kind == FailureKind::IndependentReview)
    {
        for model in 1..=spec.members.len() {
            if v.failures.iter().flat_map(|f| &f.tasks).all(|id| {
                v.cells
                    .iter()
                    .find(|c| c.task.task_id == *id)
                    .is_some_and(|c| {
                        let t = Task {
                            model,
                            ..c.task.clone()
                        };
                        spec.stage(t.stage)
                            .is_ok_and(|s| s.kind == Kind::Review && s.pinned == 0)
                            && spec.permitted(&t).is_ok_and(|level| level >= Access::Read)
                            && super::review::identity(spec, v, &t).is_ok_and(|r| r.0)
                    })
            }) {
                result.push(format!("reviewer-{model}"));
            }
        }
    }
    if v.failures.iter().all(|e| {
        matches!(
            e.kind,
            FailureKind::TestEvidence
                | FailureKind::Counterexample
                | FailureKind::Clarify
                | FailureKind::Defect
        )
    }) && v.cells.iter().any(|c| {
        c.task.enabled
            && c.task.stage <= v.stage
            && spec.stage(c.task.stage).is_ok_and(|s| s.kind == Kind::Test)
    }) {
        result.push("retest".into());
    }
    if repairable(v)
        && v.cells
            .iter()
            .any(|c| c.task.enabled && c.attempt > 0 && !c.task.writes.is_empty())
    {
        result.push("repair".into());
        if !v.main_takeover
            && v.cells.iter().any(|c| {
                c.task.enabled
                    && c.task.stage
                        > v.stage.min(
                            v.cells
                                .iter()
                                .filter(|c| !c.task.writes.is_empty())
                                .map(|c| c.task.stage)
                                .max()
                                .unwrap_or(0),
                        )
                    && c.task.model != spec.main
                    && spec
                        .stage(c.task.stage)
                        .is_ok_and(|s| s.kind == Kind::Review)
            })
        {
            result.push("takeover".into());
        }
    }
    result
}

pub fn hold(spec: &Spec, v: &mut View, mut issues: Vec<Failure>) {
    if v.main_takeover {
        for issue in &mut issues {
            if repeated_handoff(v, issue) {
                issue.next = "同一成员连续两次在相同位置核对失败，已停止自动补交。可选择交付，或调整后继续。".into();
            }
        }
    }
    v.failures = issues;
    v.failures.sort_by_key(|f| !budget_block(f));
    v.resolution_actions = actions(spec, v);
    v.resume_models.clear();
    if v.resolution_actions.iter().any(|a| matches!(a.as_str(), "continue" | "continueBudget")) {
        let takeover = resume_takeover(spec, v);
        for i in resume_scope(spec, v, resume_seeds(spec, v)) {
            let task = &v.cells[i].task;
            let model = if takeover && matches!(keep_reviewer(spec, v, task), Ok(false))
                && matches!(transfer_problem(spec, task), Ok(None)) {
                spec.main
            } else {
                task.model
            };
            v.resume_models.insert(task.task_id.clone(), model);
        }
    }
    v.blockers = v.failures.iter().map(|e| e.next.clone()).collect();
    v.summary = super::delivery::report(v, "");
    let mut why = v
        .failures
        .first()
        .map(|e| e.next.clone())
        .unwrap_or_default();
    if repairable(v) {
        if !spec.repair {
            why.push_str(" · 已关闭自动修订");
        } else if v.rollback_count >= spec.max_rollback {
            why.push_str(" · 自动修订额度已用尽");
        }
    }
    v.set("needsAction", format!("阶段报告已生成 · {why}"));
}

/// Validate every proposed change before withdrawing a preview or discarding
/// overlay bytes. The caller serializes this with cancellation and approval.
pub fn prepare(run: &Run, v: &mut View, action: &str, selected: &[String]) -> Res<()> {
    prepare_assigned(run, v, action, selected, &Default::default())
}

pub fn prepare_assigned(
    run: &Run, v: &mut View, action: &str, selected: &[String],
    assignments: &std::collections::HashMap<String, usize>,
) -> Res<()> {
    run.checkpoint()?;
    let spec = &*v.execution_spec(&run.spec);
    let auto = action == "auto";
    let lead = matches!(action, "lead" | "leadBudget");
    let manual = if lead {
        let proposal = lead_plan(spec, v).ok_or("当前任务无法安全转交主控，请核对权限或调用状态")?;
        if !selected.is_empty() || proposal.extra_budget != (action == "leadBudget") {
            return Err("主控接管的范围或调用额度已变化，请重新确认".into());
        }
        Some(proposal)
    } else { None };
    let continuing = matches!(action, "continue" | "continueBudget");
    if !continuing && !assignments.is_empty() {
        return Err("只有手动继续执行时可以改派未完成任务".into());
    }
    let finishing = auto && lead_correction(spec, v, &v.failures);
    let take_remaining = lead || (auto && takeover_due(spec, v)) || (continuing && resume_takeover(spec, v));
    if v.status != "needsAction"
        || !(if auto {
            automatic(spec, v) || take_remaining || finishing
        } else {
            lead || v.resolution_actions.iter().any(|s| s == action)
                && (!continuing || continuation(spec, v) == Some(action))
        })
    {
        return Err("该问题不能通过本操作继续，请检查处理条件".into());
    }
    let mut seeds = BTreeSet::new();
    let reviewer = action
        .strip_prefix("reviewer-")
        .and_then(|s| s.parse::<usize>().ok());
    if let Some(plan) = manual {
        seeds = plan.seeds;
    } else if continuing {
        seeds = resume_seeds(spec, v);
    } else if reviewer.is_some() {
        for id in v.failures.iter().flat_map(|f| &f.tasks) {
            seeds.insert(
                v.cells
                    .iter()
                    .position(|c| c.task.task_id == *id)
                    .ok_or("原审查任务已变化")?,
            );
        }
    } else if action == "retest" {
        let stage = v
            .cells
            .iter()
            .filter(|c| {
                c.task.enabled
                    && c.task.stage <= v.stage
                    && spec.stage(c.task.stage).is_ok_and(|s| s.kind == Kind::Test)
            })
            .map(|c| c.task.stage)
            .max()
            .ok_or("原计划没有可复验的测试阶段")?;
        seeds.extend(
            v.cells
                .iter()
                .enumerate()
                .filter(|(_, c)| c.task.enabled && c.task.stage == stage)
                .map(|(i, _)| i),
        );
    } else {
        let mut ids: BTreeSet<_> = v.failures.iter().flat_map(|e| &e.tasks).collect();
        if !auto {
            ids.extend(selected);
        }
        for id in ids {
            let pos = v
                .cells
                .iter()
                .position(|c| {
                    &c.task.task_id == id
                        && c.task.enabled
                        && c.attempt > 0
                        && (auto || !c.task.writes.is_empty())
                })
                .ok_or("修订目标不属于本轮可返工的任务")?;
            seeds.insert(pos);
        }
    }
    if seeds.is_empty() {
        return Err("请先明确需要修订的交付任务".into());
    }
    let mut affected = closure(spec, v, seeds.clone());
    if take_remaining {
        affected.extend(v.cells.iter().enumerate().filter_map(|(i,c)|
            (c.task.enabled && c.state != "done").then_some(i)));
    }
    let first = affected
        .iter()
        .map(|i| v.cells[*i].task.stage)
        .min()
        .unwrap();
    let mut tasks: Vec<_> = v.cells.iter().map(|c| c.task.clone()).collect();
    let mut restricted = Vec::new();
    if auto && !take_remaining && !finishing {
        for &i in &seeds {
            if let Some(model)=v.cells[i].suggested_member.filter(|m|can_reassign(spec,v,&tasks[i],*m)){
                tasks[i].model=model;
            }
        }
    }
    for (id, &model) in assignments {
        let Some(i) = v.cells.iter().position(|c| c.task.task_id == *id && c.task.enabled
            && matches!(c.state.as_str(), "failed" | "unverified" | "rejected" | "checkpoint" | "pending" | "queued")) else {
                return Err("只允许改派本轮尚未完成的任务".into());
            };
        spec.member(model)?;
        tasks[i].model = model;
        affected.insert(i);
    }
    if take_remaining {
        for &i in &affected {
            if assignments.contains_key(&tasks[i].task_id) {
                continue;
            }
            // Preserve a genuinely independent reviewer. If the previous
            // reviewer was a writer, the lead takes the self-check and we
            // look for a fresh reviewer once the replacement is staged.
            if keep_reviewer(spec, v, &tasks[i])? {
                continue;
            }
            if let Some(reason) = transfer_problem(spec, &tasks[i])? {
                // Manual continuation explicitly confirms the shown original
                // assignee for tasks the lead cannot take on.
                if auto { restricted.push((i, reason)); }
            } else {
                tasks[i].model = spec.main;
            }
        }
    }
    if let Some(model) = reviewer {
        for i in &seeds {
            tasks[*i].model = model;
            if !super::review::identity(spec, v, &tasks[*i])?.0 {
                return Err("审查者参与过实现".into());
            }
        }
    }
    if action == "takeover" {
        for i in &seeds {
            tasks[*i].model = spec.main;
        }
        let writers = tasks
            .iter()
            .filter(|t| t.enabled && !t.writes.is_empty())
            .collect::<Vec<_>>();
        if !tasks.iter().any(|t| {
            t.enabled
                && t.stage > first
                && spec.stage(t.stage).is_ok_and(|s| s.kind == Kind::Review)
                && writers.iter().all(|w| w.model != t.model)
        }) {
            return Err("主控代写后缺少独立审查者，请重新规划".into());
        }
    }
    let mut w = run.work.lock().unwrap();
    plan::validate(spec, &w, &mut tasks)?;
    super::review::validate(spec, &mut tasks)?;
    if v.snapshot_id != evidence::snapshot(v, &w)
        || v.spec_version != evidence::spec_version(spec, v)
    {
        return Err("验收版本已变化，不能使用旧修订指令".into());
    }
    w.check_resume()?;
    let replay_writes = affected.iter().any(|i| !tasks[*i].writes.is_empty());
    if replay_writes {
        super::settlement::preserve(spec, v, &mut w);
    }
    if v.preview_written && replay_writes {
        w.rollback_preview()?;
        v.preview_written = false;
        w.check_resume()?;
    }
    if action == "continueBudget" || action == "leadBudget" {
        v.call_limit = v.calls.saturating_add(segments::CALL_LIMIT);
        v.event(format!("用户确认继续执行 · 累计已用 {} 次，本轮还可调用最多 {} 次", v.calls, segments::CALL_LIMIT));
    }
    if finishing {
        v.lead_corrections.extend(v.failures.iter().flat_map(|f| f.tasks.iter().cloned()));
    }
    let problems = v.failures.iter()
        .map(|issue| format!("第 {} 阶段 · {}", issue.stage, issue.detail))
        .collect::<Vec<_>>().join("\n");
    v.repair_feedback = if action == "retest" || reviewer.is_some() {
        String::new()
    } else if finishing {
        format!("主控正在补齐未完成的交付。根据已核对的材料解决以下问题，重新提交完整结果。审查者独立作出判断，不得把未采纳的输出当作证据。\n{problems}")
    } else if lead {
        format!("用户授权主控继续完成未通过的任务。核对失败证据和原要求，修复实现及必要的测试，保留有效成果，不得弱化或跳过验收。独立审查者仍需独立判断。\n{problems}")
    } else if take_remaining {
        format!("返工次数已用尽。你作为主控接管失败项与其余任务，依照各项原授权重新交付。只使用已核对的材料，明确未核验项，不采纳失败的回复。\n{problems}")
    } else if continuing {
        format!("用户确认从中断处继续。使用当前模型自己的会话记录和本次已核对材料，不得假定上次未确认的请求已成功。\n{problems}")
    } else {
        format!(
            "这是第 {} 次修订。按当前完整输入和原授权重新交付。不要沿用未通过核对的结果。只读任务只交付文字。\n{}",
            v.rollback_count + 1,
            problems
        )
    };
    let mut names = Vec::new();
    for &i in &affected {
        let c = &mut v.cells[i];
        if !seeds.contains(&i) || c.state == "done" || c.state == "rejected" {
            w.slices.remove(&c.task.task_id);
        }
        c.external_reads.clear();
        if !(auto || continuing) || c.task.model != tasks[i].model || v.failures.len() != 1 || !seeds.contains(&i) {
            c.extraction = None;
        }
        names.push(format!("#{}", i + 1));
        if c.evidence.is_some() || c.state=="done" {
            for path in &c.task.writes {
                w.changes.remove(path);
            }
        }
        c.suggested_member = None;
        c.task = tasks[i].clone();
        c.repairing = c.attempt > 0 && (!c.task.writes.is_empty() || seeds.contains(&i));
        c.state = "pending".into();
        c.note.clear();
        c.output.clear();
        c.gaps.clear();
        c.actual.clear();
        c.started = 0;
        c.ended = 0;
        c.evidence = None;
        c.review = None;
        c.checkpoint_feedback.clear();
        for a in &mut v.contributions {
            if a.task_id == c.task.task_id {
                a.current = false;
            }
        }
    }
    v.resolved.append(&mut v.failures);
    v.resolution_actions.clear();
    v.resume_models.clear();
    v.main_takeover |= action == "takeover" || take_remaining;
    v.auto_batch = auto && !take_remaining && !finishing;
    v.stage = first;
    v.summary.clear();
    v.blockers.clear();
    v.after_test.clear();
    for p in &mut v.tests {
        if p.stage >= first {
            p.current = false;
        }
    }
    evidence::refresh(v, &w);
    for (i, reason) in restricted {
        v.cells[i].state = "unverified".into();
        v.cells[i].note = reason.into();
        v.cells[i].ended = now();
        v.failures.push(Failure::worker(v,i,FailureKind::Permission,reason));
    }
    let event = if finishing {
        "主控组织补交未通过核对的结果，重新核验关联任务".into()
    } else if lead {
        "用户已授权主控继续完成，保留独立审查和测试确认".into()
    } else if take_remaining {
        format!("已用尽 {} 次返工额度，主控接管后续可执行任务", v.rollback_count)
    } else if continuing {
        "已按用户确认的分工继续，保留各模型独立记忆".into()
    } else if auto {
        format!("准备第 {}/{} 次返工", v.rollback_count + 1, spec.max_rollback)
    } else {
        "重新核验".into()
    };
    v.set(
        "working",
        format!(
            "{event} · 从第 {first} 阶段重验 · 关联任务 {}，其余有效交付保留",
            names.join("、")
        ),
    );
    Ok(())
}

pub fn count_dispatch(v: &mut View, i: usize) {
    if v.cells[i].repairing {
        if v.auto_batch {
            v.rollback_count += 1;
            v.round = v.rollback_count;
            v.auto_batch = false;
        }
        v.cells[i].repairs += 1;
        v.cells[i].repairing = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::collaboration::tests::{spec, task};

    fn graph(dir: &std::path::Path) -> (Spec, View) {
        let s = spec(dir);
        let cells = vec![
            task(1, 1, &["a.txt"]),
            task(1, 2, &["b.txt"]),
            task(2, 2, &[]),
            task(3, 2, &[]),
            task(4, 1, &[]),
        ]
        .into_iter()
        .map(Cell::from)
        .enumerate()
        .map(|(i, mut c)| {
            c.attempt = 1;
            c.state = "done".into();
            c.evidence = Some(Stamp {
                evidence_id: format!("d{i}"),
                ..Default::default()
            });
            c
        })
        .collect();
        (
            s,
            View {
                stage: 3,
                cells,
                ..Default::default()
            },
        )
    }

    #[test]
    fn incomplete_input_allows_only_static_inspection_without_missing_files() {
        let d = tempfile::tempdir().unwrap();
        let (mut s, mut v) = graph(d.path());
        v.cells[0].state = "failed".into();
        v.cells[2].state = "pending".into();
        v.cells[2].task.after = vec![1];
        let mut external = v.clone();
        protect_dependencies(&s, &mut external);
        assert_eq!(external.cells[2].state, "unverified");
        s.test = "static".into();
        protect_dependencies(&s, &mut v);
        assert_eq!(v.cells[2].state, "pending");
        v.cells[2].task.reads.push("a.txt".into());
        protect_dependencies(&s, &mut v);
        assert_eq!(v.cells[2].state, "unverified");
    }

    #[test]
    fn scheduling_and_data_dependencies_have_different_closures() {
        let d = tempfile::tempdir().unwrap();
        let (s, mut v) = graph(d.path());
        assert_eq!(
            closure(&s, &v, BTreeSet::from([0])),
            BTreeSet::from([0, 2, 3, 4])
        );
        v.cells[1]
            .evidence
            .as_mut()
            .unwrap()
            .upstream
            .push("d0".into());
        assert_eq!(closure(&s, &v, BTreeSet::from([0])).len(), 5);
        v.cells[1].evidence.as_mut().unwrap().upstream.clear();
        v.cells[1].task.after = vec![1];
        assert_eq!(closure(&s, &v, BTreeSet::from([0])).len(), 5);
        v.cells[1].task.after.clear();
        v.cells[1].task.writes = vec!["a.txt".into()];
        assert_eq!(closure(&s, &v, BTreeSet::from([1])).len(), 5);
    }

    #[test]
    fn budget_is_per_started_batch_and_dangerous_failures_take_priority() {
        let d = tempfile::tempdir().unwrap();
        let (mut s, mut v) = graph(d.path());
        let issue = Failure::worker(&v, 1, FailureKind::Defect, "已定位");
        hold(&s, &mut v, vec![issue.clone()]);
        assert!(automatic(&s, &v));
        s.repair = false;
        assert!(!automatic(&s, &v));
        s.repair = true;
        s.max_rollback = 0;
        assert!(!automatic(&s, &v));
        s.max_rollback = 1;
        v.auto_batch = true;
        for i in 0..2 {
            v.cells[i].repairing = true;
            count_dispatch(&mut v, i);
        }
        assert_eq!(v.rollback_count, 1);
        assert_eq!(v.cells[1].repairs, 1);
        assert!(!automatic(&s, &v));
        s.max_rollback = 2;
        for k in [
            FailureKind::TestEvidence,
            FailureKind::Protocol,
            FailureKind::Permission,
            FailureKind::Handoff,
            FailureKind::Unknown,
            FailureKind::Cancelled,
        ] {
            let extra = Failure::new(&v, k, "缺口");
            hold(&s, &mut v, vec![issue.clone(), extra]);
            assert_eq!(v.failures.len(), 2);
            assert!(!automatic(&s, &v));
            assert!(!v
                .resolution_actions
                .iter()
                .any(|s| s == "repair" || s == "takeover"));
            assert_eq!(v.status, "needsAction");
        }
    }

    #[test]
    fn ambiguous_review_does_not_blame_the_last_contributor() {
        let d = tempfile::tempdir().unwrap();
        let (_, mut v) = graph(d.path());
        for name in ["a.txt", "b.txt"] {
            v.changes.push(Change {
                path: name.into(),
                nature: "add",
                bytes: 1,
                author: 1,
                binary: false,
            });
        }
        v.cells[3].output = "集成失败".into();
        assert_eq!(Failure::review(&v, 3).kind, FailureKind::Clarify);
        v.cells[3].output = "修订 b.txt".into();
        assert_eq!(
            Failure::review(&v, 3).tasks,
            vec![v.cells[1].task.task_id.clone()]
        );
        let no_tests = Proof {
            failure: Some(FailureKind::TestEvidence),
            ..Default::default()
        };
        assert!(Failure::host_test(&v, &no_tests).tasks.is_empty());
    }
}
