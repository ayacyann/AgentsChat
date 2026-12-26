//! Recovery is a host decision. Scheduling-only waits are deliberately absent
//! from the dependency closure. A whole-file write chain replays from base.
use super::{evidence, plan, types::*, workspace, Run};
use std::collections::BTreeSet;

impl Failure {
    pub fn new(v: &View, kind: FailureKind, detail: &str) -> Self {
        let (owner, next) = match kind {
            FailureKind::Defect => ("原作者", "核对缺陷，修订关联任务后重新验收"),
            FailureKind::TestEvidence => ("用户", "补齐测试工具或用例，再授权复验"),
            FailureKind::Clarify => ("用户", "核对实际与期望，选择需要修订的任务或重新规划"),
            FailureKind::Protocol => ("执行成员", "格式补交次数已用尽，请调整计划或输出要求"),
            FailureKind::Permission => ("用户", "检查权限、文件和目录后重新规划"),
            FailureKind::Handoff => ("用户", "拆分过长的任务或补齐原文后重新规划"),
            FailureKind::Unknown => ("用户", "核对原调用，可能已执行或计费，未自动重发"),
            FailureKind::Cancelled => ("用户", "本轮已停止"),
            FailureKind::IndependentReview => ("用户", "另选无贡献记录且获授权的审查者"),
            FailureKind::Counterexample => ("用户", "补齐反例的运行证据后重新验收"),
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
                let mut issue = Self::worker(
                    v,
                    index,
                    kind,
                    &format!("{} · {}", c.output, r.unverified.join("、")),
                );
                if kind != FailureKind::IndependentReview {
                    issue.tasks.clear();
                }
                return issue;
            }
            if !r.legacy {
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
        let paths: BTreeSet<_> = affected
            .iter()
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
            .all(|e| matches!(e.kind, FailureKind::Defect | FailureKind::Clarify))
}

pub fn automatic(spec: &Spec, v: &View) -> bool {
    spec.repair
        && spec.max_rollback > v.rollback_count
        && !v.main_takeover
        && repairable(v)
        && v.failures
            .iter()
            .all(|e| e.kind == FailureKind::Defect && !e.tasks.is_empty())
}

fn actions(spec: &Spec, v: &View) -> Vec<String> {
    let mut result = vec![];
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

pub fn hold(spec: &Spec, v: &mut View, issues: Vec<Failure>) {
    v.failures = issues;
    v.resolution_actions = actions(spec, v);
    v.blockers = v.failures.iter().map(|e| e.next.clone()).collect();
    v.summary = v
        .failures
        .iter()
        .map(|e| format!("第 {} 阶段 · {}\n{}", e.stage, e.detail, e.next))
        .collect::<Vec<_>>()
        .join("\n\n");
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
    v.set("needsAction", why);
}

/// Validate every proposed change before withdrawing a preview or discarding
/// overlay bytes. The caller serializes this with cancellation and approval.
pub fn prepare(run: &Run, v: &mut View, action: &str, selected: &[String]) -> Res<()> {
    run.checkpoint()?;
    let spec = &run.spec;
    let auto = action == "auto";
    if v.status != "needsAction"
        || !(if auto {
            automatic(spec, v)
        } else {
            v.resolution_actions.iter().any(|s| s == action)
        })
    {
        return Err("该问题不能通过本操作继续，请检查处理条件".into());
    }
    let mut seeds = BTreeSet::new();
    let reviewer = action
        .strip_prefix("reviewer-")
        .and_then(|s| s.parse::<usize>().ok());
    if reviewer.is_some() {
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
                        && !c.task.writes.is_empty()
                })
                .ok_or("修订目标不属于当前已交付的可写任务")?;
            seeds.insert(pos);
        }
    }
    if seeds.is_empty() {
        return Err("请先明确需要修订的交付任务".into());
    }
    let affected = closure(spec, v, seeds.clone());
    let first = affected
        .iter()
        .map(|i| v.cells[*i].task.stage)
        .min()
        .unwrap();
    let mut tasks: Vec<_> = v.cells.iter().map(|c| c.task.clone()).collect();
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
    if v.preview_written {
        w.rollback_preview()?;
        v.preview_written = false;
    }
    for p in w.base.keys() {
        if workspace::original(&w.root, p).map_err(ActionError::into_message)? != w.base[p] {
            return Err(format!("基线已变化，请核对并重新规划 · {p}"));
        }
    }
    v.repair_feedback = if action == "retest" || reviewer.is_some() {
        String::new()
    } else {
        format!(
            "这是第 {} 次修订。原文件已恢复至冻结基线，按当前输入重交所有授权文件。\n{}",
            v.rollback_count + 1,
            v.summary
        )
    };
    let mut names = Vec::new();
    for &i in &affected {
        let c = &mut v.cells[i];
        names.push(format!("#{}", i + 1));
        for path in &c.task.writes {
            w.changes.remove(path);
        }
        c.task = tasks[i].clone();
        c.repairing = !c.task.writes.is_empty() && c.attempt > 0;
        c.state = "pending".into();
        c.note.clear();
        c.output.clear();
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
    v.main_takeover |= action == "takeover";
    v.auto_batch = auto;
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
    v.set(
        "working",
        format!(
            "从第 {first} 阶段重验 · 关联任务 {}，其余有效交付保留",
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
