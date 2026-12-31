//! Project calls share a single budget and one per-invocation usage channel.
//! Keep all request/response bodies and credentials outside the records.
use super::{context::{segments::{budget_error, is_budget, Dispatch, Seal, CALL_LIMIT, INCOMPLETE}, Prepared, Prompt, Reply}, types::*, Run};
use crate::{
    inference_usage::{Meter, Tokens},
    live::{Live, Segment},
    routes,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{Arc, Mutex},
    time::Instant,
};

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Rate {
    pub model: String,
    pub version: String,
    pub currency: String,
    pub input: Option<f64>,
    pub cached: Option<f64>,
    pub output: Option<f64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Estimate {
    version: String,
    currency: String,
    amount: f64,
}

impl Rate {
    fn estimate(&self, model: Option<&str>, tokens: &Tokens) -> Option<Estimate> {
        if model != Some(self.model.as_str())
            || self.model == "@default"
            || self.currency.len() != 3
            || !self.currency.bytes().all(|b| b.is_ascii_uppercase())
            || self.version.trim().is_empty()
            || self.version.len() > 80
            || tokens.cache_write.unwrap_or_default() != 0
        {
            return None;
        }
        let (input, cached, output) = (self.input?, self.cached?, self.output?);
        if ![input, cached, output]
            .into_iter()
            .all(|v| v.is_finite() && v >= 0.)
        {
            return None;
        }
        let (ordinary, hits, out) = (tokens.non_cached?, tokens.cached?, tokens.output?);
        if tokens.total? != ordinary.checked_add(hits)?.checked_add(out)? {
            return None;
        }
        let amount =
            (ordinary as f64 * input + hits as f64 * cached + out as f64 * output) / 1_000_000.;
        amount.is_finite().then(|| Estimate {
            version: self.version.clone(),
            currency: self.currency.clone(),
            amount,
        })
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    task_id: String,
    attempt: usize,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    call_id: String,
    run_id: String,
    targets: Vec<Target>,
    member: usize,
    label: String,
    purpose: String,
    channel: String,
    requested_model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    estimated_input_tokens: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    before_compression: Option<usize>,
    actual_model: Option<String>,
    started: u64,
    elapsed_ms: u64,
    result: String,
    sent: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) budget_reason: Option<String>,
    source: String,
    tokens: Option<Tokens>,
    estimate: Option<Estimate>,
}

impl View {
    pub(crate) fn call_limit(&self) -> usize {
        self.call_limit.max(CALL_LIMIT)
    }

    pub(super) fn failed_on_current_member(&self, cell: &Cell, attempt: usize) -> bool {
        self.usage.iter().rev().any(|call| {
            call.run_id == self.id && call.member == cell.task.model
                && call.sent && call.result == "failed"
                && call.targets.iter().any(|t| t.task_id == cell.task.task_id && t.attempt == attempt)
        })
    }

    fn available_calls(&self) -> usize {
        self.call_limit()
            .saturating_sub(self.calls)
            .saturating_sub(self.reserved_calls)
            .saturating_sub(self.usage.iter().filter(|r| r.result == "pending").count())
    }
}

// Hold a complete extraction/reduction level and its final synthesis together.
// Slots alone never create usage rows. A dropped future returns unused slots.
struct Batch<'a> {
    run: &'a Run,
    held: usize,
}

impl<'a> Batch<'a> {
    fn reserve(&mut self, packets: usize, completed: usize) -> Res<()> {
        let mut view = self.run.view.lock().unwrap();
        let available = view.available_calls() + self.held;
        let required = packets + 1;
        if required > available || completed + required > CALL_LIMIT {
            return Err(budget_error(available, required, completed));
        }
        // A reduction keeps the final slot from the preceding level.
        let extra = required.saturating_sub(self.held);
        view.reserved_calls += extra;
        self.held += extra;
        Ok(())
    }

    fn next(&mut self, member: usize, tasks: &[usize], purpose: &str) -> Res<Pending<'a>> {
        let mut view = self.run.view.lock().unwrap();
        if self.held == 0 || view.reserved_calls == 0 {
            return Err(format!("{INCOMPLETE} · 缺少本批预留请求，已停止"));
        }
        self.held -= 1;
        view.reserved_calls -= 1;
        self.run.begin_call(&mut view, member, tasks, purpose)
    }
}

