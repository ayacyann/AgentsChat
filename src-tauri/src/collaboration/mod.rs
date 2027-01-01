//! Desktop-only workflow host. Models propose structured tasks and edits.
//! Only this module can authorize transitions, tests and final file writes.
mod accounting;
pub(crate) mod brief;
mod checks;
mod context;
mod continuation;
mod delivery;
mod deliverable;
mod dispatch;
mod editing;
mod entry;
mod evidence;
mod external;
mod followup;
mod implementation;
mod ledger;
mod local_command;
pub(crate) mod modules;
pub(crate) mod limits;
mod order;
mod plan;
mod pulse;
mod repair;
mod review;
mod settlement;
mod slides;
mod status;
mod types;
mod worker;
mod workspace;

use context::Prompt;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::Duration,
};
pub(crate) use types::now;
use types::*;
pub(crate) use workspace::{redact, redact_full};
use workspace::{Diff, Workspace};

fn verbatim_turn_present(current: &str, turn: &str) -> bool {
    if turn.is_empty() {
        return false;
    }
    for (start, _) in current.match_indices(turn) {
        let before = current[..start].chars().next_back();
        let end = start + turn.len();
        let after = current[end..].chars().next();
        let adjacent_word = |ch: Option<char>| ch.is_some_and(|value| value.is_alphanumeric());
        if !adjacent_word(before) && !adjacent_word(after) {
            return true;
        }
    }
    false
}

static RUNS: LazyLock<Mutex<HashMap<String, Arc<Run>>>> = LazyLock::new(Default::default);

// At real process exit the DOM (and often the active room) has gone away.
// Inspect the host's current slots, not the last polled copy of a View.
pub(crate) fn collect_interrupted(outputs: &mut Vec<crate::live::interrupted::Snapshot>) {
    let Ok(runs) = RUNS.lock() else { return };
    let active: Vec<_> = runs.values().cloned().collect();
    drop(runs);
    for run in active {
        let Ok(view) = run.view.lock() else { continue };
        if view.terminal() || run.stop.load(Ordering::Acquire) {
            continue;
        }
        run.live.collect_interrupted(&view.project_id, &view.room_id, &view.id, outputs,
            |slot, started| {
                if slot == 0 { return Some(String::new()); }
                let cell = view.cells.get(slot - 1)?;
                (cell.state == "busy" && cell.started <= started)
                    .then(|| cell.task.task_id.clone())
            });
    }
}

