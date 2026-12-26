//! A local tick never invents an event. Only an explicit request for a
//! decision can enter this queue. Worker leases are dropped before review.
use super::{evidence, limits, types::*, workspace, Run};
use crate::workbuddy::Message;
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
        let prompt = format!("这是一次协作事件复核。仅根据已批准的目标与成员公开阻塞，给出可验证的后续建议。不能扩大权限、修改文件或代替正式审查。仅返回公开指导。\n目标 {}\n{}",
            run.spec.goal,events.iter().map(|e|format!("任务 #{} · {} · {} · {}",
                e.index+1,before.cells[e.index].task.title,e.kind,e.detail)).collect::<Vec<_>>().join("\n"));
        let fail = |reason: &str| {
            events
                .iter()
                .map(|e| Failure::worker(&before, e.index, FailureKind::Clarify, reason))
                .collect::<Vec<_>>()
        };
        let targets: Vec<_> = events.iter().map(|e| e.index).collect();
        if prompt.chars().count() > 18_800 {
            run.rejected(run.spec.main, &targets, "checkpoint");
            return Ok(fail("事件证据超出单次上下文上限，请拆分任务"));
        }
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
                vec![Message {
                    role: "user".into(),
                    content: prompt,
                }],
                crate::live::Live::default(),
            )
            .await;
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
            Ok(text) if !text.trim().is_empty() && text.chars().count() <= lead.response_limit => {
                workspace::redact_full(&text)
            }
            Ok(_) => return Ok(fail("主控复核答复为空或过长，未采用")),
            Err(e) => {
                return Ok(events
                    .iter()
                    .map(|ev| Failure::worker(&v, ev.index, FailureKind::Unknown, &e))
                    .collect())
            }
        };
        for event in &events {
            let c = &mut v.cells[event.index];
            c.checkpoint_feedback = answer.clone();
            c.state = "pending".into();
            c.note.clear();
            c.ended = 0;
        }
        v.conversation.push(ConversationTurn {
            run_module: None,
            message_id: String::new(),
            time: now(),
            role: "assistant".into(),
            text: answer,
            model: lead.route.model.clone(),
            agent: lead.label.clone(),
        });
        v.event("复核完成，指导仅用于提出问题的任务");
        Ok(vec![])
    }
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
