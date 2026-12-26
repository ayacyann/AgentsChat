use super::{checks, evidence, limits, plan, repair, review, types::*, worker, workspace, Run};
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
    // A review starts with the approved criteria, complete current handoff
    // and host evidence. An author's trial history is not a review input.
    let isolated = slot > 0 && run.view.lock().unwrap().cells.get(slot-1)
        .is_some_and(|c|run.spec.stage(c.task.stage).is_ok_and(|s|s.kind==Kind::Review));
    let prior = if isolated { String::new() } else {
        run.agent_context_for_request(&context_key, &constrained_text)
    };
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
    if review {
        let (independent,_) = review::identity(&run.spec,&view,task)?;
        if !independent {
            run.view.lock().unwrap().event(format!("{} 参与过交付，本次仅为自检", member.label));
        }
    }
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
                let report = product.review.map(|r|review::assess(&run.spec,&v,task,r)).transpose()?;
                let independent = report.as_ref().is_none_or(|r|r.independent);
                let blocked = report.as_ref().is_some_and(|r|r.blocker.is_some());
                let accepted = product.accepted && !blocked;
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
                review::contributed(&mut v,task,&stamp,&updated);
                if v.tests.iter().any(|p| p.evidence.run_id == v.id) {
                    for path in updated {
                        if !v.after_test.contains(&path) {
                            v.after_test.push(path);
                        }
                    }
                }
                let c = &mut v.cells[idx];
                c.review = report;
                c.state = if accepted {
                    "done"
                } else if blocked {
                    "unverified"
                } else {
                    "rejected"
                }.into();
                c.note = if blocked {
                    "审查条件或证据尚未满足".into()
                } else if review && !independent {
                    "仅自检，作者参与了当前交付".into()
                } else {
                    String::new()
                };
                c.ended = now();
                run.live.slot(idx + 1).note(if accepted && !independent {
                    "仅自检"
                } else if accepted {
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
                    if accepted && !independent {
                        "已自检，未独立通过"
                    } else if accepted {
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
            Err(e) if incomplete_handoff_error(&e) || permission_failure(&e) => return Err(e),
            Err(e) if corrections < retries => {
                run.view.lock().unwrap().cells[idx].corrections += 1;
                corrections += 1;
                note = if review {
                    format!("宿主未接受上轮回复（{e}）。请根据上述证据重新做决定。按末尾协议填写 decision，旧版可用 approved。不能只在 summary 文本内写通过或退回。")
                } else {
                    format!("前一份输出未通过宿主校验 · {e}。请严格遵循协议重新输出完整 JSON，不要添加其它字段。")
                };
                run.view
                    .lock()
                    .unwrap()
                    .event(format!("{} 重新提交结构化结果 · {e}", member.label));
            }
            Err(e) => return Err(format!("结构化交付未通过 · {e}")),
        }
    }
}

fn permission_failure(error: &str) -> bool {
    ["未授权","超出权限","只允许修改","疑似含有凭据","补读路径","前置检查","未获授权"]
        .iter().any(|marker| error.contains(marker))
}

