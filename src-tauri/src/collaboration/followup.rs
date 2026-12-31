//! A request to continue operates on the existing approval. It cannot
//! authorize a new file, command or replay of an uncertain provider request.
use super::{editing, evidence, ledger, repair, types::*, workspace, Run};
use std::sync::{atomic::Ordering, Arc};

fn any(text: &str, words: &[&str]) -> bool {
    words.iter().any(|w| text.contains(w))
}

pub fn requests_execution(text: &str) -> bool {
    use regex::Regex;
    use std::sync::LazyLock;
    static ACT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"继续(?:执行|完成|处理|修改|实现|实施|落地|推进|做完|写入|修复|派发|原任务|任务)|接着(?:执行|修改|做)|恢复(?:执行|派发)|执行落地|落地执行|按原计划继续|从(?:断点|中断处)继续|请直接实施|直接执行修改|^请?继续(?:吧)?[，,。！!]|^(?:请?继续吧?|开始执行|执行|(?:please )?(?:resume(?: execution)?|continue(?: executing)?))[.!。！]?$"
    ).unwrap()
    });
    static EXCLUDE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r#"[?？]|为什么|是否|怎么|如何|可否|能否|能不能|可不可以|执行[吗么]|继续[吗么]|继续执行[前时]|先别|先不|暂不|暂缓|暂停|只分析|仅分析|只解释|仅说明|不要修改|不要写入|(?:不再|不要|不能|无需|不用|不得|不必|别|不|禁止|停止)(?:再|去|自动|直接|立即|擅自|现在)?(?:继续|恢复|执行|落地|按原计划)|[“「"'](?:继续执行|执行落地|继续)[”」"']|do not|don't|not yet|how to|whether"#
    ).unwrap()
    });
    let t = text.trim().to_lowercase();
    if t.is_empty() || EXCLUDE.is_match(&t) {
        return false;
    }
    // A conditional instruction may only ask for an explanation. Explicit
    // delegation of a choice to the lead is itself a request to act.
    if any(&t, &["如果", "若是", "等我", "等到", "之后再", "时再"])
        && !(t.contains("主控")
            && any(&t, &["判断", "决定", "选择", "裁决"])
            && any(&t, &["并执行", "并落地", "执行落地"]))
    {
        return false;
    }
    ACT.is_match(&t)
}

fn extra_scope(text: &str, v: &View) -> bool {
    let normalized = text.replace('\\', "/").to_lowercase();
    if any(
        &normalized,
        &[
            "打包",
            "发布",
            "部署",
            "构建安装包",
            "生成exe",
            "生成 exe",
            "新建文件",
            "新增文件",
            "新增目录",
            "新建目录",
            "另存为",
            "再加一个",
            "新增功能",
            "额外增加",
            "新增需求",
        ],
    ) {
        return true;
    }
    let paths = v
        .cells
        .iter()
        .filter(|c| c.task.enabled)
        .flat_map(|c| &c.task.writes)
        .map(|p| p.to_lowercase())
        .collect::<Vec<_>>();
    normalized
        .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '.' | '-' | '_' | '/'))
        .map(|p| p.trim_end_matches('.'))
        .any(|path| {
            let Some((name, ext)) = path.rsplit_once('.') else {
                return false;
            };
            !name.is_empty()
                && !ext.is_empty()
                && ext.len() <= 12
                && ext.chars().any(|c| c.is_ascii_alphabetic())
                && !paths.iter().any(|p| {
                    p == path
                        || p.strip_suffix(path)
                            .is_some_and(|prefix| prefix.ends_with('/'))
                })
        })
}

fn action(v: &View) -> Option<&'static str> {
    if v.failures.is_empty()
        || !v.failures.iter().all(|f| {
            repair::can_rework(f)
                || (f.kind == FailureKind::Clarify
                    && !f.tasks.is_empty()
                    && editing::technical("blocked", &f.detail))
        })
    {
        return None;
    }
    ["continue", "repair"]
        .into_iter()
        .find(|a| v.resolution_actions.iter().any(|s| s == a))
}

