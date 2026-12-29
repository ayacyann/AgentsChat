//! Reviews are opinions. The host checks author identity, evidence ownership,
//! and the approved counterexamples independently of the reply text.
use super::{evidence, types::*, workspace, Workspace};
use std::collections::HashSet;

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
    [
        "权限变更",
        "修改权限",
        "鉴权",
        "并发写入",
        "并发写冲突",
        "旧格式",
        "数据兼容",
        "迁移数据",
        "跨模块契约",
        "接口契约",
        "permission",
        "authorize",
        "auth.",
        "acl.",
        "migration",
        "compatib",
        "concurrent write",
        "schema.",
        "contract.",
        "write_lock",
    ]
    .iter()
    .any(|word| text.contains(word))
}

pub fn validate(spec: &Spec, tasks: &mut [Task]) -> Res<()> {
    let stages: Vec<_> = tasks
        .iter()
        .filter(|t| t.enabled)
        .map(|t| (t.stage, spec.stages[t.stage - 1].kind))
        .collect();
    let allowed: HashSet<_> = tasks
        .iter()
        .filter(|t| t.enabled)
        .flat_map(|t| t.reads.iter().chain(&t.writes))
        .cloned()
        .collect();
    let mut seen = HashSet::new();
    for (i, t) in tasks.iter_mut().enumerate().filter(|(_, t)| t.enabled) {
        t.high_risk = high_risk(spec, t);
        if t.criteria.len() > 4 {
            return Err("每项任务最多设置 4 个反例".into());
        }
        if t.high_risk && t.criteria.is_empty() {
            return Err(format!(
                "任务 #{} 变更了高风险操作，请在验收条件中补充必测反例",
                i + 1
            ));
        }
        if t.high_risk || t.independent_required {
            if !stages
                .iter()
                .any(|&(n, k)| n >= t.stage && k == Kind::Review)
            {
                return Err("要求独立验收时，需在交付后启用审查阶段".into());
            }
        }
        for c in &mut t.criteria {
            if t.high_risk {
                c.required = true;
            }
            if [&c.input, &c.expected, &c.case_name, &c.source]
                .iter()
                .any(|s| {
                    s.trim().is_empty()
                        || s.chars().count() > 250
                        || s.chars().any(char::is_control)
                })
            {
                return Err(format!(
                    "请填写任务 #{} 的反例输入、期望、来源文件和唯一用例名称",
                    i + 1
                ));
            }
            c.source = workspace::relative(&c.source)?;
            if !allowed.contains(&c.source) {
                return Err("反例来源必须在已授权的读写清单中".into());
            }
            if !seen.insert(c.case_name.clone()) {
                return Err("反例名称必须在本轮唯一".into());
            }
            if c.required
                && (!matches!(spec.test.as_str(), "node" | "python" | "cargo")
                    || !stages.iter().any(|&(n, k)| n > t.stage && k == Kind::Test))
            {
                return Err(
                    "必测反例需要交付后的 Node、Python 或 Cargo 运行测试，静态检查不能替代运行证据"
                        .into(),
                );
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
    let current = |id: &String| {
        v.tests.iter().any(|p| {
            p.current
                && p.evidence.evidence_id == *id
                && p.evidence.run_id == v.id
                && p.evidence.snapshot_id == v.snapshot_id
        }) || v.cells.iter().any(|c| {
            c.state == "done"
                && c.evidence.as_ref().is_some_and(|e| {
                    e.run_id == v.id && e.spec_version == v.spec_version && e.evidence_id == *id
                })
        })
    };
    let bad_ref = report.evidence_refs.iter().any(|id| !current(id));
    let bad_target = report
        .paths
        .iter()
        .any(|path| !v.changes.iter().any(|p| &p.path == path))
        || report.task_ids.iter().any(|id| {
            !v.cells.iter().any(|c| {
                &c.task.task_id == id
                    && c.state == "done"
                    && (!c.task.writes.is_empty() || (!c.output.is_empty()
                        && spec.stage(c.task.stage).is_ok_and(|s| matches!(s.kind,Kind::Build | Kind::Analysis))))
                    && c.task.stage < task.stage
            })
        });
    if bad_ref || bad_target {
        report.blocker = Some(FailureKind::Clarify);
        report
            .unverified
            .push("引用了过期证据或本轮范围外的任务、文件".into());
    } else if report.decision == "escalate" {
        report.blocker = Some(FailureKind::Clarify);
    } else if matches!(report.decision.as_str(), "pass" | "findings") {
        let required = requirements(v, task);
        let missing = missing(v);
        if !missing.is_empty() {
            report
                .unverified
                .push(format!("缺少反例证据 · {}", missing.join("、")));
            report.blocker = Some(FailureKind::Counterexample);
        } else if required && !report.independent {
            report.blocker = Some(FailureKind::IndependentReview);
        } else if task.integration.is_some() && !super::modules::covers(v,&report) {
            report.unverified.push("集成结论缺少当前子交付的证据编号".into());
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
            report
                .unverified
                .push("要求独立审查时须明确引用当前证据并说明未验证项".into());
            report.blocker = Some(FailureKind::Clarify);
        }
    }
    Ok(report)
}

pub fn context(v: &View) -> String {
    let outputs: Vec<_> = v.cells.iter().filter(|c|c.task.enabled && c.state=="done").map(|c|
        serde_json::json!({"taskId": c.task.task_id,"accept":c.task.accept,"criteria":c.task.criteria,
            "evidenceId":c.evidence.as_ref().map(|e|&e.evidence_id),"writes":c.task.writes})).collect();
    let tests: Vec<_> = v.tests.iter().filter(|p|p.current).map(|p|
        serde_json::json!({"evidenceId":p.evidence.evidence_id,"passed":p.ok,"command":p.command,
            "verifiedCases":p.verified_cases,"text":p.text})).collect();
    format!(
        "\n本轮已确认标准与证据 {}\n",
        serde_json::json!({
            "snapshotId":v.snapshot_id,"tasks":outputs,"tests":tests,"missingCases":missing(v)
        })
    )
}
