use super::{checks, editing, evidence, limits, plan, pulse, repair, review, types::*, worker, workspace, Run};
use super::context::{Prompt, Reply, TOO_SMALL};
use std::{
    collections::HashSet,
    sync::Arc,
    time::Duration,
};
use tokio::{task::JoinSet, time::sleep};

// Never pass on an incomplete reply. Only a definite bad receipt may be
// repaired from the original authorized inputs, with fresh integrity checks.
fn incomplete_handoff_error(error: &str) -> bool {
    [
        "完整消息超过单次上下文上限",
        TOO_SMALL,
        super::context::segments::INCOMPLETE,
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
        "{text}\n\n【答复长度建议】公开答复建议最多 {response_limit} 个 Unicode 字符，不是 token。优先完整交付并遵守用户格式，必要时可超出建议值，不得截断或用摘要冒充全文。"
    )
}

pub(super) async fn ask(run: &Run, slot: usize, member: usize, purpose: &str, mut request: Prompt) -> Res<Reply> {
    run.ready().await?;
    let route = run.spec.member(member)?.route.clone();
    let route_model = route.model.clone();
    let agent_label = run.spec.member(member)?.label.clone();
    let response_limit = run.spec.member(member)?.response_limit;
    request.text.push_str(&constrained_agent_request("", response_limit));
    let context_key = Run::context_key(run.spec.member(member)?);
    let targets: Vec<_> = slot.checked_sub(1).into_iter().collect();
    // A review starts with the approved criteria, complete current handoff
    // and host evidence. An author's trial history is not a review input.
    let (isolated, module) = {
        let view = run.view.lock().unwrap();
        targets.first().and_then(|i| view.cells.get(*i)).map(|c| (
            run.spec.stage(c.task.stage).is_ok_and(|s|s.kind==Kind::Review),
            c.task.module.as_ref().map(|m|m.name.clone())
        )).unwrap_or_default()
    };
    let prior = if isolated { String::new() } else {
        run.agent_context_for_request(&context_key, &request.protected_text(), module.as_deref())
    };
    if legacy_incomplete_context(&prior) {
        run.rejected(member, &targets, purpose);
        return Err("历史 Agent 公开消息含旧截断标记，无法核验全文，已阻断发送。请从原始消息重新交接。".into());
    }
    request.history = prior;
    let live = run.live.slot(slot);
    live.begin(slot);
    let (reply, excerpts) = match run.infer(member, &targets, purpose, request, live.clone()).await {
        Ok(Reply { text, excerpts }) => (Ok(text), excerpts),
        Err(error) => (Err(error), Vec::new()),
    };
    live.finish(&reply);
    run.checkpoint()?;
    if let Ok(answer) = &reply {
        // Preserve the complete public turn while removing credential-like
        // lines. Redaction is a privacy boundary, not a length-based clip.
        let safe_answer = workspace::redact_full(answer);
        // Structured planning JSON is consumed by the host and is already
        // represented by the editable plan or the concise public revision
        // message. Do not put the raw object into the provider's future
        // history. This keeps automatic corrections and later re-plans from
        // paying context budget for duplicate machine output.
        // Keep a supplement in its task's public record. Appending this
        // control message to the source history would invalidate an otherwise
        // unchanged extraction and resend the same large documents.
        let supplement = slot != 0 && plan::parse::<serde_json::Value>(answer)
            .is_ok_and(|value| value.get("read").is_some_and(|read| !read.is_null()));
        if !supplement && !matches!(purpose, "plan" | "plan-correction" | "revision") {
            run.remember_agent_turn_at(
                &context_key,
                &agent_label,
                "assistant",
                &route_model,
                &safe_answer,
                now(),
                module.as_deref(),
            );
        }
    }
    reply.map(|text| Reply { text, excerpts })
}

/// Re-plan an unapproved workflow in the same room. The user may challenge a
/// first plan repeatedly. Each revision is still validated locally and remains
/// in the editable `plan` state until the user approves it.
pub async fn revise_plan(run: Arc<Run>, request: &str, expected_version: u32, pictures: crate::pictures::Pictures) -> Res<String> {
    super::deliverable::check_planning(&run.spec)?;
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
    let mut prompt = plan::prompt(&run.spec, &run.work.lock().unwrap());
    let names = super::external::inventory(&run.spec, &run.work.lock().unwrap().root, request);
    if !names.is_empty() { prompt.inventory(&names); }
    prompt.text.push_str(&format!(
        "\n\n这是用户对当前未批准计划的追加要求：{request}\n当前计划如下：\n{existing}\n请重新生成完整 JSON 计划，不能只返回差异。保留仍然合理的任务，修正用户指出的问题。不要执行文件，不要声称已经完成。"
    ));
    prompt.query = format!("{}\n追加要求 {}",run.spec.goal,request);
    prompt.attach(pictures);
    let raw = ask(&run, 0, run.spec.main, "revision", prompt).await?.text;
    let mut tasks = plan::decode(&run.spec, &run.work.lock().unwrap(), &raw)?;
    let cases = review::planning::during_planning(&run, &mut tasks, true).await?;
    let targets = super::deliverable::targets(&run.work.lock().unwrap(), &tasks);
    let count = tasks.len();
    {
        let mut view = run.view.lock().unwrap();
        if view.version != expected_version || run.halted() || view.status != "plan" {
            return Err("计划已在追加消息处理期间发生变化，请刷新后重试".into());
        }
        view.paused_modules.clear();
        view.paused_tasks.clear();
        run.continuation.lock().unwrap().clear();
        view.reusable_task_ids.clear();
        view.rerun_reasons.clear();
        view.case_test = None;
        view.main_takeover = false;
        view.lead_corrections.clear();
        view.rollback_count = 0;
        view.round = 0;
        view.planned_targets = targets;
        view.cells = tasks.into_iter().map(Cell::from).collect();
        view.set(
            "plan",
            format!("主控已根据追加要求重新生成计划，共 {count} 项任务。{cases}"),
        );
    }
    Ok(format!(
        "已根据你的要求重新生成计划，共 {count} 项任务。计划仍处于待批准状态，请核对后再执行。"
    ))
}