/// Only called by the original ledger claimant. For images, wait for the
/// lead's response before queuing the interpretation with the user instruction.
pub fn apply(
    run: &Arc<Run>,
    before: &View,
    id: &str,
    text: &str,
    reply: Option<ConversationTurn>,
) -> Res<View> {
    let mut view = run.view.lock().unwrap();
    let mut receipt = ledger::receipt(&view.id, &view.project_id, &view.room_id, id)?;
    if receipt.status != "processing"
        || run.halted()
        || view.terminal()
        || matches!(view.status.as_str(), "stopping" | "applying")
    {
        drop(view);
        run.append_status(id, "stopped", before.version, "原任务已结束，未继续派发");
        return Err("原任务已结束，未继续派发".into());
    }
    let mut instruction = workspace::redact_full(text);
    if let Some(turn) = reply {
        instruction.push_str(&format!("\n主控对用户附件的说明：{}", turn.text));
        view.conversation.push(turn);
    }
    receipt.incremental = extra_scope(text, &view);
    let mut start = false;
    let mut resume = false;
    let mut queued = false;
    let (state, notice) = if before.version != view.version
        || (before.status == "needsAction"
            && (view.status != "needsAction" || before.snapshot_id != view.snapshot_id))
    {
        (
            "blocked",
            "原轮状态已变化，请按当前进度继续。未重复派发。".to_string(),
        )
    } else {
        match view.status.as_str() {
            "needsAction" => match action(&view) {
                Some(op) if view.calls < view.call_limit() => {
                    let approved = evidence::confirm(&view, Some(&before.snapshot_id), false)
                        .and_then(|_| repair::prepare(run, &mut view, op, &[]));
                    match approved {
                        Ok(()) => {
                            start = true;
                            queued = true;
                            ("resumed", "已从中断处恢复派发，保留有效成果。".into())
                        }
                        Err(reason) => ("blocked", format!("未恢复派发 · {reason}")),
                    }
                }
                _ if view.resolution_actions.iter().any(|a| a == "continueBudget") => {
                    ("blocked", "本轮剩余调用额度不足，请点击“继续执行”确认剩余额度与分工，未重复派发。".into())
                }
                _ => {
                    let why = view
                        .blockers
                        .first()
                        .map(String::as_str)
                        .unwrap_or("请先处理原轮阻塞");
                    ("blocked", format!("未重复派发 · {why}"))
                }
            },
            "paused" => {
                resume = true;
                queued = true;
                ("resumed", "已恢复派发，正在执行的任务不会重启。".into())
            }
            "working" => {
                queued = true;
                ("running", "当前任务继续执行，未重复派发。".into())
            }
            "preview" if view.preview_written => (
                "approval",
                "本地改动已写入，请核对差异后确认验收。".into(),
            ),
            "preview" => (
                "approval",
                "候选已生成，需在下方验收并应用后才会写入。".into(),
            ),
            "implementationApproval" => {
                queued = true;
                ("approval", "已记录补充要求，请在下方授权实施后继续。".into())
            }
            "testApproval" => ("approval", "请先确认本轮测试命令，再继续执行。".into()),
            _ => ("blocked", "原轮状态已变化，请核对当前任务。".into()),
        }
    };
    receipt.execution = state.into();
    receipt.notice = notice.clone();
    receipt.status = "applied".into();
    receipt.updated = now();
    receipt.version = view.version;
    // A request received after the last writer started cannot change that
    // request's input retroactively. Offer the unmet work as a separate draft.
    if any(
        text,
        &["修改", "写入", "落地", "实施", "新增", "改为", "改成"],
    ) && !view.cells.iter().any(|c| {
        c.task.enabled
            && !c.task.writes.is_empty()
            && matches!(c.state.as_str(), "pending" | "queued")
    }) {
        receipt.incremental = true;
    }
    if queued
        && view
            .cells
            .iter()
            .any(|c| c.task.enabled && matches!(c.state.as_str(), "pending" | "queued"))
    {
        receipt.guidance = "queued".into();
        run.guidance.lock().unwrap().push((id.into(),format!("仅在本轮已批准的目标、文件与命令范围内执行以下要求。新增范围留待另行批准。不得将候选误认为已写入磁盘。\n{instruction}")));
    } else if queued {
        receipt.guidance = "unused".into();
    }
    if receipt.incremental {
        view.event("追加要求含新增范围，已保留原消息，须单独确认增量计划");
    }
    Run::settle(&mut view, receipt);
    if resume {
        run.pause.store(false, Ordering::Release);
        view.set("working", notice);
    } else {
        view.event(notice);
    }
    drop(view);
    if start {
        run.start(None);
    }
    Ok(run.public_snapshot())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_an_explicit_instruction_can_resume() {
        for t in [
            "请继续执行，保留前面的工作",
            "继续",
            "按原计划继续",
            "主控决定并执行落地",
            "继续执行，保留所有已完成的任务，禁止重复派发",
            "请修改界面并打包，如果成员与主控的方案不一致，主控需要判断并执行落地",
            "resume",
        ] {
            assert!(requests_execution(t), "{t}");
        }
        for t in [
            "先不继续执行",
            "不用继续执行",
            "不要恢复执行",
            "请解释“继续执行”这个按钮",
            "如果检查成功就继续执行",
            "继续执行前请说明会做哪些事情",
            "为什么没有继续执行",
            "如果继续执行会怎样",
            "继续执行吗？",
            "进度如何",
            "do not resume",
            "只分析，先不要执行",
        ] {
            assert!(!requests_execution(t), "{t}");
        }
    }
}