fn worker_failure(error: &str) -> FailureKind {
    if incomplete_handoff_error(error) { FailureKind::Handoff }
    else if permission_failure(error) { FailureKind::Permission }
    else if error.starts_with("结构化交付未通过") { FailureKind::Protocol }
    else { FailureKind::Unknown }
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

async fn one_stage(run: &Arc<Run>, stage: usize, reason: &str) -> Res<Vec<Failure>> {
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
    let mut issues = Vec::new();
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
        if run.halted() && workers.is_empty() { run.checkpoint()?; }
        let mut waited = false;
        if !run.halted() && issues.is_empty()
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
                        repair::count_dispatch(&mut v, idx);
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
            if run.halted() || !issues.is_empty() {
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
                Ok(false) => issues.push(Failure::review(&run.snapshot(),idx)),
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
                    issues.push(Failure::worker(&v,idx,worker_failure(&e),&note));
                }
            }
        }
    }
    if let Some(task) = heartbeat {
        let _ = task.await;
    }
    run.checkpoint()?;
    Ok(issues)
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
    let requested = review::requested_cases(&sent,&r.work.lock().unwrap(),stage);
    let mut proof = tokio::task::spawn_blocking(move || -> Res<Proof> {
        let mut m = checks::material(&r.spec, &r.work.lock().unwrap(), &r.stop)?;
        m.requested = requested;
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
pub async fn execute(run: Arc<Run>) -> Res<()> {
    loop {
        run.ready().await?;
        let (stage,feedback) = {
            let mut v = run.view.lock().unwrap();
            let Some(stage) = v.cells.iter()
                .filter(|c| c.task.enabled && matches!(c.state.as_str(),"pending"|"queued"))
                .map(|c|c.task.stage).min() else { break; };
            v.stage = stage;
            let phase = run.spec.stage(stage)?;
            v.message = format!("第 {stage} 阶段 · {}", phase.title);
            v.event(format!("开始 · {}",phase.title));
            (stage,v.repair_feedback.clone())
        };
        let mut issues = Vec::new();
        let mut interpret = true;
        if run.spec.stage(stage)?.kind == Kind::Test {
            match test(&run,stage).await {
                Ok(proof) if !proof.ok && !run.spec.report_on_failure =>
                    issues.push(Failure::host_test(&run.snapshot(),&proof)),
                Ok(proof) if !proof.ok =>
                    run.view.lock().unwrap().event("检查未通过，继续只读诊断并汇总报告"),
                Ok(_) => (),
                Err(e) => {
                    run.checkpoint()?;
                    issues.push(Failure::new(&run.snapshot(),FailureKind::TestEvidence,&e));
                    interpret = false;
                }
            }
        }
        if interpret {
            match one_stage(&run,stage,&feedback).await {
                Ok(failures) => issues.extend(failures),
                Err(e) => {
                    run.checkpoint()?;
                    issues.push(Failure::new(&run.snapshot(),worker_failure(&e),&e));
                }
            }
        }
        run.ready().await?;
        if issues.is_empty() { continue; }
        // No worker, account or file lease is retained while awaiting input.
        let mut v = run.view.lock().unwrap();
        run.checkpoint()?;
        repair::hold(&run.spec,&mut v,issues);
        if !repair::automatic(&run.spec,&v) { return Ok(()); }
        if let Err(reason) = repair::prepare(&run,&mut v,"auto",&[]) {
            let issue = Failure::new(&v,FailureKind::Permission,&reason);
            v.failures.push(issue);
            v.resolution_actions.clear();
            v.set("needsAction",reason);
            return Ok(());
        }
    }
    run.ready().await?;
    let mut v = run.view.lock().unwrap();
    run.checkpoint()?;
    v.summary = v.cells.iter().rev().find(|c| c.task.enabled)
        .map(|c|c.output.clone()).unwrap_or_default();
    if v.cells.iter().any(|c|c.review.as_ref().is_some_and(|r|!r.independent)) {
        v.summary = format!("本轮包含作者自检，未计作独立审查。\n{}",v.summary);
    }
    let missing = review::missing(&v);
    if !missing.is_empty() {
        let issue = Failure::new(&v,FailureKind::Counterexample,&format!("缺少必测反例 · {}",missing.join("、")));
        repair::hold(&run.spec,&mut v,vec![issue]);
        return Ok(());
    }
    v.blockers = evidence::blockers(&run.spec,&v);
    let diagnostic_failed = run.spec.report_on_failure && v.tests.iter().any(|p|p.current && !p.ok);
    if !v.blockers.is_empty() && !diagnostic_failed {
        let issue = Failure::new(&v,FailureKind::Clarify,&v.blockers.join("、"));
        repair::hold(&run.spec,&mut v,vec![issue]);
    } else if !v.changes.is_empty() {
        v.set("preview", "执行完成，请核对文件差异和验收证据");
    } else {
        drop(v);
        run.finish("done", if diagnostic_failed {
            "诊断报告已完成，检查未通过，没有文件变更"
        } else { "工作流已完成，没有文件变更" });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{incomplete_handoff_error, legacy_incomplete_context};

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

}