impl Drop for Batch<'_> {
    fn drop(&mut self) {
        if self.held > 0 {
            self.run.view.lock().unwrap().reserved_calls -= self.held;
        }
    }
}

struct Pending<'a> {
    run: &'a Run,
    reasoning: Option<String>,
    start: Instant,
    id: String,
    meter: Arc<Mutex<Meter>>,
    succeeded: bool,
}

impl Drop for Pending<'_> {
    fn drop(&mut self) {
        let m = self.meter.lock().unwrap();
        let mut v = self.run.view.lock().unwrap();
        let Some(row) = v
            .usage
            .iter_mut()
            .find(|r| r.call_id == self.id && r.result == "pending")
        else {
            return;
        };
        row.elapsed_ms = self.start.elapsed().as_millis() as u64;
        row.result = if !m.sent {
            "rejected"
        } else if self.run.halted() {
            "cancelled"
        } else if self.succeeded {
            "ok"
        } else {
            "failed"
        }
        .into();
        if !m.sent {
            return;
        }
        row.sent = true;
        row.actual_model = m.model.clone();
        let (tokens, source) = m.reading();
        row.tokens = tokens;
        row.source = source.into();
        if let Some(rate) = self
            .run
            .spec
            .member(row.member)
            .ok()
            .and_then(|m| m.rate.as_ref())
        {
            row.estimate = row
                .tokens
                .as_ref()
                .and_then(|t| rate.estimate(row.actual_model.as_deref(), t));
        }
        if row.purpose == "checkpoint" {
            v.checkpoint_calls += 1;
        }
        v.calls += 1;
    }
}

impl Run {
    // The scheduler and the selector serialize on the same view. A paused
    // run can still have an in-flight call, including an append or checkpoint.
    fn check_idle(&self, v: &View, version: u32) -> Res<()> {
        if v.version != version {
            return Err("任务状态已变化，请核对当前计划后再调整思考等级".into());
        }
        if !matches!(v.status.as_str(), "plan" | "paused" | "needsAction" | "implementationApproval" | "testApproval" | "preview")
            || self.halted()
            || self.append_busy.load(std::sync::atomic::Ordering::Acquire)
            || v.cells.iter().any(|c| c.state == "busy")
            || v.reserved_calls > 0
            || v.usage.iter().any(|call| call.result == "pending")
        {
            return Err("任务正在进行或已结束，无法修改本轮思考等级".into());
        }
        Ok(())
    }

    pub(super) fn set_reasoning(
        &self, version: u32, member: usize, route_id: &str, reasoning: Option<String>,
    ) -> Res<View> {
        let m = self.spec.member(member)?;
        if m.route.id != route_id {
            return Err("模型位置已变化，请核对成员后重试".into());
        }
        self.check_idle(&self.view.lock().unwrap(), version)?;
        let mut route = m.route.clone();
        route.reasoning = reasoning;
        // The native model catalog can take time. Never hold the scheduler
        // lock during discovery, and recheck the lease before committing.
        crate::agents::check_effort_change(&route)?;
        {
            let mut v = self.view.lock().unwrap();
            self.check_idle(&v, version)?;
            v.event(format!("{} · 后续请求思考等级调整为 {}", m.label,
                route.reasoning.as_deref().unwrap_or("模型默认")));
            v.reasoning_overrides.insert(route.id, route.reasoning);
            v.version += 1;
        }
        Ok(self.snapshot())
    }