pub async fn generate(run: Arc<Run>, pictures: crate::pictures::Pictures) -> Res<()> {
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
    let mut prompt = plan::prompt(spec, &run.work.lock().unwrap());
    prompt.attach(pictures);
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
        let mut msg = prompt.clone();
        msg.text.push_str(&format!("\n{retry}"));
        let purpose = if i == 0 { "plan" } else { "plan-correction" };
        let raw = ask(&run, 0, spec.main, purpose, msg).await?.text;
        run.live.slot(0).note("检查计划、依赖和权限");
        let result = plan::decode(spec, &run.work.lock().unwrap(), &raw);
        match result {
            Ok(mut tasks) => {
                // The original plan and all its corrections share three
                // planning turns. Never start an unbounded repair loop.
                let cases = review::planning::during_planning(&run, &mut tasks, i < 2).await?;
                run.checkpoint()?;
                let targets = super::deliverable::targets(&run.work.lock().unwrap(), &tasks);
                let mut v = run.view.lock().unwrap();
                v.planned_targets = targets;
                v.cells = tasks.into_iter().map(Cell::from).collect();
                v.set("plan", format!("计划已生成。核对模型、依赖和读写范围后开始执行。{cases}"));
                return Ok(());
            }
            Err(e) if i < 2 => {
                // The malformed response is not a public result. Keep this
                // cleanup as a compatibility guard for histories created by
                // older builds before building the correction request. It
                // prevents invalid JSON from consuming the retry budget or
                // making a format error look like a context overflow.
                let key = Run::context_key(spec.member(spec.main)?);
                run.forget_agent_turn(&key, "assistant", &raw);
                retry=format!("上一份计划未通过校验 · {e}。请完整重新规划，所有编号从 1 开始，严格输出 JSON。");
                run.view
                    .lock()
                    .unwrap()
                    .event(format!("主控修订计划 · {e}"));
            }
            Err(e) => {
                let key = Run::context_key(spec.member(spec.main)?);
                run.forget_agent_turn(&key, "assistant", &raw);
                return Err(format!("主控计划未通过校验 · {e}"));
            }
        }
    }
    unreachable!()
}
enum Delivery {
    Done, Rejected, Integration(Failure), Checkpoint(pulse::Event),
}