struct Run {
    fact_key: Mutex<String>,
    continuation: Mutex<continuation::Verified>,
    spec: Spec,
    view: Mutex<status::TrackedView>,
    live: crate::live::Board,
    work: Mutex<Workspace>,
    command_gate: tokio::sync::Mutex<()>,
    locks: Mutex<Vec<File>>,
    stop: Arc<AtomicBool>,
    pause: AtomicBool,
    append_busy: Arc<AtomicBool>,
    guidance: Mutex<Vec<(String, String)>>,
}
struct AppendGuard(Arc<AtomicBool>);
impl Drop for AppendGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}
fn find(id: &str) -> Res<Arc<Run>> {
    RUNS.lock()
        .unwrap()
        .get(id)
        .cloned()
        .ok_or_else(|| "本轮执行已离线。可从已保存的任务清单恢复计划。".into())
}
impl Run {
    fn new(mut spec: Spec) -> Res<Arc<Self>> {
        spec.validate()?;
        Self::open_validated(spec)
    }
    fn open_validated(mut spec: Spec) -> Res<Arc<Self>> {
        let dir = workspace::root(&spec.root)?;
        spec.root = workspace::display_root(&dir);
        if !spec.report_source_id.is_empty() {
            ledger::check_report_source(&spec)?;
        }
        if spec.project_id.is_empty() && spec.room_id.is_empty() {
            // Old desktop callers without a room get a private one for this run.
            spec.project_id = evidence::digest(&spec.root);
            spec.room_id = uuid::Uuid::new_v4().to_string();
        }
        spec.brief_text = brief::material(&spec)?;
        if spec.brief.compact {
            // Preserve archived jobs, only omit their historical turns from this new invocation.
            spec.agent_context.clear();
        }
        let locks = workspace::lock_root(&dir)?;
        let index = workspace::scan(&dir, &spec.rules)?;
        let entry = entry::Graph::detect(&spec, &dir, &index);
        let mut view = View {
            entry_paths: entry.paths(),
            id: uuid::Uuid::new_v4().to_string(),
            project_id: spec.project_id.clone(),
            room_id: spec.room_id.clone(),
            started: now(),
            file_count: index.files.len(),
            max_rollback: spec.max_rollback,
            agent_context: spec.agent_context.clone(),
            ..Default::default()
        };
        if index.limited {
            view.event("项目较大，文件清单只包含部分可见文件。")
        }
        let mut work = Workspace::new(dir, index);
        work.entry = entry;
        let run_id = view.id.clone();
        Ok(Arc::new(Self {
            fact_key: Default::default(),
            continuation: Default::default(),
            spec,
            view: Mutex::new(status::TrackedView::new(view)),
            live: crate::live::Board::for_run(run_id),
            work: Mutex::new(work),
            command_gate: Default::default(),
            locks: Mutex::new(locks),
            stop: Default::default(),
            pause: AtomicBool::new(false),
            append_busy: Arc::new(AtomicBool::new(false)),
            guidance: Mutex::new(Vec::new()),
        }))
    }
    // A historical task is untrusted input, never an execution lease.
    // Reacquire the directory and use a new id with no prior approvals,
    // file contents, test results, counters or model output.
    fn restore_plan(mut spec: Spec, mut tasks: Vec<Task>) -> Res<Arc<Self>> {
        spec.validate_snapshot()?;
        let run = Self::open_validated(spec)?;
        plan::check_layout(&run.spec, &tasks)?;
        // Allocate once even when the draft still needs path corrections.
        // Old clients may supply no task id. The two steps of a command
        // confirmation must bind the exact same task on both submissions.
        for task in &mut tasks {
            if uuid::Uuid::parse_str(&task.task_id).is_err() {
                task.task_id = uuid::Uuid::new_v4().to_string();
            }
        }
        let mut checked = tasks.clone();
        let (validation, targets) = {
            let work = run.work.lock().unwrap();
            let validation = plan::validate(&run.spec, &work, &mut checked);
            let targets = deliverable::targets(&work, if validation.is_ok() { &checked } else { &tasks });
            (validation, targets)
        };
        let mut view = run.view.lock().unwrap();
        view.planned_targets = targets;
        match validation {
            Ok(()) => {
                view.cells = checked.into_iter().map(Cell::from).collect();
                view.set(
                    "plan",
                    "原计划已恢复。请核对分工和文件范围，批准后开始执行。",
                );
            }
            Err(reason) => {
                // Missing inputs, a changed permission or an unfinished edit
                // must be correctable in the normal path editor. decide()
                // always validates the full plan again before reading files.
                view.cells = tasks.into_iter().map(Cell::from).collect();
                view.set("plan", format!("原计划已载入，请先调整 · {reason}"));
            }
        }
        drop(view);
        Ok(run)
    }
    /// Recreate an interrupted run while retaining the public task history.
    /// The execution lease and authorization are always rebuilt from the
    /// current project, so an old View is only a checkpoint for scheduling and
    /// display, never a permission grant.
    fn resume(spec: Spec, tasks: Vec<Task>, previous: View) -> Res<Arc<Self>> {
        if tasks.iter().any(|t| t.enabled && external::requested(t))
            || previous.cells.iter().any(|c| !c.external_reads.is_empty() || !c.command_results.is_empty())
        {
            return Err("包含外部路径或本机命令，须恢复计划后重新批准，不会自动执行".into());
        }
        if previous.preview_written && !previous.files_applied {
            return Err("原预览备份已离线，请人工核对项目文件后重新规划。不会自动覆盖或回滚。".into());
        }
        let run = Self::new(spec)?;
        plan::check_layout(&run.spec, &tasks)?;
        let mut checked = tasks;
        let preconditions;
        {
            let mut work = run.work.lock().unwrap();
            plan::validate(&run.spec, &work, &mut checked)?;
            review::validate(&run.spec,&mut checked)?;
            preconditions = match work.freeze_approved(&run.spec, &checked, 0, &[]) {
                Ok(()) => Some(work.preflight(&checked)),
                // An interrupted run cannot supply fresh read receipts. Keep
                // the history but give the user an editable plan, not a loop
                // that retries an approval they cannot grant on this screen.
                Err(ActionError::FileAccess { .. }) => None,
                Err(error) => return Err(error.into_message()),
            };
        }
        let mut view = run.view.lock().unwrap();
        if preconditions.is_none() {
            view.planned_targets = deliverable::targets(&run.work.lock().unwrap(), &checked);
        }
        view.cells = checked.into_iter().map(Cell::from).collect();
        view.source_run_id = previous.id.clone();
        // Only public history crosses the process boundary. In particular, a
        // similar title/index is not proof of any prior acceptance or permission.
        for (index, cell) in view.cells.iter_mut().enumerate() {
            let old = previous.cells.iter().find(|old| old.task.task_id == cell.task.task_id)
                .or_else(|| previous.cells.get(index).filter(|old|
                    old.task.task_id.is_empty() && old.task.title == cell.task.title
                        && old.task.stage == cell.task.stage));
            if let Some(old) = old {
                cell.responses = old.responses.clone();
                cell.repairs = old.repairs;
                cell.corrections = old.corrections;
                for response in &mut cell.responses {
                    response.accepted = false;
                }
                if !old.output.is_empty() && !cell.responses.iter().any(|r| r.text == old.output) {
                    cell.responses.push(AgentResponse {
                        time: old.ended, attempt: old.attempt, model: old.actual.clone(),
                        kind: "history".into(), text: old.output.clone(), accepted: false,
                        evidence: None,
                    });
                }
            }
        }
        view.resolved = previous.resolved;
        view.resolved.extend(previous.failures);
        view.tests = previous.tests;
        for proof in &mut view.tests { proof.current = false; }
        view.rollback_count = previous.rollback_count.min(run.spec.max_rollback);
        view.round = view.rollback_count;
        view.conversation = previous.conversation;
        if !run.spec.brief.compact {
            // A restored room can contain earlier, inactive members as well.
            // Never overwrite that merged context with the last run alone.
            for (key, history) in previous.agent_context {
                let turns = view.agent_context.entry(key).or_default();
                for item in history {
                    if !turns.iter().any(|turn| turn.time == item.time && turn.role == item.role
                        && turn.text == item.text && turn.model == item.model && turn.agent == item.agent) {
                        turns.push(item);
                    }
                }
                turns.sort_by_key(|turn| turn.time);
            }
        }
        if let Some(checks) = preconditions {
            evidence::begin(&run.spec, &mut view, &run.work.lock().unwrap());
            view.preconditions = checks;
            view.set("working", "已恢复原计划，历史答复仅供参考，重新生成候选并核验全部启用任务");
        } else {
            view.set("plan", "部分文件需要重新确认。点击批准，选择授权读取或移除文件。尚未调用模型。");
        }
        drop(view);
        Ok(run)
    }
    fn snapshot(&self) -> View {
        let mut v = self.view.lock().unwrap().clone();
        v.can_write_held = self.can_write_held(&v);
        v.delivery_options = self.delivery_options(&v);
        if self.spec.module_mode { v.modules = modules::status(&v); }
        v
    }
    fn publish(view: &mut View, item: AppendMessage) {
        if let Some(old) = view.append_messages.iter_mut().find(|r| r.id == item.id) {
            if !matches!(old.status.as_str(), "applied"|"failed"|"stopped"|"cancelled"|"unknown")
                || (old.guidance == "queued" && item.guidance == "adopted") {
                *old = item;
            }
            return;
        }
        if view.append_messages.len() >= 50 { view.append_messages.remove(0); }
        view.append_messages.push(item);
    }
    fn append_status(&self, id: &str, status: &str, version: u32, error: impl Into<String>) -> bool {
        let mut view = self.view.lock().unwrap();
        // The bounded UI list may already have evicted this active request.
        // Never fabricate a receipt without its durable binding and original time.
        let mut record = match view.append_messages.iter().find(|r| r.id == id).cloned() {
            Some(record) => record,
            None => match ledger::receipt(&view.id, &view.project_id, &view.room_id, id) {
                Ok(record) => record,
                Err(e) => { view.event(e); return false; }
            }
        };
        record.updated = now();
        record.status = status.into();
        record.version = version;
        record.error = error.into();
        record.image_not_sent = status == "failed" && crate::agents::is_image_preflight_error(&record.error);
        Self::settle(&mut view, record);
        view.append_messages.iter().any(|r| r.id == id && r.status == status)
    }
    fn settle(view: &mut View, mut record: AppendMessage) {
        match ledger::update(&record) {
            Ok(canonical) => record = canonical,
            Err(error) => {
                record.status = "unknown".into();
                record.image_not_sent = false;
                record.error = error;
            }
        }
        Self::publish(view, record);
    }
    fn adopt(view: &mut View, ids: &[String]) {
        for id in ids {
            let Ok(mut record) = ledger::receipt(&view.id,&view.project_id,&view.room_id,id) else {continue};
            if record.status == "applied" && record.guidance == "queued" {
                record.guidance = "adopted".into();
                Self::settle(view,record);
                view.event("主控追加指导已交给新派发的任务");
            }
        }
    }
    fn context_key(member: &Member) -> String {
        // A route may intentionally be assigned to two different members.
        // Keep their sessions separate while allowing the same member to carry
        // context into a later task in the same room.
        format!("{}::{}", member.label, member.route.id)
    }
    fn remember_agent_turn_at(
        &self,
        key: &str,
        agent: &str,
        role: &str,
        model: &str,
        text: &str,
        time: u64,
        module: Option<&str>,
    ) {
        let mut view = self.view.lock().unwrap();
        let history = view.agent_context.entry(key.to_owned()).or_default();
        history.push(ConversationTurn {
            image_ids: Vec::new(),
            run_module: module.map(str::to_owned),
            message_id: String::new(),
            time,
            role: role.into(),
            // The writing guideline never clips the stored public turn.
            text: text.to_owned(),
            model: model.to_owned(),
            agent: agent.to_owned(),
        });
    }
    fn remember_agent_turn(&self, key: &str, agent: &str, role: &str, model: &str, text: &str) {
        self.remember_agent_turn_at(key, agent, role, model, text, now(), None);
    }
    /// Remove a provider turn which failed host-side validation before it was
    /// accepted as public workflow history. Keeping malformed plan JSON in a
    /// later correction request only consumes context budget and can turn a
    /// recoverable format error into an unrelated context-overflow block.
    fn forget_agent_turn(&self, key: &str, role: &str, text: &str) -> bool {
        let mut view = self.view.lock().unwrap();
        let Some(history) = view.agent_context.get_mut(key) else {
            return false;
        };
        let Some(last) = history.last() else {
            return false;
        };
        if last.role != role || last.text != text {
            return false;
        }
        history.pop();
        true
    }
    /// A user follow-up belongs to the whole current project session. Keep one
    /// copy in every member's private context so the next task receives the
    /// same request while each agent's replies remain isolated by its key.
    fn remember_user_turn_for_members(&self, text: &str, time: u64) {
        for member in self.spec.members.clone() {
            self.remember_agent_turn_at(
                &Self::context_key(&member),
                &member.label,
                "user",
                &member.route.model,
                text,
                time,
                None,
            );
        }
    }
    fn agent_context(&self, key: &str) -> String {
        self.view
            .lock()
            .unwrap()
            .agent_context
            .get(key)
            .map(|turns| {
                turns
                    .iter()
                    .map(|turn| {
                        let who = if turn.agent.is_empty() {
                            turn.model.as_str()
                        } else {
                            &turn.agent
                        };
                        format!("{}（{}）：{}", who, turn.model, turn.text)
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default()
    }
    /// Build the provider history without repeating a public turn that is
    /// already present verbatim in the current complete handoff. This is a
    /// lossless deduplication. If the current request does not contain the
    /// exact text, the historical turn remains in the request.
    fn agent_context_for_request(&self, key: &str, current: &str, module: Option<&str>) -> String {
        self.view
            .lock()
            .unwrap()
            .agent_context
            .get(key)
            .map(|turns| {
                let mut seen = HashSet::new();
                turns
                    .iter()
                    // Cross-module dependencies are delivered by worker::context,
                    // never as another module's private drafts for this member.
                    .filter(|turn| module.is_none() || turn.run_module.is_none() || turn.run_module.as_deref() == module)
                    // Exact duplicate turns carry no additional constraint or
                    // evidence. Preserve the first occurrence and remove only
                    // byte-for-byte duplicates so ordering and full text stay
                    // lossless while repeated retries do not consume budget.
                    .filter(|turn| seen.insert((
                        turn.run_module.as_deref(),
                        turn.role.as_str(),
                        turn.agent.as_str(),
                        turn.model.as_str(),
                        turn.text.as_str(),
                    )))
                    .filter(|turn| turn.text.is_empty() || !verbatim_turn_present(current, &turn.text))
                    .map(|turn| {
                        let who = if turn.agent.is_empty() {
                            turn.model.as_str()
                        } else {
                            &turn.agent
                        };
                        format!("{}（{}）：{}", who, turn.model, turn.text)
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default()
    }
    fn halted(&self) -> bool {
        self.stop.load(Ordering::Acquire)
    }
    fn checkpoint(&self) -> Res<()> {
        if self.halted() {
            Err("已停止本轮执行".into())
        } else {
            Ok(())
        }
    }
    async fn ready(&self) -> Res<()> {
        while self.pause.load(Ordering::Acquire) {
            self.checkpoint()?;
            tokio::time::sleep(Duration::from_millis(100)).await
        }
        self.checkpoint()
    }
    fn finish(&self, status: &str, reason: impl Into<String>) {
        {
            let mut v = self.view.lock().unwrap();
            if v.terminal() {
                return;
            }
            let mut reason = reason.into();
            if matches!(status, "failed" | "cancelled" | "partial" | "interrupted")
                && v.cells.iter().any(|c| !c.task.commands.is_empty()) && !v.snapshot_id.is_empty()
            {
                reason.push_str("。已执行的本机命令可能改变真实文件，其影响不能自动撤销。");
            }
            for c in &mut v.cells {
                if matches!(c.state.as_str(), "busy" | "queued" | "pending" | "checkpoint") {
                    c.state = "cancelled".into();
                    c.ended = now();
                }
            }
            // Expose the terminal result and the rollback outcome together.
            // A poller stops fetching snapshots once it sees a terminal run.
            let mut work = self.work.lock().unwrap();
            let withdraw = matches!(status, "cancelled" | "failed" | "partial" | "interrupted");
            let rollback = if withdraw {
                work.rollback_preview()
            } else {
                work.keep_preview();
                Ok(())
            };
            if let Err(error) = rollback {
                v.preview_written = true;
                reason.push_str(&format!("。本轮写入未完全撤回，请人工核对，已保留外部修改 · {error}"));
            } else {
                if withdraw && v.preview_written {
                    reason.push_str("。已撤回本轮写入");
                }
                v.preview_written = false;
            }
            drop(work);
            v.set(status, reason);
            if status == "failed" || (status == "cancelled" && !v.snapshot_id.is_empty()) {
                v.summary = delivery::report(&v, &v.message);
            }
        }
        // A successful terminal run still owns the only authoritative
        // before/after snapshots for its change rows.  Release the directory
        // lease, but retain the in-memory overlay so `flow_diff` can inspect
        // the exact candidate that was approved and applied.  Failed,
        // cancelled, and interrupted runs deliberately discard snapshots.
        if status == "done" {
            self.release_locks();
        } else {
            self.release_workspace();
        }
        self.mark_ended();
    }
    fn mark_ended(&self) {
        let mut v = self.view.lock().unwrap();
        if let Err(error) = ledger::end(&v.id) { v.event(error); }
        drop(v);
        self.record_facts();
    }
    fn release_workspace(&self) {
        let mut w = self.work.lock().unwrap();
        w.clear_base();
        w.changes.clear();
        w.slices.clear();
        w.preview_backup.clear();
        w.index.files.clear();
        drop(w);
        self.release_locks();
    }
    fn release_locks(&self) {
        let mut work = self.work.lock().unwrap();
        work.before_repair = None;
        // Completed runs only need the masked before/after pair for diffs.
        work.forget_protected();
        work.external_locks.clear();
        work.approved_commands.clear();
        drop(work);
        self.locks.lock().unwrap().clear();
    }
    /// A failed revision must invalidate the old, unapproved checklist.
    /// Keeping it in `plan` would let the user approve a plan after an
    /// explicit constraint or context failure, while the run still held the
    /// directory lease. Preserve the report as a saved terminal checkpoint
    /// and release all workspace state so a fresh plan can be created safely.
    fn save_failed_revision(&self, error: &str) {
        {
            let mut view = self.view.lock().unwrap();
            if view.terminal() || view.status != "plan" {
                return;
            }
            view.set(
                "saved",
                format!(
                    "追加重规划失败，原计划未修改。失败报告已保留并释放目录 · {}",
                    workspace::redact(error, 600)
                ),
            );
        }
        self.release_workspace();
        self.mark_ended();
    }
    fn failed(&self, e: String) {
        if self.halted() {
            self.finish("cancelled", "已停止本轮执行")
        } else {
            self.finish("failed", workspace::redact(&e, 1200))
        }
    }
    fn start(self: &Arc<Self>, planning: Option<crate::pictures::Pictures>) {
        let owner = self.clone();
        tauri::async_runtime::spawn(async move {
            let run = owner.clone();
            let job = tokio::spawn(async move {
                if let Some(pictures) = planning {
                    dispatch::generate(run, pictures).await
                } else {
                    dispatch::execute(run).await
                }
            })
            .await;
            match job {
                Ok(Ok(())) => owner.record_facts(),
                Ok(Err(e)) => owner.failed(e),
                Err(_) => owner.failed("执行器意外退出".into()),
            }
        });
    }
    #[cfg(test)]
    fn decide(&self, tasks: Option<Vec<Task>>) -> Result<(), ActionError> {
        self.decide_approved(tasks, None)
    }
    #[cfg(test)]
    fn decide_approved(&self, tasks: Option<Vec<Task>>, grant: Option<&str>) -> Result<(), ActionError> {
        let version = self.view.lock().unwrap().version;
        self.approve_plan(tasks, grant, version, false)
    }
    #[cfg(test)]
    fn approve_plan(&self, tasks: Option<Vec<Task>>, grant: Option<&str>, version: u32, write: bool) -> Result<(), ActionError> {
        self.approve_action(tasks, grant, version, if write { "approve_write" } else { "approve" })
    }
    #[cfg(test)]
    fn approve_action(&self, tasks: Option<Vec<Task>>, grant: Option<&str>, version: u32, action: &str) -> Result<(), ActionError> {
        self.approve_with_reads(tasks, grant, version, action, &[])
    }
    fn approve_with_reads(&self, tasks: Option<Vec<Task>>, grant: Option<&str>, version: u32, action: &str, read_grants: &[String]) -> Result<(), ActionError> {
        let write = matches!(action, "approve_write" | "approve_write_refresh");
        let refresh = matches!(action, "approve_refresh" | "approve_write_refresh");
        brief::check(&self.spec)?;
        let mut view = self.view.lock().unwrap();
        if view.status != "plan" || view.version != version || self.append_busy.load(Ordering::Acquire) {
            return Err("计划不再等待批准".into());
        }
        let mut tasks =
            tasks.unwrap_or_else(|| view.cells.iter().map(|c| c.task.clone()).collect());
        for (task, cell) in tasks.iter_mut().zip(&view.cells) {
            if uuid::Uuid::parse_str(&task.task_id).is_err() {
                task.task_id = cell.task.task_id.clone();
            }
        }
        let mut work = self.work.lock().unwrap();
        let spec = view.execution_spec(&self.spec);
        plan::validate(&spec, &work, &mut tasks)?;
        modules::check_holds(&view, &tasks)?;
        review::validate(&spec, &mut tasks)?;
        if view.case_test.is_some() && !tasks.iter().any(|t| t.enabled && t.criteria.iter().any(|c| c.required)) {
            return Err("本轮不再需要异常情况测试。请恢复项目测试方式后再批准。".into());
        }
        if write {
            if self.spec.delivery_mode != Some(DeliveryMode::Implement) {
                return Err("只有直接实施可随计划批准本轮写入".into());
            }
            implementation::local_targets(&tasks)?;
        }
        if refresh && view.reusable_task_ids.is_empty() {
            return Err("当前计划没有可复核的只读成果，请按当前分工批准。".into());
        }
        let commands = external::approve(&self.spec, &view, &tasks, grant, action)?;
        work.entry.recheck(&self.spec, &work.root, &work.index)?;
        work.freeze_approved(&spec, &tasks, version, read_grants)?;
        let preconditions = work.preflight(&tasks);
        // A `candidate` is an explicitly declared output of an earlier task.
        // It is allowed at approval time because the producer has not run yet.
        // Unknown, failed and blocked prerequisites still stop approval.
        let problem = preconditions.iter().find(|item| item.status != "passed" && item.status != "candidate").map(|item| {
            (item.status.clone(), item.task, item.path.clone(), item.evidence.clone())
        });
        if let Some((problem_status, problem_task, problem_path, problem_evidence)) = problem {
            work.clear_base();
            work.external_locks.clear();
            view.preconditions = preconditions;
            view.event(format!(
                "关键前置检查{} · 任务 #{} · {}",
                if problem_status == "unknown" { "未知" } else { "未通过" },
                problem_task,
                problem_path
            ));
            return Err(format!("关键前置检查未通过 · 任务 #{problem_task} · {problem_path} · {problem_evidence}").into());
        }
        let mut next = view.clone();
        next.planned_targets = deliverable::targets(&work, &tasks);
        next.preconditions = preconditions;
        next.cells = tasks.into_iter().map(Cell::from).collect();
        evidence::begin(&self.spec, &mut next, &work);
        let mut prior = self.continuation.lock().unwrap();
        let message = if prior.is_empty() {
            "计划已确认，按依赖准备执行".to_owned()
        } else {
            let inputs = continuation::Inputs::Approved(&work);
            let review = continuation::Review::check(&self.spec, &next, &prior, inputs)?;
            if review.needs_approval(refresh) {
                // The old click covered fewer calls. Keep the edits, but drop
                // frozen inputs, locks and the old version's external grant.
                work.clear_base();
                work.external_locks.clear();
                view.cells = next.cells;
                view.planned_targets = next.planned_targets;
                view.preconditions = next.preconditions;
                review.revise(&mut view, &mut prior);
                return Err(ActionError::Revised(view.message.clone()));
            }
            let kept = review.reuse(&self.spec, &mut next, &prior)?;
            prior.clear();
            format!("已重新核验并沿用 {kept} 项只读成果，继续剩余任务")
        };
        next.rerun_reasons.clear();
        next.reusable_task_ids.clear();
        next.remember_assignments();
        if self.spec.delivery_mode == Some(DeliveryMode::Implement) {
            next.record_implementation(write);
        }
        next.set("working", message);
        work.approved_commands = commands;
        if write {
            next.event("已授权直接实施 · 按本次批准的分工写入项目文件，仍需验收");
        }
        **view = next;
        Ok(())
    }
    fn commit(&self) -> Res<()> {
        self.write_candidate(false, false)
    }
    fn preview_write(&self) -> Res<()> {
        self.write_candidate(true, false)
    }
    fn write_candidate(&self, preview: bool, held: bool) -> Res<()> {
        // Always take the view before the workspace, including failed writes.
        let mut v = self.view.lock().unwrap();
        let mut w = self.work.lock().unwrap();
        let result = (|| -> Res<()> {
            let tasks = self.check_write(&mut v, &w)?;
            if preview {
                w.preview_apply(&self.spec, &tasks)?;
                v.preview_written = true;
                if held {
                    v.summary = delivery::report(&v, "");
                    v.set("needsAction", "已写入本地预览 · 审查仍待处理，请检查实际效果并补验。");
                } else {
                    v.set("preview", "已写入本地预览。仍需验收，放弃或失败会尝试回滚。");
                }
            } else {
                v.blockers = evidence::blockers(&self.spec, &v);
                if !v.blockers.is_empty() {
                    return Err(v.blockers.join("、"));
                }
                for p in v.tests.iter().filter(|p| p.current) {
                    checks::verify(&v.execution_spec(&self.spec), &w, &self.stop, &p.material_id)?;
                }
                w.apply(&self.spec, &tasks)?;
                v.accepted_snapshot = v.snapshot_id.clone();
                v.files_applied = true;
            }
            Ok(())
        })();
        if let Err(e) = &result {
            v.preview_written = !w.preview_backup.is_empty();
            if held {
                v.set("needsAction", e.clone());
            } else if e.contains("测试副本依赖") {
                let issue = Failure::new(&v, FailureKind::TestEvidence, e);
                repair::hold(&self.spec, &mut v, vec![issue]);
            } else {
                v.set("preview", e.clone());
            }
        }
        drop(w);
        drop(v);
        if result.is_ok() && !preview {
            let outside = self.view.lock().unwrap().changes.iter().any(|c| external::absolute(&c.path));
            self.finish("done", if outside { "已验收并写入所列位置，含项目外部文件" } else { "已验收并写入项目目录" });
        }
        result
    }
}

// Use just the native folder chooser. Registering a global JavaScript
// dialog shim would change the return type of legacy window.confirm.
#[tauri::command]
pub async fn choose_project(window: tauri::Window) -> Res<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("选择 AgentsChat 项目")
            .set_parent(&window)
            .pick_folder()
            .map(|p| workspace::display_root(&p))
    })
    .await
    .map_err(|_| "无法打开目录选择器，请粘贴项目路径。".into())
}
#[tauri::command]
pub async fn project_info(path: String) -> Res<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = workspace::root(&path)?;
        let name = root
            .file_name()
            .ok_or("无法识别项目名称")?
            .to_string_lossy()
            .to_string();
        Ok(json!({"path":workspace::display_root(&root),"name":name}))
    })
    .await
    .map_err(|_| "项目检查失败")?
}

#[tauri::command]
pub async fn open_local_project_directory(path: String) -> Res<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::path::PathBuf::from(path.trim().trim_matches('"'));
        if !path.is_dir() {
            return Err("本地项目目录不存在或不是文件夹".into());
        }
        tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| String::from("打开本地项目目录失败"))?
}
fn register(run: &Arc<Run>) -> Res<View> {
    let view = run.snapshot();
    {
        let mut map = RUNS.lock().unwrap();
        if map.len() >= 40 {
            map.retain(|_, r| !r.view.lock().unwrap().terminal())
        }
        if map.len() >= 12
            && map
                .values()
                .filter(|r| !r.view.lock().unwrap().terminal())
                .count()
                >= 12
        {
            return Err("请先结束部分项目任务".into());
        }
        brief::check(&run.spec)?;
        ledger::register(&view, &run.spec.root)?;
        map.insert(view.id.clone(), run.clone());
    }
    Ok(view)
}
#[tauri::command]
pub async fn flow_plan(
    spec: Spec, mut origin: Option<ledger::Origin>, images: Option<Vec<crate::pictures::Upload>>,
) -> Res<View> {
    let pictures = crate::pictures::Pictures::prepare(&spec.member(spec.main)?.route, images).await?;
    if let Some(source) = &mut origin {
        source.image_ids = pictures.ids();
    }
    if let Some(source) = &origin {
        let root = workspace::display_root(&workspace::root(&spec.root)?);
        let record = ledger::successor(&spec, &root, source, None)?;
        if let Some(id) = record.successor {
            return Ok(find(&id)?.snapshot());
        }
    }
    let run = tauri::async_runtime::spawn_blocking(move || Run::new(spec))
        .await.map_err(|_| "项目读取失败")??;
    run.view.lock().unwrap().set("planning", "主控正在根据目录和模型池拆分目标");
    let view = register(&run)?;
    if let Some(source) = origin {
        let record = match ledger::successor(&run.spec,&run.spec.root,&source,Some(&view.id)) {
            Ok(record) => record,
            Err(e) => {
                RUNS.lock().unwrap().remove(&view.id);
                return Err(e);
            }
        };
        let prior = find(&source.run_id).ok().map(|r| r.snapshot());
        let mut v = run.view.lock().unwrap();
        v.source_run_id = source.run_id.clone();
        v.conversation = prior.map(|p| p.conversation).unwrap_or_default();
        v.conversation.push(ConversationTurn {
            image_ids: source.image_ids,
            run_module: None,
            message_id: source.message_id, time: record.sent_at, role: "user".into(),
            text: source.message, model: String::new(), agent: "用户".into(),
        });
        Run::publish(&mut v,record);
    } else if !pictures.is_empty() {
        run.view.lock().unwrap().conversation.push(ConversationTurn {
            image_ids: pictures.ids(), run_module: None,
            message_id: view.id.clone(), time: view.started, role: "user".into(),
            text: run.spec.goal.clone(), model: String::new(), agent: "用户".into(),
        });
    }
    let view = run.snapshot();
    run.start(Some(pictures));
    Ok(view)
}
#[tauri::command]
pub async fn flow_restore_plan(spec: Spec, tasks: Vec<Task>, previous: Option<View>, reuse_task_ids: Option<Vec<String>>) -> Res<View> {
    let run = tauri::async_runtime::spawn_blocking(move || {
        let run = Run::restore_plan(spec, tasks)?;
        if let Some(old) = previous {
            continuation::attach(&run, old, reuse_task_ids.as_deref())?;
        }
        Ok::<_, String>(run)
    })
        .await
        .map_err(|_| "无法重新检查项目目录，请确认目录仍然可用")??;
    register(&run)
}
#[tauri::command]
pub async fn flow_resume(spec: Spec, tasks: Vec<Task>, previous: View) -> Res<View> {
    let run = tauri::async_runtime::spawn_blocking(move || Run::resume(spec, tasks, previous))
        .await
        .map_err(|_| "无法继续检查项目目录，请确认目录仍然可用")??;
    let view = register(&run)?;
    if view.status == "working" {
        run.start(None);
    }
    Ok(view)
}
#[tauri::command]
pub async fn flow_live(id: String, known: Vec<u64>) -> Res<Vec<crate::live::Frame>> {
    Ok(find(&id)?.live.frames(&known))
}

