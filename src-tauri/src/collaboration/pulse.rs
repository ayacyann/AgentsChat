//! A local tick never invents an event. Only an explicit request for a
//! decision can enter this queue. Worker leases are dropped before review.
use super::{evidence, limits, types::*, workspace, Run};
use super::context::Prompt;
use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::Ordering;

#[derive(Clone)]
pub struct Event {
    pub index: usize,
    pub stamp: Stamp,
    pub kind: String,
    pub detail: String,
}

impl Event {
    fn key(&self) -> String {
        let stamp = &self.stamp;
        evidence::digest(
            serde_json::to_vec(&(
                &stamp.run_id,
                &stamp.task_id,
                stamp.attempt,
                &stamp.spec_version,
                &stamp.input_id,
                &stamp.proof_id,
                &self.kind,
            ))
            .unwrap(),
        )
    }
    fn matches(&self, run: &Run, v: &View) -> bool {
        let Some(c) = v.cells.get(self.index) else {
            return false;
        };
        if c.state != "checkpoint" || c.task.stage != v.stage {
            return false;
        }
        evidence::ticket(&run.spec, v, &run.work.lock().unwrap(), self.index).is_ok_and(|s| {
            s.run_id == self.stamp.run_id
                && s.task_id == self.stamp.task_id
                && s.actor == self.stamp.actor
                && s.attempt == self.stamp.attempt
                && s.spec_version == self.stamp.spec_version
                && s.input_id == self.stamp.input_id
                && s.proof_id == self.stamp.proof_id
                && self.stamp.upstream.iter().all(|id| s.upstream.contains(id))
        })
    }
}

#[derive(Default)]
pub struct Queue {
    pending: BTreeMap<usize, Event>,
    seen: HashSet<String>,
    next_check: u64,
    interval: u64,
}

impl Queue {
    pub fn push(&mut self, event: Event) {
        if self.seen.insert(event.key()) {
            self.pending.insert(event.index, event);
        }
    }
    pub fn pending(&self) -> bool {
        !self.pending.is_empty()
    }
    // Reconcile at the configured cadence or when the stage drains. A new
    // blocker with no remaining active jobs never waits for a wall timer.
    pub fn due(&mut self, now_ms: u64, interval: u64, drained: bool) -> bool {
        if self.interval != interval {
            self.interval = interval;
            self.next_check = now_ms.saturating_add(interval);
        }
        let tick = now_ms >= self.next_check;
        if tick {
            self.next_check = now_ms.saturating_add(interval);
        }
        self.pending() && (interval == 0 || drained || tick)
    }
    fn ready(&self, v: &View) -> Vec<usize> {
        self.pending
            .keys()
            .copied()
            .filter(|&i| {
                v.cells
                    .get(i)
                    .is_none_or(|cell| !super::modules::paused(v, &cell.task))
            })
            .collect()
    }
    fn drain(&mut self, ready: &[usize]) -> Vec<Event> {
        ready
            .iter()
            .filter_map(|i| self.pending.remove(i))
            .collect()
    }

