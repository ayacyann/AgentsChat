//! Reviews are opinions. The host checks author identity, evidence ownership,
//! and the approved counterexamples independently of the reply text.
use super::{evidence, types::*, workspace, Workspace};
use std::collections::HashSet;

pub(super) mod planning;
mod references;
pub(super) use references::{append_context, visible_path};

pub fn high_risk(spec: &Spec, task: &Task) -> bool {
    if !task.enabled || task.writes.is_empty() {
        return false;
    }
    let text = format!(
        "{} {} {} {} {}",
        spec.goal,
        task.goal,
        task.title,
        task.accept,
        task.writes.join(" ")
    )
    .to_lowercase();
    // The editor can preview these same signals, but only the host decides.
    #[derive(serde::Deserialize)]
    struct Rule {
        words: Vec<String>,
    }
    static RULES: std::sync::LazyLock<Vec<Rule>> = std::sync::LazyLock::new(|| {
        serde_json::from_str(include_str!("../../../src/agents/projects/acceptanceRisk.json"))
            .expect("built-in acceptance rules")
    });
    RULES.iter().any(|rule| rule.words.iter().any(|word| text.contains(word)))
}

struct CaseGap {
    task: usize,
    reason: String,
    invalid: Vec<usize>,
}

fn normalize_case(c: &mut Counterexample, allowed: &HashSet<String>, seen: &mut HashSet<String>) -> Res<()> {
    if [&c.input, &c.expected, &c.case_name, &c.source].iter().any(|s| {
        s.trim().is_empty() || s.chars().count() > 250 || s.chars().any(char::is_control)
    }) {
        return Err("测试用例的输入、预期结果、文件或名称不完整".into());
    }
    c.source = workspace::relative(&c.source)?;
    if !allowed.contains(&c.source) {
        return Err("测试文件未列入本轮读写范围".into());
    }
    if !seen.insert(c.case_name.clone()) {
        return Err("测试用例名称重复".into());
    }
    Ok(())
}

/// Inspect each case separately. A repair of an incomplete case must not
/// remove a valid case in the same task, including a user-supplied one.
fn check_cases(tasks: &mut [Task]) -> Vec<CaseGap> {
    let allowed: HashSet<_> = tasks.iter().filter(|t| t.enabled)
        .flat_map(|t| t.reads.iter().chain(&t.writes)).cloned().collect();
    let mut seen = HashSet::new();
    let mut problems = Vec::new();
    for (i, task) in tasks.iter_mut().enumerate().filter(|(_, t)| t.enabled) {
        let mut reason = match task.criteria.len() {
            5.. => Some("测试用例超过 4 项".to_owned()),
            0 if task.high_risk => Some("主控尚未安排异常情况测试".to_owned()),
            _ => None,
        };
        let mut invalid = Vec::new();
        for (index, case) in task.criteria.iter_mut().enumerate() {
            case.required |= task.high_risk;
            if let Err(message) = normalize_case(case, &allowed, &mut seen) {
                reason.get_or_insert(message);
                invalid.push(index);
            }
        }
        if let Some(reason) = reason {
            problems.push(CaseGap { task:i, reason, invalid });
        }
    }
    problems
}

pub fn validate(spec: &Spec, tasks: &mut [Task]) -> Res<()> {
    for t in tasks.iter_mut() {
        t.high_risk = high_risk(spec, t);
    }
    if let Some(gap) = check_cases(tasks).first() {
        return Err(format!("任务 #{} · {}。可让主控补齐验收，计划尚未执行。", gap.task + 1, gap.reason));
    }
    let stages: Vec<_> = tasks.iter().filter(|t| t.enabled)
        .map(|t| (t.stage, spec.stages[t.stage - 1].kind)).collect();
    for (i, t) in tasks.iter().enumerate().filter(|(_, t)| t.enabled) {
        if (t.high_risk || t.independent_required)
            && !stages.iter().any(|&(n, k)| n >= t.stage && k == Kind::Review)
        {
            return Err(format!("任务 #{} 需要交付后的独立审查。请启用审查阶段或让主控重新规划。", i + 1));
        }
        if t.criteria.iter().any(|c| c.required) {
            if !stages.iter().any(|&(n, k)| n > t.stage && k == Kind::Test) {
                return Err(format!("任务 #{} 需要交付后的运行检查。请启用测试阶段或让主控重新规划。", i + 1));
            }
            if !planning::supports(&spec.test) {
                return Err("本轮需在副本中验证异常情况。请选择本轮测试方式，运行前仍会单独请求授权。".into());
            }
            if t.criteria.iter().filter(|c| c.required)
                .any(|c| planning::known_test(&c.source).is_some_and(|kind| kind != spec.test)) {
                return Err(format!("任务 #{} 的测试文件与本轮测试方式不匹配，请让主控重新规划。", i + 1));
            }
        }
    }
    Ok(())
}

