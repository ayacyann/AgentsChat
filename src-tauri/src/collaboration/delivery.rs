//! A result is always available, even without another provider call. This
//! report is for the user only; it never grants acceptance or feeds the DAG.
use super::{types::*, workspace};
use std::fmt::Write;

pub fn report(v: &View, reason: &str) -> String {
    let mut out = String::from("## 阶段交付报告\n\n");
    if !reason.is_empty() {
        let _ = writeln!(out, "{}\n", workspace::redact_full(reason));
    }
    let _ = writeln!(
        out,
        "本轮未通过全部验收。已返工 {} 次{}。\n",
        v.rollback_count,
        if v.main_takeover {
            "，主控已接管"
        } else {
            ""
        }
    );
    if v.preview_written && !v.terminal() {
        out.push_str("本轮已有文件写入本地，尚未验收。请先核对文件和待处理问题。\n\n");
    }
    append_results(v, &mut out, true);
    workspace::redact_full(out.trim_end())
}

// An explicit partial delivery already includes its own check list and file
// disposition. Reuse the verified task content without duplicating test logs.
pub(super) fn partial_results(v: &View) -> String {
    let mut out = String::new();
    append_results(v, &mut out, false);
    workspace::redact_full(out.trim_end())
}

fn append_results(v: &View, out: &mut String, include_checks: bool) {
    let mut results = String::new();
    let mut gaps = String::new();
    let mut notes = String::new();
    for (i, cell) in v.cells.iter().enumerate().filter(|(_, c)| c.task.enabled) {
        let label = format!("#{} {}", i + 1, cell.task.title);
        let current = cell.evidence.as_ref().is_some_and(|e| {
            e.run_id == v.id
                && e.task_id == cell.task.task_id
                && e.spec_version == v.spec_version
                && e.attempt == cell.attempt
        });
        if current && cell.state == "done" && cell.evidence.as_ref().is_some_and(|e| e.accepted) {
            let _ = writeln!(results, "### {label}\n\n{}\n", cell.output);
            continue;
        }
        let detail = if !cell.note.is_empty() {
            &cell.note
        } else if cell.attempt == 0 {
            "尚未执行"
        } else {
            "未取得可验收的结果"
        };
        let _ = writeln!(gaps, "- {label} · {detail}");
        // Never include raw transport errors as model output, or an answer
        // for which the host did not validate the envelope and task version.
        if current && !cell.output.is_empty() {
            let _ = writeln!(notes, "### {label}\n\n{}\n", cell.output);
        }
    }
    if results.is_empty() && include_checks {
        out.push_str("尚无通过本轮核对的任务产出。\n\n");
    } else if !results.is_empty() {
        let _ = writeln!(out, "## 已取得的阶段成果\n\n{results}");
    }
    if !notes.is_empty() {
        let _ = writeln!(out, "## 补充意见（未通过验收）\n\n{notes}");
    }
    if include_checks || !gaps.is_empty() {
        out.push_str("## 未完成与待核验\n\n");
        out.push_str(&gaps);
    }
    if include_checks {
        append_checks(v, out);
    }
    if !v.changes.is_empty() {
        let files = v
            .changes
            .iter()
            .map(|c| c.path.as_str())
            .collect::<Vec<_>>();
        let _ = writeln!(out, "\n本轮涉及的文件 · {}", files.join("、"));
    }
}

fn append_checks(v: &View, out: &mut String) {
    for issue in &v.failures {
        let _ = writeln!(
            out,
            "- 第 {} 阶段 · {}\n  {}",
            issue.stage, issue.detail, issue.next
        );
    }
    for test in v
        .tests
        .iter()
        .filter(|p| p.current && p.evidence.run_id == v.id)
    {
        let verdict = if test.skipped {
            "无候选文件，未执行"
        } else if test.ok {
            "通过"
        } else {
            "未通过"
        };
        let _ = writeln!(out, "- 宿主检查 {} · {verdict}", test.command);
    }
}