    pub async fn review(&mut self, run: &Run, active: &HashSet<usize>) -> Res<Vec<Failure>> {
        let before = run.snapshot();
        let lead = run.spec.member(run.spec.main)?;
        let ready = self.ready(&before);
        if !can_review(run, &before) || ready.is_empty() {
            return Ok(vec![]);
        }
        if crate::live::report_interval().is_none() {
            return Ok(self
                .drain(&ready)
                .iter()
                .map(|e| {
                    Failure::worker(
                        &before,
                        e.index,
                        FailureKind::Clarify,
                        &format!("已关闭主动复核，待用户裁决 · {}", e.detail),
                    )
                })
                .collect());
        }
        if active.len() >= run.spec.parallel
            || active.iter().any(|idx| {
                run.spec
                    .member(before.cells[*idx].task.model)
                    .is_ok_and(|m| limits::account(&m.route) == limits::account(&lead.route))
            })
        {
            return Ok(vec![]);
        }
        let Ok(_lease) = limits::job(
            &lead.route,
            run.spec.account_limit,
            &run.spec.root,
            &Task::default(),
        ) else {
            return Ok(vec![]);
        };
        let events = self.drain(&ready);
        let mut prompt = Prompt::new(format!("这是一次协作事件复核。仅根据已批准目标与成员公开阻塞逐项作出决定。不能扩大权限、修改文件或代替正式审查。已确认的上游候选由宿主提供，无须等待写盘。\n目标 {}\n",
            run.spec.goal));
        prompt.query = prompt.text.clone();
        for e in &events {
            let task = &before.cells[e.index].task;
            let alternatives = (1..=run.spec.members.len()).filter(|m|
                super::repair::can_reassign(&run.spec,&before,task,*m)).collect::<Vec<_>>();
            prompt.text.push_str(&format!("任务 #{} · {} · {} · 已批准写入 {:?} · 可改派成员编号 {:?}\n",e.index+1,task.title,e.kind,task.writes,alternatives));
            prompt.material(&format!("任务 #{} 的公开阻塞", e.index+1), &e.detail);
            prompt.text.push('\n');
        }
        prompt.text.push_str(r#"只返回 JSON {"decisions":[{"task":1,"action":"guide","guidance":"明确的公开处理意见"}]}。每个事件使用原任务编号一次。guide 给原成员具体指导；split 将本任务按已批准文件拆分；repair 在原范围返工；reassign 在对象中额外填 model（可改派成员编号）。只有明确的实现技术困难才用后三项，计入返工额度。权限不足、目标冲突或确实需要用户决定时用 clarify。"#);
        prompt.text.push_str(&super::dispatch::constrained_agent_request("", lead.response_limit));
        let fail = |reason: &str| {
            events
                .iter()
                .map(|e| Failure::worker(&before, e.index, FailureKind::Clarify, reason))
                .collect::<Vec<_>>()
        };
        let targets: Vec<_> = events.iter().map(|e| e.index).collect();
        {
            let mut v = run.view.lock().unwrap();
            if !can_review(run, &v)
                || v.version != before.version
                || events.iter().any(|e| !e.matches(run, &v))
            {
                return Ok(fail("原复核事件已变化，未请求主控"));
            }
            v.event(format!("主控正在合并复核 {} 项明确阻塞", events.len()));
        }
        let reply = run
            .infer(
                run.spec.main,
                &targets,
                "checkpoint",
                prompt,
                crate::live::Live::default(),
            )
            .await.map(|reply| reply.text);
        run.checkpoint()?;
        let mut v = run.view.lock().unwrap();
        if !can_review(run, &v)
            || crate::live::report_interval().is_none()
            || !same_window(&v, &before)
            || events.iter().any(|e| !e.matches(run, &v))
        {
            v.event("复核窗口已变化，迟到的指导未注入");
            return Ok(fail("复核期间任务暂停或输入变化，指导未采用"));
        }
        let answer = match reply {
            Ok(text) if !text.trim().is_empty() => {
                workspace::redact_full(&text)
            }
            Ok(_) => return Ok(fail("主控复核答复为空，未采用")),
            Err(e) => {
                return Ok(events
                    .iter()
                    .map(|ev| Failure::worker(&v, ev.index, FailureKind::Unknown, &e))
                    .collect())
            }
        };
        let (summary, failures) = decide(&run.spec,&mut v,&events,&answer);
        v.conversation.push(ConversationTurn {
            image_ids: Vec::new(),
            run_module: None,
            message_id: String::new(),
            time: now(),
            role: "assistant".into(),
            text: summary,
            model: lead.route.model.clone(),
            agent: lead.label.clone(),
        });
        v.event("复核完成，按任务应用主控决定");
        Ok(failures)
    }
}

#[derive(serde::Deserialize)]
struct Decisions {
    decisions: Vec<Decision>,
}
#[derive(serde::Deserialize)]
struct Decision {
    task: usize,
    action: String,
    guidance: String,
    model: Option<usize>,
}

fn decide(spec: &Spec, v: &mut View, events: &[Event], answer: &str) -> (String, Vec<Failure>) {
    let parsed = super::plan::parse::<Decisions>(answer).ok().filter(|d| {
        d.decisions.len() == events.len()
            && events.iter().all(|e| {
                d.decisions
                    .iter()
                    .filter(|a| a.task == e.index + 1 && !a.guidance.trim().is_empty())
                    .count()
                    == 1
            })
    });
    let mut failures = vec![];
    let mut public = vec![];
    for event in events {
        let i = event.index;
        let decision = parsed
            .as_ref()
            .and_then(|d| d.decisions.iter().find(|a| a.task == i + 1));
        let guidance = decision.map_or(answer, |a| a.guidance.as_str());
        let action = decision.map_or_else(
            || {
                if answer.trim_start().starts_with(['{', '[', '`']) {
                    "clarify"
                } else {
                    "guide"
                }
            },
            |a| a.action.as_str(),
        );
        let task = &v.cells[i].task;
        let editor = !task.writes.is_empty()
            && spec.stage(task.stage).is_ok_and(|s| s.kind == Kind::Build)
            && super::editing::technical("technical", &event.detail)
            && super::editing::technical("technical", guidance);
        let candidate = decision
            .and_then(|a| a.model)
            .filter(|m| super::repair::can_reassign(spec, v, task, *m));
        let retry = editor
            && (matches!(action, "split" | "repair")
                || action == "reassign" && candidate.is_some());
        let state = if retry {
            let c = &mut v.cells[i];
            c.state = "failed".into();
            c.note = guidance.into();
            if action == "reassign" {
                c.suggested_member = candidate;
            }
            failures.push(Failure::worker(v, i, FailureKind::Technical, guidance));
            match action {
                "split" => "按文件拆分",
                "reassign" => "申请改派",
                _ => "技术返工",
            }
        } else if action == "guide" {
            let c = &mut v.cells[i];
            c.checkpoint_feedback = guidance.into();
            c.state = "pending".into();
            c.note.clear();
            c.ended = 0;
            "补充指导"
        } else {
            failures.push(Failure::worker(v, i, FailureKind::Clarify, guidance));
            "需要确认"
        };
        public.push(format!("任务 #{} · {state}\n{guidance}", i + 1));
        v.event(format!("复核 #{} · {state}", i + 1));
    }
    // A legacy free-text response is already public guidance. Preserve the
    // original turn once, including when the batch contains several events.
    let summary = if parsed.is_none() && failures.is_empty() {
        answer.to_owned()
    } else {
        public.join("\n\n")
    };
    (summary, failures)
}

fn can_review(run: &Run, v: &View) -> bool {
    v.status == "working"
        && !run.halted()
        && !run.pause.load(Ordering::Acquire)
        && !run.append_busy.load(Ordering::Acquire)
}
fn same_window(v: &View, before: &View) -> bool {
    v.status == "working"
        && v.id == before.id
        && v.version == before.version
        && v.stage == before.stage
        && v.spec_version == before.spec_version
        && v.append_messages.last().map(|r| &r.id) == before.append_messages.last().map(|r| &r.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(attempt: usize) -> Event {
        Event {
            kind: "blocked".into(),
            detail: "缺少决定".into(),
            index: 0,
            stamp: Stamp {
                attempt,
                task_id: "stable".into(),
                ..Default::default()
            },
        }
    }

    #[test]
    fn clock_progress_never_requests_a_model_and_busy_ticks_coalesce() {
        let mut q = Queue::default();
        let mut calls = 0;
        for time in [0, 180_000, 360_000, 540_000] {
            if q.due(time, 180_000, false) {
                calls += 1;
            }
        }
        assert_eq!(calls, 0);
        q.push(event(1));
        q.push(event(1));
        assert!(q.due(720_000, 180_000, false));
        // Busy lead keeps the event pending.
        q.push(event(1));
        assert_eq!(q.drain(&[0]).len(), 1);
        q.push(event(1));
        assert!(!q.due(900_000, 180_000, true));
        q.push(event(2));
        assert!(q.due(900_001, 180_000, true));
        assert_eq!(q.drain(&[0]).len(), 1);
    }
    #[test]
    fn a_paused_module_keeps_its_event_without_holding_another_module() {
        let mut q = Queue::default();
        let mut v = View::default();
        for i in 0..2 {
            let mut ev = event(1);
            ev.index = i;
            ev.stamp.task_id = i.to_string();
            let mut t = Task::default();
            t.module = Some(super::super::modules::Assignment {
                name: i.to_string(),
                owner: true,
            });
            v.cells.push(Cell::from(t));
            q.push(ev);
        }
        v.paused_modules.push("1".into());
        assert_eq!(q.ready(&v), [0]);
        assert_eq!(q.drain(&q.ready(&v))[0].index, 0);
        assert!(q.pending() && q.ready(&v).is_empty());
        v.paused_modules.clear();
        assert_eq!(q.ready(&v), [1]);
    }
    #[test]
    fn late_guidance_cannot_cross_a_pause_receipt_or_completion() {
        let before = View {
            status: "working".into(),
            ..Default::default()
        };
        for state in [
            "paused",
            "implementationApproval",
            "testApproval",
            "done",
            "needsAction",
            "stopping",
            "cancelled",
        ] {
            let mut v = before.clone();
            v.status = state.into();
            assert!(!same_window(&v, &before));
        }
        let mut v = before.clone();
        v.set("paused", "暂停");
        v.set("working", "恢复");
        assert!(!same_window(&v, &before));
        let mut v = before.clone();
        v.append_messages.push(AppendMessage::default());
        assert!(!same_window(&v, &before));
    }
}
