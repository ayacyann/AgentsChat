//! Project calls share a single budget and one per-invocation usage channel.
//! Keep all request/response bodies and credentials outside the records.
use super::{types::*, Run};
use crate::{
    inference_usage::{Meter, Tokens},
    live::Live,
    routes,
    workbuddy::Message,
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
    actual_model: Option<String>,
    started: u64,
    elapsed_ms: u64,
    result: String,
    sent: bool,
    source: String,
    tokens: Option<Tokens>,
    estimate: Option<Estimate>,
}

struct Pending<'a> {
    run: &'a Run,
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
    fn reserve_call(&self, member: usize, tasks: &[usize], purpose: &str) -> Res<Pending<'_>> {
        let m = self.spec.member(member)?;
        let mut v = self.view.lock().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let targets = tasks
            .iter()
            .filter_map(|&i| v.cells.get(i))
            .map(|c| Target {
                task_id: c.task.task_id.clone(),
                attempt: c.attempt,
            })
            .collect();
        let allowed = v.calls + v.usage.iter().filter(|r| r.result == "pending").count() < 64;
        let row = Call {
            call_id: id.clone(),
            run_id: v.id.clone(),
            member,
            label: m.label.clone(),
            targets,
            purpose: purpose.into(),
            channel: m.route.engine.clone(),
            requested_model: m.route.model.clone(),
            started: now(),
            result: if allowed { "pending" } else { "rejected" }.into(),
            source: "unknown".into(),
            ..Default::default()
        };
        v.usage.push(row);
        if !allowed {
            return Err("达到本轮 64 次调用上限，已停止。".into());
        }
        Ok(Pending {
            run: self,
            start: Instant::now(),
            id,
            meter: Arc::default(),
            succeeded: false,
        })
    }

    pub fn rejected(&self, member: usize, tasks: &[usize], purpose: &str) {
        drop(self.reserve_call(member, tasks, purpose));
    }

    pub async fn infer(
        &self,
        member: usize,
        tasks: &[usize],
        purpose: &str,
        mut messages: Vec<Message>,
        live: Live,
    ) -> Res<String> {
        let mut pending = self.reserve_call(member, tasks, purpose)?;
        super::brief::attach(&self.spec, &mut messages)?;
        let member_config = self.spec.member(member)?;
        let mut route = member_config.route.clone();
        route.reasoning = member_config.reasoning.clone();
        let answer = routes::infer(
            route,
            messages,
            self.stop.clone(),
            live.measured(pending.meter.clone()),
        )
        .await;
        pending.succeeded = answer.is_ok();
        answer
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{spec, task};
    use super::*;
    use serde_json::json;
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
