use super::{checks, limits, plan, types::*, worker, workspace, Run};
use crate::{routes, workbuddy::Message};
use std::{
    collections::HashSet,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{task::JoinSet, time::sleep};

async fn ask(run: &Run, slot: usize, member: usize, text: &str) -> Res<String> {
    run.ready().await?;
    let route = run.spec.member(member)?.route.clone();
    let route_model = route.model.clone();
    let agent_label = run.spec.member(member)?.label.clone();
    let context_key = Run::context_key(run.spec.member(member)?);
    {
        let mut view = run.view.lock().unwrap();
        if view.calls >= 64 {
            return Err("达到本轮 64 次调用上限，已停止。".into());
        }
        view.calls += 1;
    }
    let prior = run.agent_context(&context_key);
    let messages = if prior.trim().is_empty() {
        vec![Message {
            role: "user".into(),
            content: text.to_owned(),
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
                content: text.to_owned(),
            },
        ]
    };
    let live = run.live.slot(slot);
    live.begin(slot);
    let reply = routes::infer(route, messages, run.stop.clone(), live.clone()).await;
    live.finish(&reply);
    run.checkpoint()?;
    if let Ok(answer) = &reply {
        run.remember_agent_turn(
            &context_key,
            &agent_label,
            "assistant",
            &route_model,
            answer,
        );
    }
    reply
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
    let context = worker::context(&run.spec, task, &run.work.lock().unwrap(), &view, &feedback)?;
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
            let budget = 19800usize
                .saturating_sub(note.chars().count() + worker::REVIEW_RESPONSE.chars().count());
            format!("{}\n{note}", clip(&context, budget))
        };
        // Keep the review decision after all untrusted task data and excerpts,
        // even when a long-file supplement was added to this request.
        if review {
            msg.push_str(worker::REVIEW_RESPONSE);
        }
        let raw = ask(&run, idx + 1, task.model, &msg).await?;
        run.live.slot(idx + 1).note("核对任务交付格式与授权范围");
        let result = worker::decode(&run.spec, task, &run.work.lock().unwrap(), &raw);
        match result {
            Ok(worker::Outcome::Read(text)) => {
                run.live.slot(idx + 1).note("补读已授权文件");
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
                let updated = {
                    let mut ws = run.work.lock().unwrap();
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
                let mut v = run.view.lock().unwrap();
                // Another independent task can finish between staging and taking
                // the view mutex. Refresh the UI from the canonical overlay.
                v.changes = run.work.lock().unwrap().list();
                if !v.tests.is_empty() {
                    for path in updated {
                        if !v.after_test.contains(&path) {
                            v.after_test.push(path);
                        }
                    }
                }
                let c = &mut v.cells[idx];
                c.state = if product.accepted { "done" } else { "rejected" }.into();
                c.note = String::new();
                c.ended = now();
                run.live.slot(idx + 1).note(if product.accepted {
                    "已核对任务结果"
                } else {
                    "审查退回"
                });
                c.output = product.summary;
                c.actual = member.route.model.clone();
                c.responses.push(AgentResponse {
                    time: now(),
                    attempt: c.attempt,
                    model: member.route.model.clone(),
                    kind: "reply".into(),
                    text: clip(&c.output, 12000),
                    accepted: product.accepted,
                });
                v.event(format!(
                    "{} · {} {}",
                    member.label,
                    task.title,
                    if product.accepted {
                        "已完成"
                    } else {
                        "已退回"
                    }
                ));
                return Ok(product.accepted);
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
                time: now(),
                role: "member".into(),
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
                time: now(),
                role: "assistant".into(),
                text: answer.clone(),
                model: lead.route.model.clone(),
                agent: lead.label.clone(),
            });
            view.event("主控已完成心跳复核，指导将用于后续派发");
            drop(view);
            run.guidance.lock().unwrap().push(answer);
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
        let injected = run.take_guidance();
        if !injected.is_empty() {
            let addition = injected
                .into_iter()
                .map(|text| clip(&text, 5000))
                .collect::<Vec<_>>()
                .join("\n\n");
            guidance = if guidance.trim().is_empty() {
                addition
            } else {
                format!("{guidance}\n\n用户在执行中追加的主控指导：\n{addition}")
            };
            run.view
                .lock()
                .unwrap()
                .event("主控追加指导已应用到后续派发");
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
                .map(|c| c.state == "done")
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
                    c.note = workspace::redact(&e, 400);
                    let note = c.note.clone();
                    c.responses.push(AgentResponse {
                        time: now(),
                        attempt: c.attempt,
                        model: run
                            .spec
                            .member(c.task.model)
                            .map(|m| m.route.model.clone())
                            .unwrap_or_default(),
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
    let round = run.snapshot().round + 1;
    let r = run.clone();
    let proof = tokio::task::spawn_blocking(move || -> Res<Proof> {
        let m = checks::material(&r.spec, &r.work.lock().unwrap(), &r.stop)?;
        Ok(checks::run(&r.spec.test, stage, round, m, r.stop.clone()))
    })
    .await
    .map_err(|_| "测试进程异常")??;
    run.checkpoint()?;
    let mut v = run.view.lock().unwrap();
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
    let mut stage = run
        .snapshot()
        .cells
        .iter()
        .filter(|c| c.state != "done")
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
        if let Some(issues) = one_stage(&run, stage, &feedback).await? {
            reject = Some(issues)
        }
        run.checkpoint()?;
        let changes = run.work.lock().unwrap().list();
        let mut v = run.view.lock().unwrap();
        v.changes = changes;
        if let Some(issues) = reject {
            let first = v
                .cells
                .iter()
                .filter(|c| c.task.stage < stage && !c.task.writes.is_empty())
                .map(|c| c.task.stage)
                .min();
            if let Some(restart) =
                first.filter(|_| run.spec.repair && v.rollback_count < run.spec.max_rollback)
            {
                let next_round = v.rollback_count + 1;
                feedback=format!("这是第 {} 次修订。保留已通过的部分，修复以下问题，重新提交你的全部授权文件。{}", next_round, clip(&issues,1100));
                v.event(format!(
                    "验收退回，开始第 {} 次修订 · {}",
                    next_round,
                    clip(&issues, 500)
                ));
                v.rollback_count += 1;
                v.round = v.rollback_count;
                for c in v.cells.iter_mut().filter(|c| c.task.stage >= restart) {
                    c.state = "pending".into();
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
            if run.spec.repair && v.rollback_count >= run.spec.max_rollback && !v.main_takeover {
                v.main_takeover = true;
                for c in v.cells.iter_mut().filter(|c| c.task.stage >= stage) {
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
                    clip(&issues, 1100)
                );
                continue;
            }
            if v.main_takeover {
                // The primary has had the final attempt. Keep its public
                // response and advance the workflow with an explicit partial
                // delivery instead of looping or returning an empty result.
                for c in v.cells.iter_mut().filter(|c| c.task.stage == stage) {
                    if c.state == "rejected" {
                        c.state = "done".into();
                    }
                }
                v.summary = format!(
                    "主控已完成最终接管尝试。当前阶段保留公开答复，但仍有验收限制：{}",
                    clip(&issues, 1100)
                );
                v.event("主控最终接管后仍有未通过项，保留结果并继续交付说明");
                stage += 1;
                continue;
            }
            return Err(format!("验收未通过，未应用文件 · {issues}"));
        }
        stage += 1;
    }
    run.ready().await?;
    let has_changes = {
        let mut v = run.view.lock().unwrap();
        run.checkpoint()?;
        v.summary = v.cells.last().map(|c| c.output.clone()).unwrap_or_default();
        if diagnostic_failed {
            return Err("测试未通过，已汇总诊断报告，未应用文件".into());
        }
        if !v.changes.is_empty() {
            v.set("preview", "执行完成，请核对文件差异和验收证据");
            true
        } else {
            false
        }
    };
    if !has_changes {
        run.finish("done", "工作流已完成，没有文件变更")
    }
    Ok(())
}