pub fn key(c: &Counterexample) -> String {
    evidence::digest(serde_json::to_vec(c).unwrap())
}

pub fn requested_cases(v: &View, w: &Workspace, stage: usize) -> Vec<Counterexample> {
    v.cells
        .iter()
        .filter(|t| t.task.enabled && t.task.stage < stage)
        .flat_map(|t| &t.task.criteria)
        .filter(|c| {
            w.text(&c.source).is_some_and(|text| {
                text.contains(&c.case_name) && text.contains(&c.input) && text.contains(&c.expected)
            })
        })
        .cloned()
        .collect()
}

/// Match a complete runner record, not an occurrence in a log, summary or
/// model reply. An unknown runner format is a coverage gap.
pub fn passed(case: &str, output: &str, c: &Counterexample) -> bool {
    let name = c.case_name.as_str();
    output
        .lines()
        .filter(|line| {
            let row = line.trim();
            match case {
                "node" => {
                    row.strip_prefix('✔').is_some_and(|tail| {
                        tail.trim().strip_prefix(name).is_some_and(|end| {
                            end.is_empty() || (end.starts_with(" (") && end.ends_with("ms)"))
                        })
                    }) || row
                        .strip_prefix("ok ")
                        .and_then(|t| t.split_once(" - "))
                        .is_some_and(|(number, label)| {
                            number.parse::<usize>().is_ok() && label == name
                        })
                }
                "python" => row
                    .strip_prefix(name)
                    .is_some_and(|tail| tail.starts_with(" (") && tail.ends_with(" ... ok")),
                "cargo" => row == format!("test {name} ... ok"),
                _ => false,
            }
        })
        .count()
        == 1
}

/// A named failure can offer the user a scoped test revision. It never
/// establishes a defect in the implementation or authorizes a retry.
pub fn failed(runner: &str, output: &str, c: &Counterexample) -> bool {
    let name = c.case_name.as_str();
    // Node's spec reporter repeats the record in the failure details.
    output.lines().any(|line| {
        let row = line.trim();
        match runner {
            "node" => {
                row.strip_prefix("✖ ").and_then(|s| s.strip_prefix(name)).is_some_and(|end| {
                    end.is_empty() || end.strip_prefix(" (").and_then(|s| s.strip_suffix("ms)"))
                        .is_some_and(|ms| ms.parse::<f64>().is_ok())
                }) || row.strip_prefix("not ok ").and_then(|t| t.split_once(" - "))
                    .is_some_and(|(n, label)| n.parse::<usize>().is_ok() && label == name)
            }
            "python" => row.strip_prefix(name).is_some_and(|tail| {
                tail.starts_with(" (") && (tail.ends_with(" ... FAIL") || tail.ends_with(" ... ERROR"))
            }),
            "cargo" => row == format!("test {name} ... FAILED"),
            _ => false,
        }
    }) && !passed(runner, output, c)
}

pub fn missing(v: &View) -> Vec<String> {
    v.cells
        .iter()
        .filter(|c| c.task.enabled)
        .flat_map(|c| &c.task.criteria)
        .filter(|c| {
            c.required
                && !v.tests.iter().any(|p| {
                    p.current
                        && p.ok
                        && p.evidence.run_id == v.id
                        && p.evidence.spec_version == v.spec_version
                        && p.evidence.snapshot_id == v.snapshot_id
                        && p.cases.contains(&key(c))
                })
        })
        .map(|c| c.case_name.clone())
        .collect()
}

pub fn contributed(v: &mut View, t: &Task, stamp: &Stamp, paths: &[String]) {
    for path in paths {
        v.contributions.push(Contribution {
            path: path.clone(),
            member: t.model,
            actor: stamp.actor.clone(),
            task_id: t.task_id.clone(),
            evidence_id: stamp.evidence_id.clone(),
            snapshot_id: stamp.snapshot_id.clone(),
            current: true,
        });
    }
}

pub fn requirements(v: &View, task: &Task) -> bool {
    task.independent_required
        || task.integration.is_some()
        || (v.main_takeover && v.cells.iter().any(|c| c.task.enabled && !c.task.writes.is_empty()))
        || v.cells.iter().any(|c| {
            c.task.enabled
                && c.task.stage < task.stage
                && (c.task.high_risk || c.task.independent_required)
        })
}