    fn reserve_call(&self, member: usize, tasks: &[usize], purpose: &str) -> Res<Pending<'_>> {
        self.begin_call(&mut self.view.lock().unwrap(), member, tasks, purpose)
    }

    fn call_row(v: &View, member: usize, m: &Member, tasks: &[usize], purpose: &str) -> Call {
        let targets = tasks
            .iter()
            .filter_map(|&i| v.cells.get(i))
            .map(|c| Target {
                task_id: c.task.task_id.clone(),
                attempt: c.attempt,
            })
            .collect();
        Call {
            call_id: uuid::Uuid::new_v4().to_string(),
            run_id: v.id.clone(),
            member,
            label: m.label.clone(),
            targets,
            purpose: purpose.into(),
            channel: m.route.engine.clone(),
            requested_model: m.route.model.clone(),
            started: now(),
            result: "rejected".into(),
            source: "unknown".into(),
            ..Default::default()
        }
    }

    fn begin_call(&self, v: &mut View, member: usize, tasks: &[usize], purpose: &str) -> Res<Pending<'_>> {
        let m = self.spec.member(member)?;
        let mut row = Self::call_row(v, member, m, tasks, purpose);
        if v.available_calls() == 0 {
            let reason = budget_error(0, 1, 0);
            row.budget_reason = Some(reason.clone());
            v.usage.push(row);
            return Err(reason);
        }
        row.result = "pending".into();
        let id = row.call_id.clone();
        v.usage.push(row);
        Ok(Pending {
            run: self,
            reasoning: v.reasoning_overrides.get(&m.route.id).unwrap_or(&m.reasoning).clone(),
            start: Instant::now(),
            id,
            meter: Arc::default(),
            succeeded: false,
        })
    }

    pub fn rejected(&self, member: usize, tasks: &[usize], purpose: &str) {
        self.reject_local(member, tasks, purpose, "");
    }

    fn reject_local(&self, member: usize, tasks: &[usize], purpose: &str, reason: &str) {
        let Ok(m) = self.spec.member(member) else { return; };
        let mut v = self.view.lock().unwrap();
        let mut row = Self::call_row(&v, member, m, tasks, purpose);
        // Only host-generated quota diagnostics belong here, never provider text.
        if is_budget(reason) {
            row.budget_reason = Some(reason.to_owned());
        }
        v.usage.push(row);
    }

    fn available_calls(&self) -> usize {
        self.view.lock().unwrap().available_calls()
    }

    // Every physical request, including extraction and reduction, owns its
    // original member, reasoning lease, call slot, meter and cancel token.
    async fn send_input(
        &self, mut pending: Pending<'_>, member: usize, input: Prepared,
        live: Live, purpose: &str, packet: Option<(Seal, Segment, usize, usize, usize)>,
        pictures: crate::pictures::Pictures,
    ) -> Res<Reply> {
        let member_config = self.spec.member(member)?;
        let mut route = member_config.route.clone();
        route.reasoning = pending.reasoning.take();
        self.checkpoint()?;
        {
            let mut v = self.view.lock().unwrap();
            let compressed = input.original > input.tokens;
            if let Some(row) = v.usage.iter_mut().find(|row| row.call_id == pending.id) {
                row.purpose = purpose.into();
                row.estimated_input_tokens = Some(input.tokens);
                row.before_compression = compressed.then_some(input.original);
            }
            if compressed {
                v.event(format!("{} · 输入上下文已自动压缩，汇总请求估算 {} → {} Token，原始记录保留",
                    member_config.label, input.original, input.tokens));
            }
        }
        if !self.spec.brief.refs.is_empty() { super::brief::check(&self.spec)?; }
        // Intermediate notes and unverified envelopes must never appear as
        // normal assistant turns or leak into another member's history.
        let (channel, seal) = match packet {
            Some((seal, phase, index, total, level)) =>
                (live.segment(phase, index, total, level), Some(seal)),
            None => (live, None),
        };
        let raw = routes::infer(
            route, input.messages, self.stop.clone(), channel.measured(pending.meter.clone()), pictures,
        ).await?;
        self.checkpoint()?;
        let text = match seal {
            Some(check) => check.verify_and_report(&raw, |reason| {
                self.view.lock().unwrap().event(format!(
                    "{} · 传输未确认，模型报告（未核验） · {reason}", member_config.label
                ));
            })?,
            None => raw,
        };
        if matches!(purpose, "segment" | "reduce") {
            channel.packet_checked();
        }
        pending.succeeded = true;
        Ok(Reply { text, excerpts: input.excerpts })
    }

    // An optional summary cannot inherit task transcripts, files, attachments
    // or paid segment retries. Only the supplied redacted report goes out.
    pub(super) async fn report_once(&self, text: String) -> Res<String> {
        let member = self.spec.main;
        let purpose = "delivery-report";
        let config = self.spec.member(member)?;
        let engine = config.route.engine.clone();
        let limit = self.spec.context_token_limit;
        let plan = tokio::task::spawn_blocking(move ||
            Prompt::new(text).dispatch(Vec::new(), &engine, limit, 1))
            .await.map_err(|_| "无法核对报告长度")??;
        let Dispatch::Single(input) = plan else { return Err("报告超出单次输入容量".into()); };
        let pending = self.reserve_call(member, &[], purpose)?;
        let reply = self.send_input(pending, member, input, Live::default(), purpose,
            None, Default::default()).await?;
        Ok(reply.text)
    }

    pub async fn infer(
        &self,
        member: usize,
        tasks: &[usize],
        purpose: &str,
        mut request: Prompt,
        live: Live,
    ) -> Res<Reply> {
        // Attach to the lead's actual answer only. Intermediate extractions,
        // other workers and subsequent tasks never inherit this upload.
        let pictures = std::mem::take(&mut request.pictures);
        if !pictures.is_empty() && (member != self.spec.main ||
            !matches!(purpose, "plan" | "plan-correction" | "revision" | "guidance")) {
            return Err("图片只能随当前用户消息发送给主控".into());
        }
        let mut records = Vec::new();
        let config = self.spec.member(member)?;
        super::brief::attach(&self.spec, &mut records)
            .inspect_err(|_| self.rejected(member, tasks, purpose))?;
        let engine = config.route.engine.clone();
        let limit = self.spec.context_token_limit;
        // Do not let concurrent planners each occupy one slot before either
        // knows the cost of its batch. Recheck under the view lock below.
        let available = self.available_calls();
        if request.query.is_empty() { request.query = self.spec.goal.clone(); }
        let plan = tokio::task::spawn_blocking(move || request.dispatch(records, &engine, limit, available))
            .await.unwrap_or_else(|_| Err("输入上下文计算失败，未发送请求".into()))
            .inspect_err(|e| self.reject_local(member, tasks, purpose, e))?;
        let mut series = match plan {
            Dispatch::Single(input) => {
                let pending = self.reserve_call(member, tasks, purpose)?;
                return self.send_input(pending, member, input, live, purpose, None, pictures).await;
            }
            Dispatch::Reuse(packet) => {
                let pending = self.reserve_call(member, tasks, purpose)?;
                self.view.lock().unwrap().event(format!("{} · 同一任务复用已核对的分段记录，重新核对本次汇总", config.label));
                return self.send_input(pending, member, packet.input, live, purpose,
                    Some((packet.seal,Segment::Reuse,1,1,0)), pictures).await
                    .map_err(|e| format!("分段汇总 · {e}"));
            }
            Dispatch::Split(series) => series,
        };
        let mut batch = Batch { run: self, held: 0 };
        let plain = matches!(purpose, "guidance" | "checkpoint");
        let total = series.batches.len();
        batch.reserve(total, 0).inspect_err(|e| self.reject_local(member, tasks, purpose, e))?;
        let description = format!("{} · {} 份材料共 {} 字节", config.label, series.sources, series.source_bytes);
        self.view.lock().unwrap().event(format!(
            "{description}，分为 {total} 段提取后汇总，按实际请求计入用量"));
        loop {
            let count = series.batches.len();
            let mut notes = Vec::with_capacity(count);
            let segment_purpose = if series.level == 0 { "segment" } else { "reduce" };
            for i in 1..=count {
                if !plain { self.ready().await?; }
                let pending = batch.next(member, tasks, segment_purpose)?;
                let packet = series.batches.pop_front().ok_or(INCOMPLETE)?;
                let label = if series.level == 0 { format!("分段 {i}/{count}") }
                    else { format!("合并第 {} 层 {i}/{count}",series.level) };
                let phase = if series.level == 0 { Segment::Extract } else { Segment::Reduce };
                let partial = self.send_input(pending, member, packet.input, live.clone(), segment_purpose,
                    Some((packet.seal,phase,i,count,series.level)), Default::default())
                    .await.map_err(|e| format!("{label} · {e}"))?;
                notes.push(super::workspace::redact_full(&partial.text));
                self.view.lock().unwrap().event(format!("{label} · 标记已核对 · {}",packet.coverage));
            }
            self.checkpoint()?;
            let available = self.available_calls() + batch.held;
            let (next, packet) = tokio::task::spawn_blocking(move || {
                let packet = series.combine(notes, plain, available)?;
                Ok::<_,String>((series,packet))
            }).await.map_err(|_| format!("{INCOMPLETE} · 未能合并分段"))?
                .inspect_err(|e| self.reject_local(member, tasks, "reduce", e))?;
            series = next;
            let Some(packet) = packet else {
                batch.reserve(series.batches.len(), series.completed)
                    .inspect_err(|e| self.reject_local(member, tasks, "reduce", e))?;
                continue;
            };
            if !plain { self.ready().await?; }
            let pending = batch.next(member, tasks, purpose)?;
            let reply = self.send_input(pending, member, packet.input, live, purpose,
                Some((packet.seal,Segment::Merge,total,total,series.level)), pictures)
                .await.map_err(|e| format!("分段汇总 · {e}"))?;
            self.view.lock().unwrap().event(format!("{description} · 分段 {total}/{total} 与汇总标记均已核对"));
            return Ok(reply);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{spec, task};
    use super::*;
    use serde_json::json;

    fn effort_run(dir: &std::path::Path) -> Arc<Run> {
        let mut s = spec(dir);
        s.stages.truncate(1);
        for m in &mut s.members {
            m.route.engine = "codex".into();
            m.route.auth = "client".into();
            m.route.base.clear();
            m.route.via_magpie = false;
            m.route.model = "gpt-test".into();
            m.reasoning = Some("high".into());
        }
        Run::restore_plan(s, vec![task(1, 2, &[])]).unwrap()
    }

    #[test]
    fn idle_effort_change_only_affects_future_calls_for_the_exact_member() {
        let temp = tempfile::tempdir().unwrap();
        let run = effort_run(temp.path());
        let m = &run.spec.members[1];
        let key = Run::context_key(m);
        run.remember_agent_turn(&key, &m.label, "assistant", "gpt-test", "保留此轮记忆");
        let before = run.snapshot();
        let change = |member, value: &str| run.set_reasoning(
            before.version, member, &m.route.id, Some(value.into()));
        assert!(change(1, "low").is_err());
        assert!(change(2, "unsupported").is_err());
        let after = change(2, "xhigh").unwrap();
        assert!(change(2, "none").is_err(), "A stale write must not win");
        assert_eq!(after.id, before.id);
        assert_eq!(after.status, "plan");
        assert_eq!(after.version, before.version + 1);
        assert_eq!(after.snapshot_id, before.snapshot_id);
        assert_eq!(after.agent_context[&key][0].text, "保留此轮记忆");
        assert_eq!(json!(after.cells), json!(before.cells));
        assert_eq!(m.reasoning.as_deref(), Some("high"));
        assert_eq!(run.reserve_call(1, &[], "revision").unwrap().reasoning.as_deref(), Some("high"));
        run.decide(None).unwrap();
        assert_eq!(run.reserve_call(2, &[0], "execute").unwrap().reasoning.as_deref(), Some("xhigh"));
        assert_eq!(run.reserve_call(2, &[0], "read").unwrap().reasoning.as_deref(), Some("xhigh"));
    }

    #[test]
    fn effort_guard_covers_idle_transitions_and_inflight_work() {
        let temp = tempfile::tempdir().unwrap();
        let run = effort_run(temp.path());
        let change = || run.set_reasoning(run.snapshot().version, 1, &run.spec.members[0].route.id, Some("low".into()));
        for status in ["working","planning","applying","stopping","done","cancelled","failed","saved"] {
            run.view.lock().unwrap().status = status.into();
            assert!(change().is_err(), "{status}");
        }
        for status in ["plan","paused","implementationApproval","testApproval","needsAction","preview"] {
            run.view.lock().unwrap().status = status.into();
            assert!(change().is_ok(), "{status}");
        }
        run.view.lock().unwrap().status = "paused".into();
        let pending = run.reserve_call(1, &[], "checkpoint").unwrap();
        assert!(change().is_err());
        drop(pending);
        run.append_busy.store(true, std::sync::atomic::Ordering::Release);
        assert!(change().is_err());
        run.append_busy.store(false, std::sync::atomic::Ordering::Release);
        run.view.lock().unwrap().cells[0].state = "busy".into();
        assert!(change().is_err());
        run.view.lock().unwrap().cells[0].state = "done".into();
        assert!(change().is_ok());
    }

    #[test]
    fn failed_calls_keep_usage_local_rejections_dont_spend_budget() {
        let temp = tempfile::tempdir().unwrap();
        let mut s = spec(temp.path());
        s.stages.truncate(1);
        let run = Run::restore_plan(s, vec![task(1, 1, &[])]).unwrap();
        run.rejected(1, &[0], "execute");
        for purpose in ["review", "review", "checkpoint"] {
            let p = run.reserve_call(1, &[0], purpose).unwrap();
            let mut m = p.meter.lock().unwrap();
            m.sent = true;
            m.provider(&json!({"model":"model","usage":{"total_tokens":8},"messages":"PRIVATE"}));
            if purpose == "checkpoint" {
                run.stop.store(true, std::sync::atomic::Ordering::Release);
            }
        }
        let v = run.snapshot();
        assert_eq!(v.calls, 3);
        assert_eq!(v.checkpoint_calls, 1);
        assert_eq!(v.usage.len(), 4);
        assert_eq!(v.usage[0].result, "rejected");
        assert_eq!(v.usage[1].result, "failed");
        assert_ne!(v.usage[1].call_id, v.usage[2].call_id);
        assert_eq!(v.usage[3].result, "cancelled");
        assert_eq!(v.usage[3].tokens.as_ref().unwrap().total, Some(8));
        assert!(!serde_json::to_string(&v.usage).unwrap().contains("PRIVATE"));
        assert_eq!(run.snapshot().usage.len(), 4);
    }
    #[test]
    fn unchanged_failed_packet_gets_no_extra_automatic_lead_call() {
        use super::super::repair;
        let temp = tempfile::tempdir().unwrap();
        let mut s = spec(temp.path());
        s.repair = true;
        s.stages.truncate(1);
        let run = Run::restore_plan(s, vec![task(1, 1, &[])]).unwrap();
        run.decide(None).unwrap();
        for attempt in 1..=2 {
            run.view.lock().unwrap().cells[0].attempt = attempt;
            let call = run.reserve_call(1, &[0], "segment").unwrap();
            call.meter.lock().unwrap().sent = true;
        }
        let mut v = run.snapshot();
        v.main_takeover = true;
        let issue = Failure::worker(&v, 0, FailureKind::Handoff,
            "分段 1/11 · 分段完整性核对失败 · 回执格式不完整，未采纳结果");
        let retry = |view: &View| repair::lead_correction(&run.spec, view, std::slice::from_ref(&issue));
        assert!(retry(&v), "a first failure after takeover is still correctable");
        v.resolved.push(issue.clone());
        assert!(!retry(&v), "same member, packet and version failed twice");
        v.usage[0].member = 2;
        assert!(retry(&v), "the lead has only just replaced the previous worker");
        v.usage[0].member = 1;
        v.resolved[0].detail = issue.detail.replace("1/11", "1/6");
        assert!(retry(&v), "a newly split batch is a different failure");
        v.resolved[0] = issue.clone();
        v.resolved[0].snapshot_id.push_str("-old");
        assert!(retry(&v), "a changed candidate can still be corrected");
    }

    #[test]
    fn competing_batches_cannot_steal_each_others_synthesis() {
        let temp = tempfile::tempdir().unwrap();
        let run = effort_run(temp.path());
        run.view.lock().unwrap().calls = CALL_LIMIT - 4;
        let barrier = std::sync::Barrier::new(2);
        let outcomes = std::thread::scope(|scope| {
            let compete = || {
                let mut batch = Batch { run: &run, held: 0 };
                let result = batch.reserve(3, 0);
                // Keep the winner's slots until both contenders have tried.
                barrier.wait();
                result
            };
            let a = scope.spawn(compete);
            let b = scope.spawn(compete);
            [a.join().unwrap(), b.join().unwrap()]
        });
        assert_eq!(outcomes.iter().filter(|r| r.is_ok()).count(), 1);
        let error = outcomes.into_iter().find_map(Result::err).unwrap();
        assert!(is_budget(&error) && error.contains("剩余 0 次") && error.contains("至少需要 4 次"));
        assert_eq!(run.available_calls(), 4);
        assert!(run.snapshot().usage.is_empty());
    }

    #[test]
    fn reduction_keeps_the_final_slot_and_charges_only_sent_requests() {
        let temp = tempfile::tempdir().unwrap();
        let run = effort_run(temp.path());
        run.view.lock().unwrap().calls = CALL_LIMIT - 4;
        let mut batch = Batch { run: &run, held: 0 };
        batch.reserve(2, 0).unwrap();
        let sibling = run.reserve_call(1, &[], "checkpoint").unwrap();
        assert_eq!(run.available_calls(), 0);
        let reason = run.reserve_call(1, &[], "guidance").err().unwrap();
        assert!(is_budget(&reason));
        for _ in 0..2 {
            let mut p = batch.next(2, &[0], "segment").unwrap();
            p.meter.lock().unwrap().sent = true;
            p.succeeded = true;
        }
        let refused = batch.reserve(1, 2).unwrap_err();
        assert!(refused.contains("此前已发送 2 次") && refused.contains("剩余 1 次"));
        assert_eq!(batch.held, 1);
        drop(sibling);
        batch.reserve(1, 2).unwrap();
        assert_eq!(batch.held, 2);
        for purpose in ["reduce", "execute"] {
            let mut p = batch.next(2, &[0], purpose).unwrap();
            assert_eq!(run.available_calls(), 0);
            p.meter.lock().unwrap().sent = true;
            p.succeeded = true;
        }
        let v = run.snapshot();
        assert_eq!(v.calls, CALL_LIMIT);
        assert_eq!(v.reserved_calls, 0);
        assert_eq!(v.usage.iter().filter(|row| row.sent).count(), 4);
        assert_eq!(v.usage[1].result, "rejected");
        assert_eq!(json!(&v.usage[1])["budgetReason"], reason);
        assert!(v.usage[0].budget_reason.is_none());
    }

    #[test]
    fn cancellation_returns_unspent_allowance_without_clearing_prior_usage() {
        let temp = tempfile::tempdir().unwrap();
        let run = effort_run(temp.path());
        {
            let mut v = run.view.lock().unwrap();
            assert_eq!(v.call_limit(), CALL_LIMIT);
            v.calls = CALL_LIMIT;
            v.call_limit = v.calls + CALL_LIMIT;
        }
        {
            let mut batch = Batch { run: &run, held: 0 };
            batch.reserve(CALL_LIMIT - 1, 0).unwrap();
            assert_eq!(run.available_calls(), 0);
            let p = batch.next(2, &[0], "segment").unwrap();
            p.meter.lock().unwrap().sent = true;
            run.stop.store(true, std::sync::atomic::Ordering::Release);
        }
        let v = run.snapshot();
        assert_eq!(v.calls, CALL_LIMIT + 1);
        assert_eq!(v.usage.len(), 1);
        assert_eq!(v.usage[0].result, "cancelled");
        assert_eq!(v.reserved_calls, 0);
        assert_eq!(v.available_calls(), CALL_LIMIT - 1);
    }

    #[test]
    fn verified_model_rate_and_cache_basis_are_required() {
        let mut m = Meter::default();
        m.provider(
            &json!({"usage":{"prompt_tokens":10000,"prompt_tokens_details":{"cached_tokens":8000},
            "completion_tokens":100}}),
        );
        let mut t = m.reading().0.unwrap();
        assert_eq!(t.non_cached, Some(2000));
        let mut r = Rate {
            model: "m".into(),
            version: "2026-12".into(),
            currency: "CNY".into(),
            input: Some(1.),
            cached: Some(0.5),
            output: Some(2.),
        };
        assert_eq!(r.estimate(Some("m"), &t).unwrap().amount, 0.0062);
        assert!(r.estimate(Some("z"), &t).is_none());
        r.output = None;
        assert!(r.estimate(Some("m"), &t).is_none());
        r.output = Some(2.);
        t.cache_write = Some(10);
        assert!(r.estimate(Some("m"), &t).is_none());
    }
}
