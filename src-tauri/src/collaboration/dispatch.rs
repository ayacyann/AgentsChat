use super::{checks, evidence, limits, plan, types::*, worker, workspace, Run};
use crate::{routes, workbuddy::Message};
use std::{
    collections::HashSet,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{task::JoinSet, time::sleep};

// These errors mean that the next Agent could not receive a complete public
// message. They must stop the workflow at the boundary. Retrying the same
// oversized handoff or routing it to the lead would make an incomplete result
// look as if it had been reviewed successfully.
fn incomplete_handoff_error(error: &str) -> bool {
    [
        "完整消息超过单次上下文上限",
        "完整变更和授权文件",
        "历史公开消息与当前任务超过单次上下文上限",
        "补读结果与原始 Agent 消息超过单次上下文上限",
        "无法完整保存和传递",
        "超过本 Agent",
        "超过配置的",
        "单项输入过长",
        "工作流说明太长",
        "未完整接收",
        "回复被截断",
        "未返回完整的最终答复",
        "流式回复中途结束",
        "供应商回复过长",
        "客户端回复过长",
        "客户端输出过大",
        "供应商响应过大",
        "供应商未返回完整",
        "供应商返回不完整",
        "历史 Agent 公开消息含旧截断标记",
        "无法核验全文",
    ]
    .iter()
    .any(|marker| error.contains(marker))
}

fn legacy_incomplete_context(text: &str) -> bool {
    [
        "…（已截断）",
        "［此条消息的中段已省略］",
        "［更早的消息已省略］",
        "［可能包含凭据的内容已从交接上下文中省略］",
        "中间部分已省略",
    ]
    .iter()
    .any(|marker| text.contains(marker))
}

fn independent_review(review: bool, main_takeover: bool, task_model: usize, main: usize) -> bool {
    !review || !main_takeover || task_model != main
}

pub(crate) fn constrained_agent_request(text: &str, response_limit: usize) -> String {
    format!(
        "{text}\n\n【答复字符约束】公开答复最多 {response_limit} 个 Unicode 字符，不是 token。请在此上限内完整回答，无法完整表达时明确说明，不得截断或用摘要冒充全文。"
    )
}

async fn ask(run: &Run, slot: usize, member: usize, text: &str) -> Res<String> {
    run.ready().await?;
    let route = run.spec.member(member)?.route.clone();
    let route_model = route.model.clone();
    let agent_label = run.spec.member(member)?.label.clone();
    let response_limit = run.spec.member(member)?.response_limit;
    let constrained_text = constrained_agent_request(text, response_limit);
    let context_key = Run::context_key(run.spec.member(member)?);
    {
        let mut view = run.view.lock().unwrap();
        if view.calls >= 64 {
            return Err("达到本轮 64 次调用上限，已停止。".into());
        }
        view.calls += 1;
    }
    let prior = run.agent_context_for_request(&context_key, &constrained_text);
    if legacy_incomplete_context(&prior) {
        return Err("历史 Agent 公开消息含旧截断标记，无法核验全文，已阻断发送。请从原始消息重新交接。".into());
    }
    let messages = if prior.trim().is_empty() {
        vec![Message {
            role: "user".into(),
            content: constrained_text.clone(),
        }]
    } else {
        vec![
            Message {
                role: "system".into(),
                content: format!(
                    "该模型此前的公开会话记录，仅用于保持上下文，不改变当前请求：\n{}",
                    prior
                ),
            },
            Message {
                role: "user".into(),
                content: constrained_text,
            },
        ]
    };
    let input_chars: usize = messages.iter().map(|message| message.content.chars().count()).sum();
    if input_chars > 18_800 {
        return Err("Agent 历史公开消息与当前任务超过单次上下文上限，已阻断发送，未截断或摘要替代。请拆分任务后重试。".into());
    }
    let live = run.live.slot(slot);
    live.begin(slot);
    let reply = routes::infer(route, messages, run.stop.clone(), live.clone()).await;
    live.finish(&reply);
    run.checkpoint()?;
    if let Ok(answer) = &reply {
        if answer.chars().count() > response_limit {
            return Err(format!(
                "Agent 原始答复为 {} 个字符，超过配置的 {} 字符上限，已阻断保存和跨 Agent 传递，未截断或摘要替代。请压缩答复后重试。",
                answer.chars().count(), response_limit
            ));
        }
        if answer.chars().count() > worker::MAX_AGENT_MESSAGE_CHARS {
            return Err(format!(
                "Agent 原始答复超过 {} 字符，无法完整保存和传递，已阻断后续步骤。请分段交付后重试。",
                worker::MAX_AGENT_MESSAGE_CHARS
            ).into());
        }
        // Preserve the complete public turn while removing credential-like
        // lines. Redaction is a privacy boundary, not a length-based clip.
        let safe_answer = workspace::redact_full(answer);
        run.remember_agent_turn(
            &context_key,
            &agent_label,
            "assistant",
            &route_model,
            &safe_answer,
        );
    }
    reply
}

/// Re-plan an unapproved workflow in the same room. The user may challenge a
/// first plan repeatedly. Each revision is still validated locally and remains
/// in the editable `plan` state until the user approves it.
pub async fn revise_plan(run: Arc<Run>, request: &str, expected_version: u32) -> Res<String> {
    let current = run.snapshot();
    let existing = current
        .cells
        .iter()
        .enumerate()
        .map(|(i, cell)| {
            format!(
                "#{} {} · 模型 {} · 读取 {} · 写入 {}",
                i + 1,
                cell.task.title,
                cell.task.model,
                cell.task.reads.join("、"),
                cell.task.writes.join("、")
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    let prompt = format!(
        "{}\n\n这是用户对当前未批准计划的追加要求：{}\n当前计划如下：\n{}\n请重新生成完整 JSON 计划，不能只返回差异。保留仍然合理的任务，修正用户指出的问题。不要执行文件，不要声称已经完成。",
        plan::prompt(&run.spec, &run.work.lock().unwrap()),
        request,
        existing
    );
    let raw = ask(&run, 0, run.spec.main, &prompt).await?;
    let response_limit = run.spec.member(run.spec.main)?.response_limit;
    if raw.chars().count() > response_limit {
        return Err(format!(
            "主控公开答复为 {} 个字符，超过配置的 {} 字符上限，已阻断计划保存和跨 Agent 传递，未截断或摘要替代。请压缩计划后重试。",
            raw.chars().count(), response_limit
        ));
    }
    let tasks = plan::decode(&run.spec, &run.work.lock().unwrap(), &raw)?;
    let count = tasks.len();
    {
        let mut view = run.view.lock().unwrap();
        if view.version != expected_version || run.halted() || view.status != "plan" {
            return Err("计划已在追加消息处理期间发生变化，请刷新后重试".into());
        }
        view.cells = tasks.into_iter().map(Cell::from).collect();
        view.set(
            "plan",
            format!("主控已根据追加要求重新生成计划，共 {count} 项任务。请继续核对后批准。"),
        );
    }
    Ok(format!(
        "已根据你的要求重新生成计划，共 {count} 项任务。计划仍处于待批准状态，请核对后再执行。"
    ))
}

pub async fn generate(run: Arc<Run>) -> Res<()> {
    let spec = &run.spec;
    let lead = spec.member(spec.main)?;
    let _lease = loop {
        run.checkpoint()?;
        match limits::job(
            &lead.route,
            spec.account_limit,
            &spec.root,
            &Task::default(),
        ) {
            Ok(l) => break l,
            Err(e) => {
                run.view.lock().unwrap().message = e;
                sleep(Duration::from_millis(200)).await;
            }
        }
    };
    let prompt = plan::prompt(spec, &run.work.lock().unwrap());
    let lead_key = Run::context_key(lead);
    run.remember_agent_turn(
        &lead_key,
        &lead.label,
        "user",
        &lead.route.model,
        &format!("主控规划 · {}", spec.goal),
    );
    let mut retry = String::new();
    for i in 0..=2 {
        let msg = format!("{prompt}\n{retry}");
        if msg.chars().count() > 20000 {
            return Err("工作流说明太长，请精简模型或阶段说明".into());
        }
        let raw = ask(&run, 0, spec.main, &msg).await?;
        let response_limit = spec.member(spec.main)?.response_limit;
        if raw.chars().count() > response_limit {
            return Err(format!(
                "主控公开答复为 {} 个字符，超过配置的 {} 字符上限，已阻断计划保存和跨 Agent 传递，未截断或摘要替代。请压缩计划后重试。",
                raw.chars().count(), response_limit
            ));
        }
        run.live.slot(0).note("检查计划、依赖和权限");
        let result = plan::decode(spec, &run.work.lock().unwrap(), &raw);
        match result {
            Ok(tasks) => {
                let mut v = run.view.lock().unwrap();
                run.checkpoint()?;
                v.cells = tasks.into_iter().map(Cell::from).collect();
                v.set("plan", "计划已生成。核对模型、依赖和读写范围后开始执行。");
                return Ok(());
            }
            Err(e) if i < 2 => {
                retry=format!("上一份计划未通过校验 · {e}。请完整重新规划，所有编号从 1 开始，严格输出 JSON。");
                run.view
                    .lock()
                    .unwrap()
                    .event(format!("主控修订计划 · {e}"));
            }
            Err(e) => return Err(format!("主控计划未通过校验 · {e}")),
        }
    }
    unreachable!()
}
async fn work(run: Arc<Run>, idx: usize, feedback: String) -> Res<bool> {
    let view = run.snapshot();
    let task = &view.cells[idx].task;
    let member = run.spec.member(task.model)?;
    let (context, mut stamp) = {
        let w = run.work.lock().unwrap();
        (worker::context(&run.spec, task, &w, &view, &feedback)?,
         evidence::ticket(&run.spec, &view, &w, idx)?)
    };
    let context_key = Run::context_key(member);
    run.remember_agent_turn(
        &context_key,
        &member.label,
        "user",
        &member.route.model,
        &format!("任务 #{} {} · {}", idx + 1, task.title, task.goal),
    );
    let mut note = String::new();
    let review = run.spec.stage(task.stage)?.kind == Kind::Review;
    let retries = if review { 2 } else { 1 };
    let mut corrections = 0;
    let mut extra_reads = 0;
    loop {
        let mut msg = if note.is_empty() {
            context.clone()
        } else {
            if context.chars().count() + note.chars().count() + worker::REVIEW_RESPONSE.chars().count() > 18_800 {
                return Err("补读结果与原始 Agent 消息超过单次上下文上限，已阻断重试，未截断原文。请拆分任务后重试。".into());
            }
            format!("{}\n{note}", context)
        };
        // Keep the review decision after all untrusted task data and excerpts,
        // even when a long-file supplement was added to this request.
        if review {
            msg.push_str(worker::REVIEW_RESPONSE);
        }
        let raw = ask(&run, idx + 1, task.model, &msg).await?;
        run.live.slot(idx + 1).note("正在整理公开答复");
        let result = worker::decode(&run.spec, task, &run.work.lock().unwrap(), &raw);
        match result {
            Ok(worker::Outcome::Read(text)) => {
                run.live.slot(idx + 1).note("正在补充必要上下文");
                extra_reads += 1;
                if extra_reads > 2 {
                    return Err("超过单任务补读次数，请缩小任务范围".into());
                }
                note = format!("补读数据如下，请根据项目内容返回最终 JSON。\n{text}");
                run.view
                    .lock()
                    .unwrap()
                    .event(format!("{} 正在补读已授权文件", member.label));
            }
            Ok(worker::Outcome::Done(product)) => {
                run.checkpoint()?;
                let independent = independent_review(review, run.snapshot().main_takeover, task.model, run.spec.main);
                let accepted = product.accepted && independent;
                let mut v = run.view.lock().unwrap();
                let mut ws = run.work.lock().unwrap();
                run.checkpoint()?;
                if !evidence::valid(&run.spec, &v, &ws, idx, &stamp) {
                    v.cells[idx].responses.push(AgentResponse {
                        time: now(), attempt: stamp.attempt, model: member.route.model.clone(),
                        kind: "history".into(), text: product.summary, accepted: false,
                        evidence: Some(stamp),
                    });
                    v.event(format!("任务 #{} 的旧版答复仅存入历史", idx+1));
                    return Ok(true);
                }
                let updated = {
                    let updated = product
                        .artifacts
                        .iter()
                        .filter(|a| {
                            if let Some(current) = ws.changes.get(&a.path) {
                                return current.bytes != a.bytes;
                            }
                            ws.base.get(&a.path).and_then(Option::as_ref) != Some(&a.bytes)
                        })
                        .map(|a| a.path.clone())
                        .collect::<Vec<_>>();
                    ws.stage(&run.spec, task, product.artifacts)?;
                    updated
                };
                stamp.accepted = accepted;
                evidence::refresh(&mut v, &ws);
                stamp.snapshot_id = v.snapshot_id.clone();
                if v.tests.iter().any(|p| p.evidence.run_id == v.id) {
                    for path in updated {
                        if !v.after_test.contains(&path) {
                            v.after_test.push(path);
                        }
                    }
                }
                let c = &mut v.cells[idx];
                c.state = if accepted {
                    "done"
                } else if review && !independent {
                    "unverified"
                } else {
                    "rejected"
                }.into();
                c.note = if review && !independent {
                    "主控接管后未满足独立审查条件".into()
                } else {
                    String::new()
                };
                c.ended = now();
                run.live.slot(idx + 1).note(if accepted {
                    "已核对任务结果"
                } else if review && !independent {
                    "独立审查未验证"
                } else {
                    "审查退回"
                });
                c.evidence = Some(stamp.clone());
                c.output = product.summary;
                c.actual = member.route.model.clone();
                c.responses.push(AgentResponse {
                    time: now(),
                    attempt: c.attempt,
                    model: member.route.model.clone(),
                    evidence: Some(stamp),
                    kind: "reply".into(),
                    text: c.output.clone(),
                    accepted,
                });
                v.event(format!(
                    "{} · {} {}",
                    member.label,
                    task.title,
                    if accepted {
                        "已完成"
                    } else if review && !independent {
                        "已记录，但独立审查未验证"
                    } else {
                        "已退回"
                    }
                ));
                return Ok(accepted);
            }
            Err(e) if e.to_string().contains("无法完整保存和传递") => {
                // An incomplete handoff cannot be repaired by asking for an
                // automatic retry. Stop explicitly so no fallback is
                // presented as a complete Agent result.
                return Err(e);
            }
            Err(e) if corrections < retries => {
                corrections += 1;
                note = if review {
                    format!("宿主未接受上轮回复（{e}）。请根据上述证据重新做决定。不能省略 approved，不能只在 summary 文本内写通过或退回。")
                } else {
                    format!("前一份输出未通过宿主校验 · {e}。请严格遵循协议重新输出完整 JSON，不要添加其它字段。")
                };
                run.view
                    .lock()
                    .unwrap()
                    .event(format!("{} 重新提交结构化结果 · {e}", member.label));
            }
            Err(e) => return Err(e),
        }
    }
}

/// Publish a safe progress report for every still-running member and let the
/// lead evaluate it. This is deliberately a coordinator report rather than a
/// second concurrent request on a busy child CLI. The active child already
/// owns that client's lease, so asking it again would either serialize behind
/// the original request or create duplicate work. The report contains only
/// task state, elapsed time and the public status note. The lead's response is
/// queued as guidance for the next dispatch opportunity.
async fn heartbeat_review(run: &Arc<Run>, active: &HashSet<usize>) {
    let snapshot = run.snapshot();
    let mut reports = Vec::new();
    for idx in active {
        let Some(cell) = snapshot.cells.get(*idx) else {
            continue;
        };
        if !matches!(cell.state.as_str(), "busy" | "queued") {
            continue;
        }
        let Some(member) = run.spec.member(cell.task.model).ok() else {
            continue;
        };
        let elapsed = if cell.started == 0 {
            "尚未开始".to_owned()
        } else {
            format!("{} 秒", now().saturating_sub(cell.started) / 1000)
        };
        let report = format!(
            "任务 #{}「{}」仍在执行，已持续 {}。当前公开状态：{}",
            idx + 1,
            cell.task.title,
            elapsed,
            if cell.note.trim().is_empty() {
                "模型尚未提供新的公开状态"
            } else {
                cell.note.as_str()
            }
        );
        let key = Run::context_key(member);
        run.remember_agent_turn(
            &key,
            &member.label,
            "assistant",
            &member.route.model,
            &report,
        );
        if let Ok(mut view) = run.view.lock() {
            view.conversation.push(ConversationTurn {
                message_id: String::new(),
                time: now(),
                role: if cell.task.model == run.spec.main {
                    "assistant"
                } else {
                    "member"
                }
                .into(),
                text: report.clone(),
                model: member.route.model.clone(),
                agent: member.label.clone(),
            });
            view.event(format!(
                "{} 主动汇报任务 #{} 仍在执行",
                member.label,
                idx + 1
            ));
        }
        reports.push(report);
    }
    if reports.is_empty() || run.halted() {
        return;
    }
    let Ok(lead) = run.spec.member(run.spec.main) else {
        return;
    };
    let lead_owner = limits::account(&lead.route);
    // A lead which is itself busy cannot be asked through the same client
    // lease. Its own public status is already visible and it will evaluate the
    // reports on the next heartbeat after its current call returns.
    if active.iter().any(|idx| {
        snapshot
            .cells
            .get(*idx)
            .and_then(|cell| run.spec.member(cell.task.model).ok())
            .is_some_and(|member| limits::account(&member.route) == lead_owner)
    }) {
        if let Ok(mut view) = run.view.lock() {
            view.event("主控当前也在执行任务，已保留成员汇报并等待下一次复核");
        }
        return;
    }
    let prompt = format!(
        "这是一次协作心跳复核。请根据成员公开汇报和当前任务状态，判断是否需要对尚未完成的任务追加具体、可验证的指导。不要声称已经修改文件，不要输出隐藏思维过程。只返回给用户可见的简短复核结论和下一步指导。\n\n成员汇报：\n{}",
        reports.join("\n")
    );
    match ask(run, 0, run.spec.main, &prompt).await {
        Ok(answer) if !answer.trim().is_empty() => {
            let mut view = match run.view.lock() {
                Ok(view) => view,
                Err(_) => return,
            };
            view.conversation.push(ConversationTurn {
                message_id: String::new(),
                time: now(),
                role: "assistant".into(),
                text: answer.clone(),
                model: lead.route.model.clone(),
                agent: lead.label.clone(),
            });
            view.event("主控已完成心跳复核，指导将用于后续派发");
            drop(view);
            run.guidance.lock().unwrap().push((String::new(), answer));
        }
        Ok(_) => {}
        Err(error) => {
            if let Ok(mut view) = run.view.lock() {
                view.event(format!(
                    "心跳复核暂未完成 · {}",
                    workspace::redact(&error, 240)
                ));
            }
        }
    }
}

fn heartbeat_delay(run: &Arc<Run>) -> Option<Duration> {
    let base = crate::live::report_interval()?;
    let snapshot = run.snapshot();
    let complexity = snapshot.cells.len() + run.spec.stages.len();
    let seconds = if complexity <= 4 {
        (base.as_secs() / 2).max(60)
    } else if complexity >= 10 {
        (base.as_secs() * 2).min(900)
    } else {
        base.as_secs()
    };
    Some(Duration::from_secs(seconds.max(30)))
}

async fn one_stage(run: &Arc<Run>, stage: usize, reason: &str) -> Res<Option<String>> {
    // Recheck the explicit read/write set before every stage. This prevents a
    // later stage from being dispatched after a prerequisite disappeared or
    // changed while the user was reviewing/adding guidance.
    let cells = run.snapshot().cells;
    let tasks = cells.iter().map(|cell| cell.task.clone()).collect::<Vec<_>>();
    let states = cells.iter().map(|cell| cell.state.clone()).collect::<Vec<_>>();
    let preconditions = run
        .work
        .lock()
        .unwrap()
        .preflight_stage(&tasks, Some(stage), Some(&states));
    let problem = preconditions.iter().find(|item| item.status != "passed").map(|item| {
        (item.status.clone(), item.task, item.path.clone(), item.evidence.clone())
    });
    if let Some((problem_status, problem_task, problem_path, problem_evidence)) = problem {
        let mut view = run.view.lock().unwrap();
        view.preconditions = preconditions;
        view.event(format!(
            "关键前置检查{} · 暂停派发任务 #{} · {}",
            if problem_status == "unknown" { "未知" } else { "未通过" },
            problem_task,
            problem_path
        ));
        return Err(format!("关键前置检查未通过，已阻断后续派发 · {problem_evidence}"));
    }
    run.view.lock().unwrap().preconditions = preconditions;
    let order = super::order::queue(&run.spec, &run.view.lock().unwrap().cells, stage);
    let mut workers = JoinSet::new();
    let mut active = HashSet::new();
    let mut error = None;
    let mut rejected = vec![];
    let mut guidance = reason.to_owned();
    let mut next_report = heartbeat_delay(run).map(|interval| Instant::now() + interval);
    let mut heartbeat = None;
    loop {
        if let Some(due) = next_report {
            if Instant::now() >= due
                && !active.is_empty()
                && heartbeat
                    .as_ref()
                    .is_none_or(|task: &tokio::task::JoinHandle<()>| task.is_finished())
            {
                let child = run.clone();
                let snapshot = active.clone();
                heartbeat = Some(tokio::spawn(async move {
                    heartbeat_review(&child, &snapshot).await;
                }));
                next_report = heartbeat_delay(run).map(|interval| Instant::now() + interval);
            }
        }
        if run.halted() {
            error = Some("已取消".to_owned());
        }
        let mut waited = false;
        if error.is_none()
            && rejected.is_empty()
            && !run.pause.load(std::sync::atomic::Ordering::Acquire)
        {
            let mut v = run.view.lock().unwrap();
            let finished = v
                .cells
                .iter()
                .map(|c| matches!(c.state.as_str(), "done" | "skipped"))
                .collect::<Vec<_>>();
            for item in &order {
                let idx = item.index;
                let c = &mut v.cells[idx];
                if !matches!(c.state.as_str(), "pending" | "queued") {
                    continue;
                }
                c.state = "queued".into();
                waited = true;
                let wait_for = c
                    .task
                    .after
                    .iter()
                    .filter(|n| !finished[**n - 1])
                    .map(|n| format!("#{n}"))
                    .collect::<Vec<_>>();
                if !wait_for.is_empty() {
                    c.note = format!("等待依赖 {}", wait_for.join("、"));
                    continue;
                }
                if let Some(prev) = item.wait.filter(|i| !finished[*i]) {
                    c.note = format!("按成员顺序等待任务 #{}", prev + 1);
                    continue;
                }
                if active.len() >= run.spec.parallel {
                    c.note = "等待项目并发空位".into();
                    continue;
                }
                let m = run.spec.member(c.task.model)?;
                match limits::job(&m.route, run.spec.account_limit, &run.spec.root, &c.task) {
                    Err(e) => c.note = e,
                    Ok(lease) => {
                        c.state = "busy".into();
                        c.started = now();
                        c.note.clear();
                        c.attempt += 1;
                        let number = c.task.model;
                        let injected = std::mem::take(&mut *run.guidance.lock().unwrap());
                        if !injected.is_empty() {
                            let mut ids = Vec::new();
                            for (id, text) in injected {
                                if !id.is_empty() { ids.push(id); }
                                guidance.push_str("\n\n主控追加指导：\n");
                                guidance.push_str(&text);
                            }
                            Run::adopt(&mut v, &ids);
                        }
                        v.event(format!(
                            "派发 #{} · 第 {} 位 · {}",
                            idx + 1,
                            number,
                            m.label
                        ));
                        let child = run.clone();
                        let feedback = guidance.clone();
                        active.insert(idx);
                        workers.spawn(async move {
                            let _guard = lease;
                            (idx, work(child, idx, feedback).await)
                        });
                    }
                }
            }
            v.peak = v.peak.max(active.len());
            if active.is_empty() && !waited {
                break;
            }
        }
        if workers.is_empty() {
            if error.is_some() || !rejected.is_empty() {
                break;
            }
            sleep(Duration::from_millis(140)).await;
            continue;
        }
        if let Ok(Some(join)) =
            tokio::time::timeout(Duration::from_millis(140), workers.join_next()).await
        {
            let (idx, result) = join.map_err(|_| "子任务异常结束")?;
            active.remove(&idx);
            match result {
                Ok(true) => (),
                Ok(false) => rejected.push(run.snapshot().cells[idx].output.clone()),
                Err(e) => {
                    let mut v = run.view.lock().unwrap();
                    let c = &mut v.cells[idx];
                    c.state = if run.halted() { "cancelled" } else { "failed" }.into();
                    c.ended = now();
                    c.note = if incomplete_handoff_error(&e) {
                        // Keep the blocking reason visible to the coordinator
                        // so it cannot be mistaken for a recoverable worker
                        // validation failure.
                        workspace::redact_full(&e)
                    } else {
                        workspace::redact(&e, 400)
                    };
                    let note = c.note.clone();
                    c.responses.push(AgentResponse {
                        time: now(),
                        attempt: c.attempt,
                        model: run
                            .spec
                            .member(c.task.model)
                            .map(|m| m.route.model.clone())
                            .unwrap_or_default(),
                        evidence: None,
                        kind: "runtime".into(),
                        text: note.clone(),
                        accepted: false,
                    });
                    if error.is_none() {
                        error = Some(format!("{} · {}", c.task.title, note))
                    }
                }
            }
        }
    }
    if let Some(task) = heartbeat {
        let _ = task.await;
    }
    if let Some(e) = error {
        return Err(e);
    }
    Ok((!rejected.is_empty()).then(|| rejected.join("\n")))
}

async fn test(run: &Arc<Run>, stage: usize) -> Res<Proof> {
    let cmd = checks::command_label(&run.spec.test).ok_or("未知的测试方式")?;
    loop {
        run.ready().await?;
        let mut v = run.view.lock().unwrap();
        if v.status == "paused" {
            continue;
        }
        run.checkpoint()?;
        if run.spec.test != "static" {
            v.set("testApproval", format!("需要确认测试 · {cmd}"));
        }
        break;
    }
    while run.view.lock().unwrap().status == "testApproval" {
        run.checkpoint()?;
        sleep(Duration::from_millis(150)).await;
    }
    run.ready().await?;
    let sent = run.snapshot();
    let round = sent.tests.iter().filter(|p| p.stage == stage && p.evidence.run_id == sent.id).count() + 1;
    let r = run.clone();
    let mut proof = tokio::task::spawn_blocking(move || -> Res<Proof> {
        let m = checks::material(&r.spec, &r.work.lock().unwrap(), &r.stop)?;
        Ok(checks::run(&r.spec.test, stage, round, m, r.stop.clone()))
    })
    .await
    .map_err(|_| "测试进程异常")??;
    run.checkpoint()?;
    let mut v = run.view.lock().unwrap();
    proof.evidence = Stamp {
        evidence_id: uuid::Uuid::new_v4().to_string(), run_id: sent.id.clone(),
        task_id: format!("host-test-{stage}"), actor: "host".into(), attempt: round,
        spec_version: sent.spec_version.clone(), snapshot_id: sent.snapshot_id.clone(),
        input_id: proof.material_id.clone(), accepted: proof.ok, ..Default::default()
    };
    proof.current = v.id == sent.id && sent.snapshot_id == v.snapshot_id
        && sent.spec_version == v.spec_version && v.stage == stage && !v.terminal();
    if !proof.current {
        v.tests.push(proof);
        return Err("测试期间候选已变化，结果仅保留在历史记录中".into());
    }
    for old in v.tests.iter_mut().filter(|p| p.stage == stage) { old.current = false; }
    v.event(format!(
        "{} · 第 {} 次检查{}",
        cmd,
        round,
        if proof.ok { "通过" } else { "失败" }
    ));
    v.after_test.clear();
    v.tests.push(proof.clone());
    Ok(proof)
}
async fn review_failure(run: &Arc<Run>, stage: usize, failure: &str) -> String {
    let snapshot = run.snapshot();
    let failed = snapshot
        .cells
        .iter()
        .enumerate()
        .filter(|(_, cell)| cell.state == "failed")
        .map(|(i, cell)| format!("#{} {}：{}", i + 1, cell.task.title, cell.note))
        .collect::<Vec<_>>()
        .join("\n");
    let prompt = format!(
        "子 Agent 在第 {stage} 阶段执行失败。请作为主控分析失败原因，给出可验证的修订方案，明确后续任务需要读取、修改或改派的内容。不要声称已经完成，不要输出隐藏思维过程。失败摘要：{}\n失败任务：{}",
        failure,
        if failed.is_empty() { "未能取得任务详情" } else { &failed }
    );
    let Ok(lead) = run.spec.member(run.spec.main) else {
        return prompt;
    };
    match ask(run, 0, run.spec.main, &prompt).await {
        Ok(answer) if !answer.trim().is_empty() => {
            if let Ok(mut view) = run.view.lock() {
                view.conversation.push(ConversationTurn {
                    message_id: String::new(),
                    time: now(),
                    role: "assistant".into(),
                    text: answer.clone(),
                    model: lead.route.model.clone(),
                    agent: lead.label.clone(),
                });
                view.event("主控已分析子任务失败并生成修订指导");
            }
            run.guidance.lock().unwrap().push((String::new(), answer.clone()));
            answer
        }
        Ok(_) => "主控未返回额外指导，请根据失败摘要重新规划。".into(),
        Err(error) => {
            if let Ok(mut view) = run.view.lock() {
                view.event(format!(
                    "主控失败复核未完成 · {}",
                    workspace::redact(&error, 240)
                ));
            }
            format!(
                "主控暂未完成复核，请根据失败摘要继续修订：{}",
                failure
            )
        }
    }
}

pub async fn execute(run: Arc<Run>) -> Res<()> {
    let mut stage = run
        .snapshot()
        .cells
        .iter()
        .filter(|c| !matches!(c.state.as_str(), "done" | "skipped"))
        .map(|c| c.task.stage)
        .min()
        .unwrap_or(1);
    let mut diagnostic_failed = false;
    let mut feedback = String::new();
    while stage <= run.spec.stages.len() {
        run.ready().await?;
        let phase = run.spec.stage(stage)?;
        {
            let mut v = run.view.lock().unwrap();
            v.stage = stage;
            v.message = format!("第 {stage} 阶段 · {}", phase.title);
            v.event(format!("开始 · {}", phase.title));
        }
        let mut reject = None;
        if phase.kind == Kind::Test {
            let proof = test(&run, stage).await?;
            if !proof.ok && run.spec.report_on_failure {
                diagnostic_failed = true;
                run.view
                    .lock()
                    .unwrap()
                    .event("检查未通过，继续只读诊断并汇总报告");
            } else if !proof.ok {
                reject = Some(format!("测试未通过。{}", proof.text))
            }
        }
        match one_stage(&run, stage, &feedback).await {
            Ok(Some(issues)) => reject = Some(issues),
            Ok(None) => {}
            Err(error) => {
                if incomplete_handoff_error(&error) {
                    if let Ok(mut v) = run.view.lock() {
                        v.event("Agent 消息未完整交接，已阻断后续重试、回退和主控接管");
                    }
                    return Err(format!(
                        "Agent 消息未完整交接，已阻断后续重试、回退和主控接管 · {error}"
                    ).into());
                }
                // Keep the complete failure evidence for the lead. The next
                // prompt enforces the provider budget and blocks explicitly
                // if the evidence cannot fit.
                let summary = format!("子任务执行失败：{}", workspace::redact_full(&error));
                if let Ok(mut v) = run.view.lock() {
                    v.conversation.push(ConversationTurn {
                        message_id: String::new(),
                        time: now(),
                        role: "member".into(),
                        text: summary.clone(),
                        model: String::new(),
                        agent: "执行成员".into(),
                    });
                    v.event("子任务失败，已返还主控分析");
                }
                let guidance = review_failure(&run, stage, &summary).await;
                reject = Some(format!(
                    "{}\n主控修订指导：{}",
                    summary,
                    guidance
                ));
            }
        }
        run.checkpoint()?;
        let changes = run.work.lock().unwrap().list();
        let mut v = run.view.lock().unwrap();
        v.changes = changes;
        if let Some(issues) = reject {
            for proof in &mut v.tests { proof.current = false; }
            let first = v
                .cells
                .iter()
                .filter(|c| c.task.stage < stage && !c.task.writes.is_empty())
                .map(|c| c.task.stage)
                .min();
            // A rejected acceptance or a worker error is always recoverable.
            // The repair checkbox controls the prompt wording, while the
            // execution engine must still produce a result. If a workflow has
            // no earlier write stage, retry the current stage instead.
            let restart = first.unwrap_or(stage);
            if v.rollback_count < run.spec.max_rollback {
                let next_round = v.rollback_count + 1;
                let repair_hint = if run.spec.repair {
                    "按项目设置执行自动修订"
                } else {
                    "项目未勾选自动修订，但为保证本轮产出，仍由主控安排必要修订"
                };
                feedback=format!("这是第 {} 次修订（{}）。保留已通过的部分，修复以下问题，重新提交你的全部授权文件。{}", next_round, repair_hint, issues);
                v.event(format!(
                    "验收退回，开始第 {} 次修订 · {}",
                    next_round,
                    clip(&issues, 500)
                ));
                v.rollback_count += 1;
                v.round = v.rollback_count;
                for c in v
                    .cells
                    .iter_mut()
                    .filter(|c| c.task.stage >= restart && c.task.enabled)
                {
                    c.state = "pending".into();
                    c.evidence = None;
                    c.output.clear();
                    c.note.clear();
                    c.started = 0;
                    c.ended = 0;
                }
                stage = restart;
                continue;
            }
            // A workflow must still produce a result after the rollback budget
            // is exhausted. Route all unfinished work to the fixed primary
            // member and continue from the failed stage instead of silently
            // ending with an empty delivery.
            if v.rollback_count >= run.spec.max_rollback && !v.main_takeover {
                v.main_takeover = true;
                for c in v
                    .cells
                    .iter_mut()
                    .filter(|c| c.task.stage >= restart && c.task.enabled)
                {
                    c.task.model = run.spec.main;
                    if !matches!(c.state.as_str(), "done") {
                        c.state = "pending".into();
                        c.note.clear();
                        c.started = 0;
                        c.ended = 0;
                    }
                }
                v.event(format!(
                    "已达到最大回退次数 {}，后续任务交给主控继续执行",
                    run.spec.max_rollback
                ));
                feedback = format!(
                    "已达到最大回退次数 {}。请由主控直接完成后续任务并给出可交付结果。保留已完成内容，修复当前问题或明确记录限制。{}",
                    run.spec.max_rollback,
                    issues
                );
                stage = restart;
                continue;
            }
            if v.main_takeover {
                // The primary has had the final attempt. Keep its public
                // response and advance the workflow with an explicit partial
                // delivery instead of looping or returning an empty result.
                for c in v.cells.iter_mut().filter(|c| c.task.stage == stage) {
                    if !matches!(c.state.as_str(), "done" | "skipped") {
                        if phase.kind == Kind::Review {
                            c.state = "unverified".into();
                            c.note = "主控接管后未满足独立审查条件".into();
                        } else {
                            c.state = "done".into();
                            c.note = "主控接管后保留公开结果".into();
                        }
                    }
                }
                v.summary = format!(
                    "主控已完成最终接管尝试。当前阶段保留公开答复，但独立审查未验证，仍有验收限制：{}",
                    issues
                );
                v.event("主控最终接管后仍有未通过项，独立审查标记为未验证并继续交付说明");
                stage += 1;
                continue;
            }
            // This branch is retained as a defensive fallback. It records the
            // issue as a public result and keeps the run deliverable instead of
            // exposing an unrecoverable `failed` task to the user.
            for c in v.cells.iter_mut().filter(|c| c.task.stage == stage) {
                if !matches!(c.state.as_str(), "done" | "skipped") {
                    if phase.kind == Kind::Review {
                        c.state = "unverified".into();
                        c.note = "主控接管后未满足独立审查条件".into();
                    } else {
                        c.state = "done".into();
                        c.note = "主控已接管并保留验收限制".into();
                    }
                }
            }
            v.summary = format!("验收限制已交由主控处理：{}", issues);
            v.event("主控接管后保留可交付结果");
            stage += 1;
            continue;
        }
        stage += 1;
    }
    run.ready().await?;
    let has_changes = {
        let mut v = run.view.lock().unwrap();
        run.checkpoint()?;
        v.summary = v.cells.last().map(|c| c.output.clone()).unwrap_or_default();
        if v.cells.iter().any(|cell| cell.state == "unverified") {
            v.summary = format!("独立审查未验证，不能视为独立通过。{}", v.summary);
            v.event("工作流完成，但独立审查明确标记为未验证");
        }
        if diagnostic_failed {
            v.set("preview", "检查未通过，已汇总诊断报告，未写入源目录");
        }
        v.blockers = evidence::blockers(&run.spec, &v);
        if !v.changes.is_empty() {
            v.set("preview", "执行完成，请核对文件差异和验收证据");
            true
        } else {
            false
        }
    };
    if !has_changes {
        run.finish("done", if diagnostic_failed { "诊断报告已完成，没有文件变更" } else { "工作流已完成，没有文件变更" })
    } else if diagnostic_failed {
        run.finish("done", "诊断报告已完成，文件仍待用户确认")
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{incomplete_handoff_error, independent_review, legacy_incomplete_context};

    #[test]
    fn incomplete_handoff_markers_stop_retry_and_takeover() {
        for error in [
            "Agent 间完整消息超过单次上下文上限，已阻断本阶段",
            "Agent 原始答复无法完整保存和传递",
            "Agent 公开答复为 5001 个字符，超过本 Agent 的 5000 字符上限",
            "主控公开答复超过配置的 5000 字符上限",
            "Antigravity 输出超过传输上限，未完整接收",
            "回复被截断",
            "客户端未返回完整的最终答复",
            "供应商回复过长，请缩小任务范围",
            "客户端输出过大，已停止本次调用",
            "供应商返回不完整",
            "历史 Agent 公开消息含旧截断标记，无法核验全文，已阻断发送",
        ] {
            assert!(incomplete_handoff_error(error), "{error}");
        }
        assert!(!incomplete_handoff_error("JSON 结构不符合要求"));
        assert!(legacy_incomplete_context("旧记录…（已截断）"));
        assert!(!legacy_incomplete_context("完整公开记录"));
    }

    #[test]
    fn main_takeover_cannot_be_recorded_as_an_independent_review() {
        assert!(independent_review(true, false, 1, 1));
        assert!(independent_review(true, true, 2, 1));
        assert!(!independent_review(true, true, 1, 1));
        assert!(independent_review(false, true, 1, 1));
    }
}