// A negative finding can finish a read-only investigation. It cannot
// authorize a change or satisfy an independent or integration approval.
pub(super) fn findings_allowed(v: &View, task: &Task) -> bool {
    !requirements(v, task) && !task.high_risk && task.writes.is_empty()
        && v.changes.is_empty()
        && !v.cells.iter().any(|c| c.task.enabled && !c.task.writes.is_empty())
}

pub fn identity(spec: &Spec, v: &View, task: &Task) -> Res<(bool, bool)> {
    let reviewer = spec.member(task.model)?;
    let actor = evidence::actor(reviewer);
    let mut independent = true;
    let mut correlated = false;
    for author in v
        .contributions
        .iter()
        .filter(|a| a.current && v.changes.iter().any(|p| p.path == a.path))
    {
        let a = &spec.member(author.member)?.route;
        let b = &reviewer.route;
        if actor == author.actor
            || a.id == b.id
            || (a.model == b.model && a.base == b.base && a.engine == b.engine && a.auth == b.auth)
        {
            independent = false;
        } else if a.model == b.model {
            correlated = true;
        }
    }
    if v.main_takeover && task.model == spec.main {
        independent = false;
    }
    Ok((independent, correlated))
}

pub fn assess(spec: &Spec, v: &View, task: &Task, mut report: ReviewReport) -> Res<ReviewReport> {
    (report.independent, report.correlated) = identity(spec, v, task)?;
    let can_correct = report.decision == "pass" && report.unverified.is_empty()
        && (!requirements(v, task) || report.independent) && missing(v).is_empty();
    report.retry_reference = false;
    // Older yes/no review replies lack task IDs. With a single text
    // deliverable the target is unambiguous. Never guess among several.
    if report.legacy && report.decision == "rework" && v.changes.is_empty() {
        let mut answers = v.cells.iter().filter(|c| c.state == "done" && c.task.enabled &&
            c.task.stage < task.stage && c.task.writes.is_empty() && !c.output.is_empty() &&
            spec.stage(c.task.stage).is_ok_and(|s| matches!(s.kind, Kind::Build | Kind::Analysis)) &&
            c.evidence.as_ref().is_some_and(|e| e.accepted && e.run_id == v.id && e.spec_version == v.spec_version));
        if let (Some(only), None) = (answers.next(), answers.next()) {
            report.task_ids.push(only.task.task_id.clone());
        }
    }
    if let Err(reason) = references::validate(spec, v, task, &mut report) {
        report.blocker = Some(FailureKind::Clarify);
        report.retry_reference = can_correct;
        report.unverified.push(reason.into());
    } else if report.decision == "escalate" {
        report.blocker = Some(FailureKind::Clarify);
    } else if matches!(report.decision.as_str(), "pass" | "findings") {
        let required = requirements(v, task);
        let missing = missing(v);
        if missing.is_empty() && references::only_pending_application(spec, v, task, &report) {
            report.pending_application = std::mem::take(&mut report.unverified);
        }
        if !missing.is_empty() {
            report
                .unverified
                .push(format!("缺少反例证据 · {}", missing.join("、")));
            report.blocker = Some(FailureKind::Counterexample);
        } else if required && !report.independent {
            report.blocker = Some(FailureKind::IndependentReview);
        } else if task.integration.is_some() && !super::modules::covers(v,&report) {
            report.unverified.push("集成结论缺少当前子交付的证据编号".into());
            report.retry_reference = can_correct;
            report.blocker = Some(FailureKind::Clarify);
        } else if report.decision == "findings" && !findings_allowed(v, task) {
            report.unverified.push("已保留审查发现，材料缺口不能替代本轮验收".into());
            report.blocker = Some(FailureKind::Clarify);
        } else if required
            && (report.legacy
                || report.evidence_refs.is_empty()
                || !report.unverified.is_empty()
                || v.cells
                    .iter()
                    .filter(|c| c.task.enabled)
                    .flat_map(|c| &c.task.criteria)
                    .any(|c| {
                        c.required
                            && !v.tests.iter().any(|p| {
                                p.current
                                    && p.cases.contains(&key(c))
                                    && report.evidence_refs.contains(&p.evidence.evidence_id)
                            })
                    }))
        {
            if report.unverified.is_empty() {
                report.unverified.push("独立审查须明确引用本轮验收所需的当前证据".into());
                report.retry_reference = can_correct;
            }
            report.blocker = Some(FailureKind::Clarify);
        }
    }
    Ok(report)
}
