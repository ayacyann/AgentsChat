//! Desktop-only workflow host. Models propose structured tasks and edits.
//! Only this module can authorize transitions, tests and final file writes.
mod checks;
mod dispatch;
pub(crate) mod limits;
mod order;
mod plan;
mod slides;
mod types;
mod worker;
mod workspace;

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::File,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::Duration,
};
pub(crate) use types::now;
use types::*;
pub(crate) use workspace::redact;
use workspace::{Diff, Workspace};

static RUNS: LazyLock<Mutex<HashMap<String, Arc<Run>>>> = LazyLock::new(Default::default);
struct Run {
    spec: Spec,
    view: Mutex<View>,
    live: crate::live::Board,
    work: Mutex<Workspace>,
    locks: Mutex<Vec<File>>,
    stop: Arc<AtomicBool>,
    pause: AtomicBool,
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
        let dir = workspace::root(&spec.root)?;
        let locks = workspace::lock_root(&dir)?;
        let index = workspace::scan(&dir, &spec.rules)?;
        let mut view = View {
            id: uuid::Uuid::new_v4().to_string(),
            started: now(),
            file_count: index.files.len(),
            max_rollback: spec.max_rollback,
            ..Default::default()
        };
        if index.limited {
            view.event("项目较大，文件清单只包含部分可见文件。")
        }
        Ok(Arc::new(Self {
            spec,
            view: Mutex::new(view),
            live: Default::default(),
            work: Mutex::new(Workspace::new(dir, index)),
            locks: Mutex::new(locks),
            stop: Default::default(),
            pause: AtomicBool::new(false),
        }))
    }
    // A historical task is untrusted input, never an execution lease.
    // Reacquire the directory and use a new id with no prior approvals,
    // file contents, test results, counters or model output.
    fn restore_plan(spec: Spec, tasks: Vec<Task>) -> Res<Arc<Self>> {
        let run = Self::new(spec)?;
        plan::check_layout(&run.spec, &tasks)?;
        let mut checked = tasks.clone();
        let validation = plan::validate(&run.spec, &run.work.lock().unwrap(), &mut checked);
        let mut view = run.view.lock().unwrap();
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
        let run = Self::new(spec)?;
        plan::check_layout(&run.spec, &tasks)?;
        let mut checked = tasks;
        {
            let mut work = run.work.lock().unwrap();
            plan::validate(&run.spec, &work, &mut checked)?;
            work.freeze(&checked).map_err(ActionError::into_message)?;
        }
        let mut view = run.view.lock().unwrap();
        view.cells = checked.into_iter().map(Cell::from).collect();
        for (index, cell) in view.cells.iter_mut().enumerate() {
            let Some(old) = previous.cells.get(index) else {
                continue;
            };
            if old.task.stage == cell.task.stage && old.task.title == cell.task.title {
                cell.output = old.output.clone();
                cell.responses = old.responses.clone();
                cell.attempt = old.attempt;
                cell.actual = old.actual.clone();
                // Candidate bytes live in the in-memory overlay. After a
                // process restart, read-only work can safely remain complete,
                // while every file-writing task must run again to reconstruct
                // its candidate in the new overlay.
                if old.state == "done" && old.task.writes.is_empty() {
                    cell.state = "done".into();
                    cell.started = old.started;
                    cell.ended = old.ended;
                }
            }
        }
        view.rollback_count = previous.rollback_count;
        view.round = previous.round;
        view.main_takeover = previous.main_takeover;
        view.set("working", "已从中断位置继续，保留历史公开答复");
        drop(view);
        Ok(run)
    }
    fn snapshot(&self) -> View {
        self.view.lock().unwrap().clone()
    }
    fn halted(&self) -> bool {
        self.stop.load(Ordering::Acquire)
    }
    fn checkpoint(&self) -> Res<()> {
        if self.halted() {
            Err("已停止，未应用候选文件".into())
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
            v.set(status, reason);
            for c in &mut v.cells {
                if matches!(c.state.as_str(), "busy" | "queued" | "pending") {
                    c.state = "cancelled".into();
                    c.ended = now();
                }
            }
        }
        self.release_workspace();
    }
    fn release_workspace(&self) {
        let mut w = self.work.lock().unwrap();
        w.base.clear();
        w.changes.clear();
        w.index.files.clear();
        self.locks.lock().unwrap().clear();
    }
    fn failed(&self, e: String) {
        if self.halted() {
            self.finish("cancelled", "已停止，未应用候选文件")
        } else {
            self.finish("failed", workspace::redact(&e, 1200))
        }
    }
    fn start(self: &Arc<Self>, planning: bool) {
        let owner = self.clone();
        tauri::async_runtime::spawn(async move {
            let run = owner.clone();
            let job = tokio::spawn(async move {
                if planning {
                    dispatch::generate(run).await
                } else {
                    dispatch::execute(run).await
                }
            })
            .await;
            match job {
                Ok(Ok(())) => (),
                Ok(Err(e)) => owner.failed(e),
                Err(_) => owner.failed("执行器意外退出，未应用改动。".into()),
            }
        });
    }
    fn decide(&self, tasks: Option<Vec<Task>>) -> Result<(), ActionError> {
        let mut view = self.view.lock().unwrap();
        if view.status != "plan" {
            return Err("计划不再等待批准".into());
        }
        let mut tasks =
            tasks.unwrap_or_else(|| view.cells.iter().map(|c| c.task.clone()).collect());
        let mut work = self.work.lock().unwrap();
        plan::validate(&self.spec, &work, &mut tasks)?;
        work.freeze(&tasks)?;
        view.cells = tasks.into_iter().map(Cell::from).collect();
        view.set("working", "计划已确认，按依赖准备执行");
        Ok(())
    }
    fn commit(&self) -> Res<()> {
        let tasks = self
            .snapshot()
            .cells
            .into_iter()
            .map(|c| c.task)
            .collect::<Vec<_>>();
        let result = self.work.lock().unwrap().apply(&self.spec, &tasks);
        match result {
            Ok(()) => {
                self.finish("done", "已验收并写入项目目录");
                Ok(())
            }
            Err(e) => {
                self.view.lock().unwrap().set("preview", e.clone());
                Err(e)
            }
        }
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
        map.insert(view.id.clone(), run.clone());
    }
    Ok(view)
}
#[tauri::command]
pub async fn flow_plan(spec: Spec) -> Res<View> {
    let run = tauri::async_runtime::spawn_blocking(move || Run::new(spec))
        .await
        .map_err(|_| "项目读取失败")??;
    run.view
        .lock()
        .unwrap()
        .set("planning", "主控正在根据目录和模型池拆分目标");
    let view = register(&run)?;
    run.start(true);
    Ok(view)
}
#[tauri::command]
pub async fn flow_restore_plan(spec: Spec, tasks: Vec<Task>) -> Res<View> {
    let run = tauri::async_runtime::spawn_blocking(move || Run::restore_plan(spec, tasks))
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
    run.start(false);
    Ok(view)
}
#[tauri::command]
pub async fn flow_live(id: String, known: Vec<u64>) -> Res<Vec<crate::live::Frame>> {
    Ok(find(&id)?.live.frames(&known))
}