#[tauri::command]
pub async fn flow_status(id: String, known: Option<String>) -> Res<Option<status::Status>> {
    Ok(find(&id)?.poll_status(known.as_deref()))
}

#[tauri::command]
pub async fn flow_reasoning(
    id: String, version: u32, member: usize, route_id: String, reasoning: Option<String>,
) -> Res<View> {
    let run = find(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        run.set_reasoning(version, member, &route_id, reasoning)
    }).await.map_err(|_| "无法核对思考等级")?
}

#[tauri::command]
pub async fn flow_receipt(id: String, project_id: String, room_id: String, message_id: String) -> Res<AppendMessage> {
    ledger::receipt(&id,&project_id,&room_id,&message_id)
}

/// Register the intent before adding a user turn, revising a plan or asking a model.
#[tauri::command]
pub async fn flow_message(
    id: String, message: String, sent_at: u64, message_id: String,
    project_id: String, room_id: String, retry_of: Option<String>,
    images: Option<Vec<crate::pictures::Upload>>,
) -> Res<View> {
    let run = find(&id)?;
    let pictures = crate::pictures::Pictures::prepare(&run.spec.member(run.spec.main)?.route, images).await?;
    let append_id = message_id.clone();
    let text = message.trim().to_owned();
    let origin = ledger::Origin { run_id: id, message_id, sent_at, message, retry_of, image_ids: pictures.ids() };
    let before = run.snapshot();
    let (receipt, first) = ledger::claim(&origin,&project_id,&room_id,before.version)?;
    if !first {
        let mut v = run.snapshot();
        Run::publish(&mut v,receipt);
        return Ok(v);
    }
    Run::publish(&mut run.view.lock().unwrap(),receipt);
    if run.append_busy.compare_exchange(false,true,Ordering::AcqRel,Ordering::Acquire).is_err() {
        let reason = "另一条追加消息正在处理，本条未发送";
        run.append_status(&append_id,"failed",before.version,reason);
        return Err(reason.into());
    }
    let _append_guard = AppendGuard(run.append_busy.clone());
    // A planning run can receive guidance too. Wait for the plan transition
    // to finish, then apply the message to the resulting plan in this same
    // run instead of forcing the user to open another conversation.
    let mut before = run.snapshot();
    while before.status == "planning" {
        if run.halted() {
            run.append_status(&append_id, "stopped", before.version, "当前任务已停止");
            return Err("当前任务已停止，无法继续发送指导".into());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
        before = run.snapshot();
    }
    if before.terminal() || matches!(before.status.as_str(),"stopping"|"applying"|"reporting") {
        run.append_status(&append_id,"stopped",before.version,"原轮已停止，未投递");
        return Err("原轮已停止，未投递".into());
    }
    let user_time = sent_at;
    let lead = run.spec.member(run.spec.main)?.route.clone();
    let lead_member = run.spec.member(run.spec.main)?;
    let lead_key = Run::context_key(lead_member);
    let previous_context = run.agent_context(&lead_key);
    if !run.append_status(&append_id, "processing", before.version, "") {
        return Err("无法确认原轮投递状态，已停止发送。请先核对原消息。".into());
    }
    {
        let mut view = run.view.lock().unwrap();
        if run.halted() {
            let error = "当前任务已停止，追加消息未应用";
            drop(view);
            run.append_status(&append_id, "stopped", before.version, error);
            return Err(error.into());
        }
        view.conversation.push(ConversationTurn {
            image_ids: pictures.ids(),
            run_module: None,
            message_id: append_id.clone(),
            // Keep the original send time instead of the time spent waiting
            // for a planning or CLI queue. This preserves strict ordering
            // when a second message is sent before the first one returns.
            time: user_time,
            role: "user".into(),
            text: text.clone(),
            model: String::new(),
            agent: "用户".into(),
        });
        view.event("追加消息已入队");
    }
    // A rejected image prompt must not turn into a text-only instruction
    // through the next member's conversation history.
    let with_pictures = !pictures.is_empty();
    if !with_pictures {
        run.remember_user_turn_for_members(&text, user_time);
    }
    if before.status == "plan" {
        if run.halted() {
            let error = "当前任务已停止，追加消息未应用";
            run.append_status(&append_id, "stopped", before.version, error);
            run.view.lock().unwrap().event("追加消息已停止 · 当前计划未修改");
            return Err(error.into());
        }
        {
            let mut view = run.view.lock().unwrap();
            view.event("追加消息处理中 · 主控正在分析当前计划");
        }
        let answer = match dispatch::revise_plan(run.clone(), &text, before.version, pictures).await {
            Ok(answer) => answer,
            Err(error) => {
                let status = delivery_failure(&run,&error);
                run.append_status(&append_id, status, before.version, &error);
                run.view
                    .lock()
                    .unwrap()
                    .event(&format!("追加消息处理失败 · {}", error));
                if with_pictures && crate::agents::is_image_preflight_error(&error) {
                    // No revision was submitted. Keep the editable plan and
                    // its lease so the next queued message has a valid target.
                    run.view.lock().unwrap().event("图片未发送 · 原计划未修改，可继续追加或修改图片设置");
                    return Err(error);
                }
                // A failed re-plan must not leave the previous checklist
                // executable under the newly rejected constraints. Keep the
                // failure report as a saved terminal checkpoint and release
                // the directory lease before returning the error.
                run.save_failed_revision(&error);
                return Err(error);
            }
        };
        if with_pictures {
            run.remember_user_turn_for_members(&text, user_time);
        }
        run.remember_agent_turn(
            &lead_key,
            &lead_member.label,
            "assistant",
            &lead.model,
            &answer,
        );
        let mut view = run.view.lock().unwrap();
        if run.halted() {
            let error = "当前任务已停止，追加消息未应用";
            drop(view);
            run.append_status(&append_id, "stopped", before.version, error);
            return Err(error.into());
        }
        view.conversation.push(ConversationTurn {
            image_ids: Vec::new(),
            run_module: None,
            message_id: String::new(),
            time: now(),
            role: "assistant".into(),
            text: answer,
            model: lead.model,
            agent: lead_member.label.clone(),
        });
        view.event("追加消息已应用 · 主控已根据要求重新生成计划");
        let version = view.version;
        drop(view);
        run.append_status(&append_id, "applied", version, "");
        let view = run.snapshot();
        return Ok(view);
    }
    let continuing = followup::requests_execution(&text);
    if continuing && !with_pictures {
        return followup::apply(&run, &before, &append_id, &text, None);
    }
    let tasks = before
        .cells
        .iter()
        .enumerate()
        .map(|(i, c)| {
            format!(
                "#{} {} · {} · {}",
                i + 1,
                c.task.title,
                c.state,
                if c.task.writes.is_empty() {
                    "只读"
                } else {
                    "读写"
                }
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    let mut prompt = Prompt::new(format!(
        "你是当前项目的主控模型。用户正在同一会话中追加指导。请先理解用户意图，再给出可以交给尚未完成任务执行者的具体、可验证指导。不要声称已经修改文件，不要输出隐藏思维过程。当前工作流状态：{}。当前目标：{}。任务状态：\n{}\n\n用户追加消息：\n{}\n\n只返回公开答复和后续执行建议。",
        before.status, run.spec.goal, tasks, text
    ));
    prompt.system = "你是项目主控，只输出用户可见的公开答复。".into();
    prompt.history = previous_context;
    prompt.attach(pictures);
    prompt.query = format!("{}\n用户追加消息 {}", run.spec.goal, text);
    prompt.text.push_str(&dispatch::constrained_agent_request("", lead_member.response_limit));
    let _lease = loop {
        match limits::job(&lead,run.spec.account_limit,&run.spec.root,&Task::default()) {
            Ok(lease) => break lease,
            Err(reason) if reason.contains("等待") => {
                tokio::time::sleep(Duration::from_millis(200)).await;
                if run.halted() {
                    run.append_status(&append_id, "stopped", before.version, "当前任务已停止");
                    return Err("当前任务已停止，无法继续发送指导".into());
                }
            }
            Err(reason) => {
                run.append_status(&append_id, "failed", before.version, &reason);
                return Err(reason);
            }
        }
    };
    {
        let mut view = run.view.lock().unwrap();
        if view.terminal() || run.halted() {
            drop(view);
            run.append_status(&append_id,"stopped",before.version,"原任务已结束或达到调用上限");
            return Err("原任务已结束或达到调用上限".into());
        }
        view.event("追加消息处理中 · 主控正在分析未完成任务");
    }
    let answer = run.infer(
        run.spec.main, &[], "guidance",
        prompt,
        crate::live::Live::default(),
    )
    .await
    .map_err(|error| {
        let status = delivery_failure(&run,&error);
        run.append_status(&append_id, status, before.version, &error);
        if let Ok(mut view) = run.view.lock() {
            view.event(&format!("追加消息处理失败 · {}", error));
        }
        error
    })?;
    let answer = workspace::redact_full(&answer.text);
    if with_pictures {
        run.remember_user_turn_for_members(&text, user_time);
    }
    let mut view = run.view.lock().unwrap();
    if run.halted() || view.terminal() || view.status == "stopping" {
        drop(view);
        run.append_status(&append_id,"stopped",before.version,"原轮已结束，迟到的指导未投递");
        return Err("原轮已结束，迟到的指导未投递".into());
    }
    let turn = ConversationTurn {
        image_ids: Vec::new(),
        run_module: None,
        message_id: append_id.clone(), time: now(), role: "assistant".into(), text: answer.clone(),
        model: lead.model.clone(), agent: lead_member.label.clone(),
    };
    view.agent_context.entry(lead_key).or_default().push(turn.clone());
    if continuing {
        drop(view);
        return followup::apply(&run, &before, &append_id, &text, Some(turn));
    }
    view.conversation.push(turn);
    let mut record = ledger::receipt(&view.id,&view.project_id,&view.room_id,&append_id)?;
    record.status = "applied".into();
    record.version = view.version;
    record.updated = now();
    if view.cells.iter().any(|c| matches!(c.state.as_str(),"pending"|"queued")) {
        record.guidance = "queued".into();
        view.event("主控已回复，指导等待后续任务采用");
    } else {
        record.guidance = "unused".into();
        view.event("主控已回复，没有尚待派发的任务，指导未采用");
    }
    let record = ledger::update(&record)?;
    if record.status == "applied" && record.guidance == "queued" {
        run.guidance.lock().unwrap().push((append_id,answer));
    }
    Run::publish(&mut view, record);
    Ok(view.clone())
}

// An unconfirmed transport error can follow a successful provider request.
// Only local rejections with positive evidence qualify for a fresh retry.
fn delivery_failure(run: &Run, error: &str) -> &'static str {
    if run.halted() { "stopped" }
    else if local_delivery_failure(error) { "failed" }
    else { "unknown" }
}

pub(crate) fn local_delivery_failure(error: &str) -> bool {
    ["未发送","超过配置","未通过宿主","JSON","未批准","任务序号","阶段数",
        "测试工作流需要在读取清单","用户明确禁止文件访问","计划包含读取或写入路径",
        "历史公开消息与当前任务超过单次上下文上限","完整消息超过单次上下文上限",
        "完整变更和授权文件","补读结果与原始 Agent 消息超过单次上下文上限",
        "工作流说明太长","未截断或摘要替代"]
        .iter().any(|kind| error.contains(kind))
}
#[tauri::command]
pub async fn flow_diff(id: String, path: String) -> Res<Diff> {
    let run = find(&id).map_err(|_| {
        "差异快照不可用：本轮已离线或未保存，未读取当前磁盘内容".to_owned()
    })?;
    let result = {
        let work = run.work.lock().unwrap();
        work.diff(&path)
    };
    match result {
        Ok(diff) => Ok(diff),
        Err(_) => Err("差异快照不可用：本轮没有该文件的已保存候选，未读取当前磁盘内容".into()),
    }
}
#[tauri::command]
pub async fn flow_resolve(
    id: String, version: u32, snapshot_id: String, action: String, task_ids: Vec<String>,
    assignments: Option<HashMap<String, usize>>,
) -> Res<View> {
    let run = find(&id)?;
    if run.append_busy.load(Ordering::Acquire) { return Err("主控仍在处理追加消息".into()); }
    let child = run.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut v = child.view.lock().unwrap();
        if v.version != version || v.status != "needsAction" || action=="auto" {
            return Err("当前处理条件已变化，请刷新后核对".into());
        }
        evidence::confirm(&v, Some(&snapshot_id), false)?;
        repair::prepare_assigned(&child, &mut v, &action, &task_ids, &assignments.unwrap_or_default())
    }).await.map_err(|_| "无法重新核对候选文件")??;
    run.start(None);
    Ok(run.public_snapshot())
}

#[tauri::command]
pub async fn flow_acceptance(
    id: String,
    version: u32,
    tasks: Vec<Task>,
    test: Option<String>,
    supplement: bool,
) -> Res<View> {
    let run = find(&id)?;
    review::planning::prepare(&run, version, tasks, test, supplement).await
}

#[tauri::command]
pub async fn flow_action(
    id: String,
    version: u32,
    action: String,
    tasks: Option<Vec<Task>>,
    snapshot_id: Option<String>,
    read_grants: Option<Vec<String>>,
) -> Result<View, ActionError> {
    let run = find(&id)?;
    if action.starts_with("deliver_") || action == "finish_report" {
        return settlement::decide(run, version, action, snapshot_id).await.map_err(Into::into);
    }
    let approving = matches!(action.as_str(), "approve" | "approve_write" | "approve_refresh" | "approve_write_refresh");
    if run.append_busy.load(Ordering::Acquire)
        && (approving || matches!(
            action.as_str(),
            "authorize_implementation" | "stage_implementation"
                | "resume" | "pause" | "apply" | "preview_write" | "save" | "test" | "from_start"
        ))
    {
        return Err("追加消息正在处理，当前计划版本暂不能批准、恢复或应用，请等待完成或取消".into());
    }
    let mut close = false;
    let mut held = false;
    {
        let mut view = run.view.lock().unwrap();
        if view.terminal() {
            return Ok(view.clone());
        }
        if view.version != version && action != "cancel" {
            return Err("任务状态已变化，请刷新后重试".into());
        }
        if matches!(action.as_str(), "apply" | "preview_write" | "test" | "authorize_implementation" | "stage_implementation") {
            evidence::confirm(&view, snapshot_id.as_deref(), action == "apply")?;
        }
        let old = view.status.clone();
        match (old.as_str(), action.as_str()) {
            ("plan", _) if approving => (),
            ("implementationApproval", "authorize_implementation" | "stage_implementation") => {
                run.authorize_implementation(&mut view, action == "authorize_implementation")?;
            }
            ("needsAction", "preview_write") if run.can_write_held(&view) => {
                held = true;
                view.set("applying", "正在核对并写入本地预览，保留待处理问题");
            }
            ("plan", "from_start") if !view.reusable_task_ids.is_empty() => {
                run.continuation.lock().unwrap().clear();
                view.reusable_task_ids.clear();
                view.rerun_reasons.clear();
                view.main_takeover = false;
                view.lead_corrections.clear();
                view.rollback_count = 0;
                view.round = 0;
                view.set("plan", "已改为从头执行，原轮记录保留。请重新核对分工和范围，批准后才发起调用。");
            }
            // The local conversation owns the edited checklist. A saved
            // plan releases the directory and cannot be approved by old id.
            ("needsAction", "save") => {
                let mut work = run.work.lock().unwrap();
                work.rollback_preview()?;
                drop(work);
                if view.preview_written {
                    view.preview_written = false;
                    view.summary = delivery::report(&view, "已撤回本轮写入，保留报告。");
                }
                view.set("saved", "已保留失败报告，释放目录。可重新载入计划并调整范围。");
                run.release_workspace();
            }
            ("plan", "save") => {
                view.set(
                    "saved",
                    "计划已暂存。可在项目设置调整模型和权限，再恢复原计划。",
                );
                run.release_workspace()
            }
            ("working", "pause") => {
                run.pause.store(true, Ordering::Release);
                view.set("paused", "已暂停新派发，已启动的任务会完成当前调用")
            }
            ("paused", "resume") => {
                run.pause.store(false, Ordering::Release);
                view.set("working", "已恢复调度")
            }
            ("testApproval", "test") => view.set("working", "已授权本轮副本测试"),
            ("preview", "apply") => view.set("applying", "正在重新核对源文件并应用修改"),
            ("preview", "preview_write") => view.set("applying", "正在写入本地预览，完成后仍需验收"),
            ("plan" | "preview" | "needsAction" | "implementationApproval", "cancel") => {
                run.stop.store(true, Ordering::Release);
                close = true;
                view.set("stopping", "正在清理候选变更")
            }
            ("planning" | "paused" | "working" | "testApproval" | "stopping", "cancel") => {
                run.stop.store(true, Ordering::Release);
                run.pause.store(false, Ordering::Release);
                view.set("stopping", "正在停止派发，等待释放占用")
            }
            _ => return Err("当前状态不能执行此操作".into()),
        }
    }
    if action == "save" { run.mark_ended(); }
    if action == "cancel" {
        let snapshot = run.snapshot();
        for record in snapshot.append_messages.iter().filter(|record| {
            matches!(record.status.as_str(), "queued" | "processing")
        }) {
            run.append_status(&record.id, "stopped", snapshot.version, "用户已停止当前任务");
        }
    }
    if close {
        run.finish("cancelled", "已放弃本轮候选修改")
    }
    if matches!(action.as_str(), "authorize_implementation" | "stage_implementation") {
        run.start(None);
    } else if approving {
        let r = run.clone();
        let result = tauri::async_runtime::spawn_blocking(move || r.approve_with_reads(tasks, snapshot_id.as_deref(), version, &action, read_grants.as_deref().unwrap_or_default()))
            .await
            .map_err(|_| "无法确认计划")?;
        match result {
            Ok(()) => run.start(None),
            Err(ActionError::Revised(_)) => return Ok(run.public_snapshot()),
            Err(error) => return Err(error),
        }
    } else if action == "apply" {
        let r = run.clone();
        tauri::async_runtime::spawn_blocking(move || r.commit())
            .await
            .map_err(|_| "应用文件时发生错误，请核对目录")??;
    } else if action == "preview_write" {
        let r = run.clone();
        tauri::async_runtime::spawn_blocking(move || if held { r.write_candidate(true, true) } else { r.preview_write() })
            .await
            .map_err(|_| "写入本地预览时发生错误，请核对目录")??;
    }
    Ok(run.public_snapshot())
}
#[cfg(test)]
mod tests;