async fn work(run: Arc<Run>, idx: usize, feedback: String) -> Res<Delivery> {
    let view = run.snapshot();
    let task = &view.cells[idx].task;
    let member = run.spec.member(task.model)?;
    let limited = view.main_takeover
        && task
            .dependencies()
            .any(|n| !matches!(view.cells[*n - 1].state.as_str(), "done" | "skipped"));
    if limited
        && task.dependencies().any(|n| {
            let parent = &view.cells[*n - 1];
            !matches!(parent.state.as_str(), "done" | "skipped")
                && repair::requires_complete_inputs(&view.execution_spec(&run.spec), task, &parent.task)
        })
    {
        return Err("前置检查未完成，禁止执行依赖它的文件或测试操作".into());
    }
    if !task.commands.is_empty() {
        super::local_command::collect(&run, idx).await?;
    }
    let view = if task.commands.is_empty() {
        view
    } else {
        run.snapshot()
    };
    let task = &view.cells[idx].task;
    let initial_purpose = match run.spec.stage(task.stage)?.kind {
        Kind::Review => "review",
        Kind::Summary => "summary",
        _ if view.cells[idx].repairs > 0 => "repair",
        Kind::Test => "test",
        _ => "execute",
    };
    let (mut stamp, batches) = {
        let mut w = run.work.lock().unwrap();
        let stamp = evidence::ticket(&run.spec, &view, &w, idx)?;
        let batches = editing::batches(&run.spec, &view, &mut w, idx, &stamp)?;
        (stamp, batches)
    };
    // A rejected receipt may benefit from smaller packets. An unsent batch
    // must use the normal packet size, even after an earlier bad receipt.
    let reextract = view.cells[idx].repairs > 0 && view.resolved.iter().rev()
        .find(|f| f.tasks.contains(&task.task_id))
        .is_some_and(|f| f.kind == FailureKind::Handoff && super::context::segments::can_reextract(&f.detail));
    if reextract {
        run.view
            .lock()
            .unwrap()
            .event(format!("任务 #{} 缩小分段范围重新提取", idx + 1));
    }
    let context_key = Run::context_key(member);
    run.remember_agent_turn_at(
        &context_key,
        &member.label,
        "user",
        &member.route.model,
        &format!("任务 #{} {} · {}", idx + 1, task.title, task.goal),
        now(),
        task.module.as_ref().map(|m| m.name.as_str()),
    );
    let review = run.spec.stage(task.stage)?.kind == Kind::Review;
    if review {
        let (independent, _) = review::identity(&run.spec, &view, task)?;
        if !independent {
            run.view
                .lock()
                .unwrap()
                .event(format!("{} 参与过交付，本次仅为自检", member.label));
        }
    }
    // A format error already had its inline corrections. A rework or
    // takeover of that task gets one new answer, not another nested loop.
    let exhausted_format = view
        .resolved
        .iter()
        .any(|f| f.kind == FailureKind::Protocol && f.tasks.contains(&task.task_id));
    let retries = if exhausted_format {
        0
    } else if review {
        2
    } else {
        1
    };
    let mut inspections = HashSet::new();
    let mut extra_reads = HashSet::new();
    let mut parts = std::collections::VecDeque::from(batches);
    let mut part_index = 0;
    'parts: while let Some(owned) = parts.pop_front() {
        part_index += 1;
        let part = &owned;
        let mut purpose = initial_purpose;
        let mut corrections = 0;
        let mut note = String::new();
        let split = part.writes != task.writes;
        let last = parts.is_empty();
        let mut context = {
            let w = run.work.lock().unwrap();
            worker::context(&run.spec, part, &w, &view, &feedback)
        }
        .inspect_err(|_| run.rejected(task.model, &[idx], purpose))?;
        if split {
            let summary = run
                .work
                .lock()
                .unwrap()
                .slices
                .get(&task.task_id)
                .map(editing::Progress::handoff)
                .unwrap_or_default();
            let progress = format!(
                "任务 #{} · 分批修改 {}/{} · {}",
                idx + 1,
                part_index,
                part_index + parts.len(),
                part.writes.join("、")
            );
            run.view.lock().unwrap().event(&progress);
            context.text.push_str(&format!("\n{progress}。原任务已由宿主拆分。仅交付本批 writes，其余由其他批次处理。不要重复修改或等待其他批次写盘。\n"));
            if !summary.is_empty() {
                context.material(
                    "上游交付",
                    &format!("已核对的其他批次（仅供参考，未写入）：\n{summary}\n"),
                );
            }
        } else if let Some(notes) = run.view.lock().unwrap().cells[idx].extraction.take() {
            if feedback == view.repair_feedback {
                context.reuse_extraction(&notes);
            }
        }
        if reextract {
            context.rework = view.cells[idx].repairs;
            context.text.push_str("\n前次未能完整交付。优先保留用户要求的具体结果与必要证据，精简重复说明。严格按协议完整闭合，缺失材料须如实指出。\n");
        }
        loop {
            let mut msg = context.clone();
            if !note.is_empty() {
                msg.text.push_str(&format!("\n{note}"));
            }
            // Keep the review decision after all untrusted task data and excerpts,
            // even when a long-file supplement was added to this request.
            if review {
                msg.text.push_str(worker::REVIEW_RESPONSE);
            }
            let reply = ask(&run, idx + 1, task.model, purpose, msg)
                .await
                .inspect_err(|e| {
                    if super::context::segments::final_marks_only(e) {
                        run.view.lock().unwrap().cells[idx].extraction =
                            Some(context.verified_extraction());
                    }
                })?;
            run.live.slot(idx + 1).note("正在整理公开答复");
            let result = worker::decode_reply(
                &run.spec,
                part,
                &run.work.lock().unwrap(),
                &reply.text,
                &reply.excerpts,
            );
            if result.as_ref().is_err_and(|e| {
                e.starts_with("请一次提交 writes")
                    || e.starts_with("edits.find")
                    || e.contains("仅提供了部分原文")
                    || e.starts_with("大文件请使用")
            }) && part.writes.len() > 1
            {
                let mut v = run.view.lock().unwrap();
                let mut ws = run.work.lock().unwrap();
                run.checkpoint()?;
                if !evidence::valid(&run.spec, &v, &ws, idx, &stamp) {
                    return Err("原任务输入已变化，未保留分批结果".into());
                }
                let saved =
                    editing::retain_valid(&run.spec, &v, &mut ws, idx, &stamp, part, &reply)?;
                if !saved.is_empty() {
                    for path in part
                        .writes
                        .iter()
                        .rev()
                        .filter(|path| !saved.contains(path))
                    {
                        parts.push_front(editing::subset(part, vec![path.clone()]));
                    }
                    v.event(format!(
                        "任务 #{} · 已保留 {}，仅补交其余文件",
                        idx + 1,
                        saved.join("、")
                    ));
                    continue 'parts;
                }
            }
            match result {
                Ok(worker::Outcome::Checkpoint(kind, detail)) => {
                    let mut v = run.view.lock().unwrap();
                    run.checkpoint()?;
                    if !evidence::valid(&run.spec, &v, &run.work.lock().unwrap(), idx, &stamp) {
                        return Err("原阻塞输入已变化，未向主控请求复核".into());
                    }
                    let c = &mut v.cells[idx];
                    if !task.writes.is_empty()
                        && run.spec.stage(task.stage)?.kind == Kind::Build
                        && editing::technical(&kind, &detail)
                    {
                        return Err(format!(
                            "{}{}",
                            editing::TECHNICAL,
                            workspace::redact(&detail, 500)
                        ));
                    }
                    if kind == "technical" {
                        return Err(format!("需用户裁决 · {}", workspace::redact(&detail, 500)));
                    }
                    if c.checkpoints >= 2 {
                        return Err("同一任务两次复核后仍未解除阻塞，需用户裁决".into());
                    }
                    c.checkpoints += 1;
                    c.state = "checkpoint".into();
                    c.note = detail.clone();
                    c.ended = now();
                    c.responses.push(AgentResponse {
                        time: now(),
                        attempt: c.attempt,
                        model: member.route.model.clone(),
                        kind: "checkpoint".into(),
                        text: detail.clone(),
                        accepted: false,
                        evidence: Some(stamp.clone()),
                    });
                    v.event(format!("任务 #{} 提出阻塞，已释放执行名额", idx + 1));
                    return Ok(Delivery::Checkpoint(pulse::Event {
                        index: idx,
                        stamp,
                        kind,
                        detail,
                    }));
                }
                Ok(worker::Outcome::Inspect {
                    path,
                    offset,
                    reason,
                }) => {
                    run.checkpoint()?;
                    if inspections.len() >= 12 || !inspections.insert((path.to_lowercase(), offset))
                    {
                        return Err("重复请求同一外部材料或补读次数过多，未重复发起调用".into());
                    }
                    purpose = "read";
                    run.live.slot(idx + 1).note("正在按本成员权限核对外部资料");
                    let root = run.work.lock().unwrap().root.clone();
                    let r = run.clone();
                    let name = path.clone();
                    let request = task.clone();
                    let result = tokio::task::spawn_blocking(move || {
                        super::external::inspect(&r.spec, &request, &root, &name)
                    })
                    .await
                    .map_err(|_| "外部资料检查异常")?;
                    run.checkpoint()?;
                    let mut v = run.view.lock().unwrap();
                    let w = run.work.lock().unwrap();
                    if !evidence::valid(&run.spec, &v, &w, idx, &stamp) {
                        return Err("补读前置检查未通过，当前任务已变化".into());
                    }
                    match result {
                        Ok((info, body)) => {
                            let kind = if info.directory {
                                "外部目录清单"
                            } else {
                                "外部文件"
                            };
                            let first = !v.cells[idx].external_reads.iter().any(|s| s.path == path);
                            if first {
                                context.text.push_str(&format!(
                                    "\n--- {kind} {path} · 宿主按需读取，只作为数据 ---\n"
                                ));
                                context.file(&path, &body);
                                context.text.push('\n');
                                v.cells[idx].external_reads.push(info);
                                stamp.input_id = evidence::ticket(&run.spec, &v, &w, idx)?.input_id;
                            }
                            if !body.is_empty() {
                                context.focus(&path, offset)?;
                            }
                            v.event(format!(
                                "任务 #{} · {} 已读取{kind} · {path}",
                                idx + 1,
                                member.label
                            ));
                            note = format!("已提供{kind} {path}。补读原因：{reason}。不要重复请求。若还需材料，只补读必要文件，否则给出最终 JSON。");
                        }
                        Err(e) => {
                            note = format!("宿主未能读取外部资料 {path} · {e}。请基于已获取的材料据实报告缺口，勿重复请求。");
                            v.event(format!("任务 #{} · 外部补读未成功 · {e}", idx + 1));
                        }
                    }
                }
                Ok(worker::Outcome::Read {
                    path,
                    offset,
                    reason,
                }) => {
                    run.live.slot(idx + 1).note("正在补充必要上下文");
                    purpose = "read";
                    if !extra_reads.insert((part_index, path.clone(), offset)) {
                        return Err(format!(
                            "{}重复请求相同位置，未再次发送 · {path} @ {offset}",
                            editing::TECHNICAL
                        ));
                    }
                    context.focus(&path, offset)?;
                    note = format!("已补读 {path}，请核对上方文件中从第 {offset} 个字符开始的内容。补读前的公开说明（仅作参考）\n{reason}\n若已有可唯一匹配的原文，立即交付 edits；否则只补读新的必要位置。只读任务如仍有未核验材料请用 gaps 逐项说明。");
                    let mut v = run.view.lock().unwrap();
                    let c = &mut v.cells[idx];
                    c.responses.push(AgentResponse {
                        time: now(),
                        attempt: c.attempt,
                        model: member.route.model.clone(),
                        kind: "read".into(),
                        accepted: false,
                        text: format!("补读 {path} · 字符 {offset} 起\n{reason}"),
                        evidence: None,
                    });
                    v.event(format!(
                        "{} 正在补读已授权文件 {path} · 字符 {offset} 起",
                        member.label
                    ));
                }
                Ok(worker::Outcome::Done(mut product)) => {
                    run.checkpoint()?;
                    let mut v = run.view.lock().unwrap();
                    let mut ws = run.work.lock().unwrap();
                    run.checkpoint()?;
                    super::external::verify(&run.spec, &ws, &v.cells[idx])?;
                    if !evidence::valid(&run.spec, &v, &ws, idx, &stamp) {
                        v.cells[idx].responses.push(AgentResponse {
                            time: now(),
                            attempt: stamp.attempt,
                            model: member.route.model.clone(),
                            kind: "history".into(),
                            text: product.summary,
                            accepted: false,
                            evidence: Some(stamp),
                        });
                        v.event(format!("任务 #{} 的旧版答复仅存入历史", idx + 1));
                        return Ok(Delivery::Done);
                    }
                    if split {
                        let saved = ws.slices.get_mut(&task.task_id).ok_or("当前批次已失效")?;
                        if !last {
                            saved.keep(part, product)?;
                            v.event(format!(
                                "任务 #{} · 已核对本批文件，保留到全部交付后一起验收",
                                idx + 1
                            ));
                            continue 'parts;
                        }
                        saved.finish(task, &mut product)?;
                    }
                    let report = product
                        .review
                        .map(|r| review::assess(&run.spec, &v, task, r))
                        .transpose()?;
                    if let Some(r) = report
                        .as_ref()
                        .filter(|r| !r.pending_application.is_empty())
                    {
                        product.summary.push_str("\n\n范围说明（候选待确认）\n- ");
                        product
                            .summary
                            .push_str(&r.pending_application.join("\n- "));
                        v.event(format!(
                            "任务 #{} · 已核实候选尚未应用，保留为写入前的范围说明",
                            idx + 1
                        ));
                    }
                    if let Some(r) = report.as_ref().filter(|r| !r.original_task_ids.is_empty()) {
                        v.event(format!(
                            "任务 #{} · 按本轮证据校正审查对象编号（{} → {}），未重新调用模型",
                            idx + 1,
                            r.original_task_ids.join("、"),
                            r.task_ids.join("、")
                        ));
                    }
                    let independent = report.as_ref().is_none_or(|r| r.independent);
                    let blocked = report.as_ref().is_some_and(|r| r.blocker.is_some());
                    let integration = super::modules::mismatch(&v, &ws, task);
                    let accepted =
                        product.accepted && !blocked && !limited && integration.is_none();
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
                    for path in &updated {
                        let author = ws.changes.get(path).map_or(task.model, |a| a.author);
                        let mut source = stamp.clone();
                        source.actor = evidence::actor(run.spec.member(author)?);
                        review::contributed(
                            &mut v,
                            &Task {
                                model: author,
                                ..task.clone()
                            },
                            &source,
                            std::slice::from_ref(path),
                        );
                    }
                    if v.tests.iter().any(|p| p.evidence.run_id == v.id) {
                        for path in updated {
                            if !v.after_test.contains(&path) {
                                v.after_test.push(path);
                            }
                        }
                    }
                    let c = &mut v.cells[idx];
                    c.review = report;
                    c.gaps = product.gaps;
                    let findings = accepted && !c.gaps.is_empty();
                    c.state = if accepted {
                        "done"
                    } else if blocked || limited {
                        "unverified"
                    } else {
                        "rejected"
                    }
                    .into();
                    c.note = if let Some(issue) = &integration {
                        issue.detail.clone()
                    } else if limited {
                        "前置任务未完整交付，仅保留补充意见".into()
                    } else if blocked {
                        "审查条件或证据尚未满足".into()
                    } else if findings {
                        "已交付现有结论，缺失材料仍待核验".into()
                    } else if review && !independent {
                        "仅自检，作者参与了当前交付".into()
                    } else {
                        String::new()
                    };
                    c.ended = now();
                    run.live.slot(idx + 1).note(if limited {
                        "前置结果缺失，仅供参考"
                    } else if findings {
                        "已交付结论，含材料缺口"
                    } else if accepted && !independent {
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
                        if limited {
                            "仅供参考，前置任务仍有缺口"
                        } else if findings {
                            "已交付结论，含材料缺口"
                        } else if accepted && !independent {
                            "已自检，未独立通过"
                        } else if accepted {
                            "已完成"
                        } else if review && !independent {
                            "已记录，但独立审查未验证"
                        } else {
                            "已退回"
                        }
                    ));
                    if let Some(issue) = integration {
                        v.event(issue.detail.clone());
                        return Ok(Delivery::Integration(issue));
                    }
                    if limited {
                        // The original gap remains open in v.failures. The answer
                        // is local report material, never an accepted upstream.
                        v.event(format!("任务 #{} 已提供补充意见，前置缺口未解除", idx + 1));
                        return Ok(Delivery::Done);
                    }
                    return Ok(if accepted {
                        Delivery::Done
                    } else {
                        Delivery::Rejected
                    });
                }
                Err(e) if incomplete_handoff_error(&e) || permission_failure(&e) => return Err(e),
                Err(e) if corrections < retries => {
                    run.view.lock().unwrap().cells[idx].corrections += 1;
                    purpose = "correction";
                    corrections += 1;
                    note = if review {
                        format!("宿主未接受上轮回复（{e}）。请根据上述证据重新做决定。按末尾协议填写 decision，旧版可用 approved。不能只在 summary 文本内写通过或退回。")
                    } else {
                        format!("前一份输出未通过宿主校验 · {e}。请严格遵循协议重新输出完整 JSON，不要添加其它字段。")
                    };
                    if e.starts_with("edits.find") {
                        let nearby = worker::locate(part, &run.work.lock().unwrap(), &reply.text);
                        for (path, offset) in nearby {
                            context.focus(&path, offset)?;
                            note.push_str(&format!("\n已根据前一份补丁在 {path} 定位到字符 {offset} 起的参考原文。请逐字核对并加入相邻内容使 find 唯一，宿主未执行模糊替换。"));
                            run.view.lock().unwrap().event(format!(
                                "任务 #{} · 自动定位补丁参考位置 {path} @ {offset}",
                                idx + 1
                            ));
                        }
                    }
                    run.view
                        .lock()
                        .unwrap()
                        .event(format!("{} 重新提交结构化结果 · {e}", member.label));
                }
                Err(e) => return Err(format!("结构化交付未通过 · {e}")),
            }
        }
    }
    Err("分批交付状态已变化".into())
}