#[tauri::command]
pub async fn flow_status(id: String) -> Res<View> {
    Ok(find(&id)?.snapshot())
}
#[tauri::command]
pub async fn flow_diff(id: String, path: String) -> Res<Diff> {
    let run = find(&id)?;
    let result = run.work.lock().unwrap().diff(&path);
    result
}
#[tauri::command]
pub async fn flow_action(
    id: String,
    version: u32,
    action: String,
    tasks: Option<Vec<Task>>,
) -> Result<View, ActionError> {
    let run = find(&id)?;
    let mut close = false;
    {
        let mut view = run.view.lock().unwrap();
        if view.terminal() {
            return Ok(view.clone());
        }
        if view.version != version && action != "cancel" {
            return Err("任务状态已变化，请刷新后重试".into());
        }
        let old = view.status.clone();
        match (old.as_str(), action.as_str()) {
            ("plan", "approve") => (),
            // The local conversation owns the edited checklist. A saved
            // plan releases the directory and cannot be approved by old id.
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
            ("plan" | "preview", "cancel") => {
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
    if close {
        run.finish("cancelled", "已放弃本轮候选修改，源文件未变")
    }
    if action == "approve" {
        let r = run.clone();
        tauri::async_runtime::spawn_blocking(move || r.decide(tasks))
            .await
            .map_err(|_| "无法确认计划")??;
        run.start(false);
    } else if action == "apply" {
        let r = run.clone();
        tauri::async_runtime::spawn_blocking(move || r.commit())
            .await
            .map_err(|_| "应用文件时发生错误，请核对目录")??;
    }
    Ok(run.snapshot())
}
#[cfg(test)]
mod tests;