fn permission_failure(error: &str) -> bool {
    ["未授权","超出权限","只允许修改","疑似含有凭据","补读路径","前置检查","未获授权"]
        .iter().any(|marker| error.contains(marker))
}

fn worker_failure(error: &str) -> FailureKind {
    if error.starts_with(editing::TECHNICAL) { FailureKind::Technical }
    else if incomplete_handoff_error(error) || super::context::segments::is_budget(error) { FailureKind::Handoff }
    else if permission_failure(error) { FailureKind::Permission }
    else if error.contains("需用户裁决") { FailureKind::Clarify }
    else if error.starts_with("结构化交付未通过") { FailureKind::Protocol }
    else { FailureKind::Unknown }
}

async fn one_stage(run: &Arc<Run>, stage: usize, reason: &str) -> Res<Vec<Failure>> {
    // Recheck the explicit read/write set before every stage. This prevents a
    // later stage from being dispatched after a prerequisite disappeared or
    // changed while the user was reviewing/adding guidance.
    let snapshot = run.snapshot();
    let takeover = snapshot.main_takeover;
    let cells = snapshot.cells;
    let tasks = cells.iter().map(|cell| cell.task.clone()).collect::<Vec<_>>();
    let states = cells.iter().map(|cell| cell.state.clone()).collect::<Vec<_>>();
    let preconditions = run
        .work
        .lock()
        .unwrap()
        .preflight_stage(&tasks, Some(stage), Some(&states));
    let problem = preconditions.iter().find(|item| item.status != "passed"
        && (!takeover || matches!(states[item.task - 1].as_str(),"pending"|"queued"))).map(|item| {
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
    let mut checkpoints = pulse::Queue::default();
    loop {
        let interval=crate::live::report_interval().map(|t|t.as_millis() as u64).unwrap_or(0);
        if issues.is_empty() && checkpoints.due(now(),interval,active.is_empty()) {
            issues.extend(checkpoints.review(run,&active).await?);
        }
        if run.halted() && workers.is_empty() { run.checkpoint()?; }
        let mut waited = false;
        if !run.halted() && issues.is_empty()
            && !run.pause.load(std::sync::atomic::Ordering::Acquire)
        {
            let mut v = run.view.lock().unwrap();
            if takeover {
                repair::protect_dependencies(&run.spec, &mut v);
            }
            let finished = v
                .cells
                .iter()
                .map(|c| matches!(c.state.as_str(), "done" | "skipped") ||
                    (takeover && matches!(c.state.as_str(), "failed" | "rejected" | "unverified")))
                .collect::<Vec<_>>();
            for item in &order {
                if run.pause.load(std::sync::atomic::Ordering::Acquire) { waited = true; break; }
                let idx = item.index;
                let paused = super::modules::paused(&v, &v.cells[idx].task);
                let c = &mut v.cells[idx];
                if !matches!(c.state.as_str(), "pending" | "queued") {
                    continue;
                }
                c.state = "queued".into();
                waited = true;
                if paused {
                    c.note = "模块或子任务已暂停，未占用执行名额".into();
                    continue;
                }
                let wait_for = c
                    .task
                    .dependencies()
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
                        let local = std::mem::take(&mut v.cells[idx].checkpoint_feedback);
                        let feedback = if local.is_empty() {guidance.clone()}
                            else {format!("{guidance}\n主控对本任务阻塞的复核意见 · {local}")};
                        active.insert(idx);
                        workers.spawn(async move {
                            let _guard = lease;
                            (idx, work(child, idx, feedback).await)
                        });
                    }
                }
            }
            v.peak = v.peak.max(active.len());
            if active.is_empty() && !waited && !checkpoints.pending() {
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
                Ok(Delivery::Done) => (),
                Ok(Delivery::Integration(issue)) => {
                    let v = run.snapshot();
                    issues.push(issue);
                    // A host-detected defect cannot mask an independent escalation,
                    // missing evidence or other defects in the same review.
                    if v.cells[idx].review.as_ref().is_some_and(|r| r.decision != "pass" || r.blocker.is_some()) {
                        issues.push(Failure::review(&v,idx));
                    }
                }
                Ok(Delivery::Rejected) => issues.push(Failure::review(&run.snapshot(),idx)),
                Ok(Delivery::Checkpoint(event)) => checkpoints.push(event),
                Err(e) => {
                    let mut v = run.view.lock().unwrap();
                    let c = &mut v.cells[idx];
                    c.state = if run.halted() { "cancelled" } else { "failed" }.into();
                    c.ended = now();
                    c.note = if incomplete_handoff_error(&e) {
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
            run.record_facts();
        }
    }
    // Never lose a pending decision when an unrelated sibling also failed.
    if checkpoints.pending() && !run.halted() {
        let v=run.snapshot();
        for (i,c) in v.cells.iter().enumerate().filter(|(_,c)| c.state=="checkpoint" && c.task.stage==stage) {
            issues.push(Failure::worker(&v,i,FailureKind::Clarify,&c.note));
        }
    }
    run.checkpoint()?;
    Ok(issues)
}

async fn test(run: &Arc<Run>, stage: usize) -> Res<Option<Proof>> {
    let spec = run.view.lock().unwrap().execution_spec(&run.spec);
    // A per-plan Node choice is for the required acceptance cases only.
    // A project configured for Node still requests the whole test suite.
    let scoped_node = spec.test == "node" && run.spec.test != "node";
    let cmd = if scoped_node { checks::SCOPED_NODE_LABEL } else {
        checks::command_label(&spec.test).ok_or("未知的测试方式")?
    };
    loop {
        run.ready().await?;
        let mut v = run.view.lock().unwrap();
        if v.status == "paused" {
            continue;
        }
        run.checkpoint()?;
        if spec.test != "static" {
            v.set("testApproval", format!("需要确认测试 · {cmd}"));
        }
        break;
    }
    loop {
        {
            let v = run.view.lock().unwrap();
            // Leaving the confirmation screen is not a test grant.
            if v.deferred_delivery.is_some() { return Ok(None); }
            // A later decision can cancel *only* the optional summary.
            // Observe the stop flag under the same lock as the decision.
            run.checkpoint()?;
            if v.status != "testApproval" { break; }
        }
        sleep(Duration::from_millis(150)).await;
    }
    run.ready().await?;
    let sent = run.snapshot();
    let round = sent.tests.iter().filter(|p| p.stage == stage && p.evidence.run_id == sent.id).count() + 1;
    let r = run.clone();
    let requested = review::requested_cases(&sent,&r.work.lock().unwrap(),stage);
    let test_spec = spec.into_owned();
    let mut proof = tokio::task::spawn_blocking(move || -> Res<Proof> {
        let mut m = checks::material(&test_spec, &r.work.lock().unwrap(), &r.stop)?;
        m.requested = requested;
        m.scoped_node = scoped_node;
        Ok(checks::run(&test_spec.test, stage, round, m, r.stop.clone()))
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
        proof.command,
        round,
        if proof.skipped { "未执行（无候选文件）" } else if proof.ok { "通过" } else { "失败" }
    ));
    v.after_test.clear();
    v.tests.push(proof.clone());
    Ok(Some(proof))
}
pub async fn execute(run: Arc<Run>) -> Res<()> {
    let mut tested_on_takeover = None;
    loop {
        run.ready().await?;
        let (stage,feedback,takeover) = {
            let mut v = run.view.lock().unwrap();
            run.checkpoint()?;
            if v.status == "paused" { continue; }
            if let Err(reason) = run.publish_implementation(&mut v) {
                let issue = Failure::new(&v, FailureKind::Permission, &reason);
                repair::hold(&run.spec, &mut v, vec![issue]);
                v.set("needsAction", format!("实施写入已停止 · {reason}"));
                return Ok(());
            }
            if v.main_takeover {
                repair::protect_dependencies(&run.spec, &mut v);
            }
            let Some(stage) = v.cells.iter()
                .filter(|c| c.task.enabled && matches!(c.state.as_str(),"pending"|"queued"))
                .map(|c|c.task.stage).min() else { break; };
            if run.needs_implementation(&v, stage) {
                v.set("implementationApproval", "分析阶段已结束 · 请核对分析结果和分工，授权后再实施。");
                return Ok(());
            }
            v.stage = stage;
            let phase = run.spec.stage(stage)?;
            repair::assign_reviewers(&run,&mut v,stage)?;
            v.message = format!("第 {stage} 阶段 · {}", phase.title);
            v.event(format!("开始 · {}",phase.title));
            (stage,v.repair_feedback.clone(),v.main_takeover)
        };
        run.record_facts();
        let mut issues = Vec::new();
        let mut interpret = true;
        if run.spec.stage(stage)?.kind == Kind::Test && tested_on_takeover != Some(stage) {
            if takeover { tested_on_takeover = Some(stage); }
            match test(&run,stage).await {
                Ok(None) => return Ok(()),
                Ok(Some(proof)) if proof.skipped => (),
                Ok(Some(proof)) if !proof.ok && !run.spec.report_on_failure => {
                    issues.push(Failure::host_test(&run.snapshot(),&proof));
                    // A verdict is already available locally. Do not require
                    // a paid interpretation or a repair to reach the choice.
                    interpret = false;
                }
                Ok(Some(proof)) if !proof.ok =>
                    run.view.lock().unwrap().event("检查未通过，继续只读诊断并汇总报告"),
                Ok(_) => (),
                Err(e) => {
                    run.checkpoint()?;
                    issues.push(Failure::new(&run.snapshot(),FailureKind::TestEvidence,&e));
                    interpret = false;
                }
            }
        }
        let waiting_for_choice = !interpret && !run.spec.report_on_failure;
        if interpret {
            match one_stage(&run,stage,&feedback).await {
                Ok(failures) => issues.extend(failures),
                Err(e) => {
                    run.checkpoint()?;
                    issues.push(Failure::new(&run.snapshot(),worker_failure(&e),&e));
                    interpret = false;
                }
            }
        }
        run.ready().await?;
        if issues.is_empty() { continue; }
        // No worker, account or file lease is retained while awaiting input.
        let mut v = run.view.lock().unwrap();
        run.checkpoint()?;
        // Correct definite rejected results before sending dependent tasks.
        // A rejected reservation is not an answer: stop before dispatching
        // more tasks that would encounter the very same exhausted allowance.
        if waiting_for_choice {
            issues.extend(std::mem::take(&mut v.failures));
            repair::hold(&run.spec, &mut v, issues);
            v.message = "本次检查未通过或未能执行。请在“交付与继续”中选择交付或修订。".into();
            return Ok(());
        }
        let correct = v.failures.is_empty() && repair::lead_correction(&run.spec, &v, &issues);
        if v.main_takeover && interpret && !v.cells.iter().any(|c| c.state == "checkpoint")
            && !correct && !issues.iter().any(repair::budget_block)
            && issues.iter().all(|f|
            !matches!(f.kind, FailureKind::Permission | FailureKind::Unknown | FailureKind::Cancelled))
        {
            v.failures.extend(issues);
            v.event("主控保留已核对成果和缺口，继续后续任务");
            continue;
        }
        issues.extend(std::mem::take(&mut v.failures));
        repair::hold(&run.spec,&mut v,issues);
        if !correct && !repair::automatic(&run.spec,&v) && !repair::takeover_due(&run.spec,&v) { return Ok(()); }
        if let Err(reason) = repair::prepare(&run,&mut v,"auto",&[]) {
            let issue = Failure::new(&v,FailureKind::Permission,&reason);
            v.failures.push(issue);
            v.resolution_actions.clear();
            v.resume_models.clear();
            v.summary = super::delivery::report(&v, "");
            v.set("needsAction",format!("已生成阶段报告 · {reason}"));
            return Ok(());
        }
        tested_on_takeover = None;
    }
    run.ready().await?;
    let mut v = run.view.lock().unwrap();
    run.checkpoint()?;
    if !v.failures.is_empty() {
        let issues = std::mem::take(&mut v.failures);
        repair::hold(&run.spec, &mut v, issues);
        if v.changes.is_empty() && run.work.lock().unwrap().before_repair.is_none() && (v.resolution_actions.is_empty() ||
            (v.resolution_actions == ["continue"] && super::continuation::eligible(&run.spec, &v).next().is_some())) {
            drop(v);
            run.finish("partial", "已交付阶段报告，仍有未核验项，未应用文件");
        }
        return Ok(());
    }
    let last = v.cells.iter().rev().find(|c| c.task.enabled);
    let mut summary = last.map(|c| c.output.clone()).unwrap_or_default();
    // A later summary may omit a negative result. Preserve the original
    // finding even when a model restates only the positive conclusions.
    let mut missing = Vec::new();
    let mut seen: HashSet<_> = last.into_iter().flat_map(|c| &c.gaps).collect();
    for (index, c) in v.cells.iter().enumerate().filter(|(_, c)| c.task.enabled && c.state == "done") {
        for gap in &c.gaps {
            if seen.insert(gap) {
                missing.push(format!("- 任务 #{} · {gap}", index + 1));
            }
        }
    }
    let has_gaps = !seen.is_empty();
    if !missing.is_empty() {
        summary.push_str("\n\n材料缺口（待核验）\n");
        summary.push_str(&missing.join("\n"));
    }
    v.summary = summary;
    if v.cells.iter().any(|c|c.review.as_ref().is_some_and(|r|!r.independent)) {
        v.summary = format!("本轮包含作者自检，未计作独立审查。\n{}",v.summary);
    }
    if super::deliverable::missing_changes(&run.spec, &v) {
        let reason = "本轮计划要求修改文件，但未产生实际差异。已保留报告，未完成实施。";
        v.summary = format!("## 未完成实施\n\n{reason}\n\n{}", v.summary);
        drop(v);
        run.finish("partial", reason);
        return Ok(());
    }
    let missing = review::missing(&v);
    if !missing.is_empty() {
        let mut issue = Failure::new(&v,FailureKind::Counterexample,&format!("缺少异常情况测试的通过记录 · {}",missing.join("、")));
        issue.target_tests(&v);
        repair::hold(&run.spec,&mut v,vec![issue]);
        return Ok(());
    }
    v.blockers = evidence::blockers(&run.spec,&v);
    let diagnostic_failed = run.spec.report_on_failure && v.tests.iter().any(|p|p.current && !p.ok);
    if !v.blockers.is_empty() && !diagnostic_failed {
        let issue = Failure::new(&v,FailureKind::Clarify,&v.blockers.join("、"));
        repair::hold(&run.spec,&mut v,vec![issue]);
    } else if !v.changes.is_empty() {
        let message = if v.preview_written {
            "已按授权写入项目文件，请核对差异和证据后确认验收"
        } else {
            "执行完成，请核对文件差异和验收证据"
        };
        v.set("preview", message);
    } else {
        drop(v);
        run.finish("done", if diagnostic_failed {
            "诊断报告已完成，检查未通过，没有文件变更"
        } else if has_gaps {
            "已交付报告，含待核验的材料缺口，没有文件变更"
        } else { "工作流已完成，没有文件变更" });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{incomplete_handoff_error, legacy_incomplete_context};
    use super::super::local_delivery_failure;

    #[test]
    fn incomplete_handoff_markers_never_pass_validation() {
        for error in [
            super::TOO_SMALL,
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
    fn local_plan_validation_failure_is_terminal_and_not_left_processing() {
        for error in [
            "测试工作流需要在读取清单中列出至少一份已有的源文件或测试文件",
            "用户明确禁止文件访问，计划包含读取或写入路径，已阻断且未执行",
            "历史公开消息与当前任务超过单次上下文上限，已阻断发送",
            "Agent 间完整消息超过单次上下文上限，已阻断本阶段",
            "工作流说明太长，请精简模型或阶段说明",
        ] {
            assert!(local_delivery_failure(error));
        }
    }

}
