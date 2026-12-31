//! File delivery has two separate decisions: materializing approved changes
//! for local use and accepting the final, verified snapshot.
use super::{brief, evidence, external, modules, types::*, Run, Workspace};

/// Native-only receipt. A previous transcript or model statement cannot
/// supply it.
#[derive(Clone)]
pub struct Approval {
    pub version: u32,
    pub confirmed_at: u64,
    pub snapshot_id: String,
}

impl View {
    pub(super) fn remember_assignments(&mut self) {
        for c in self.cells.iter_mut().filter(|c| c.task.enabled) {
            c.approved_member.get_or_insert(c.task.model);
        }
    }

    pub(super) fn record_implementation(&mut self, write: bool) {
        // An interrupted run cannot bring a previous process's receipt.
        // In that case only this fresh confirmation supplies the assignments.
        self.remember_assignments();
        self.implementation = Some(Approval {
            version: self.version,
            confirmed_at: now(),
            snapshot_id: self.snapshot_id.clone(),
        });
        self.write_during_run = write;
    }
}

pub(super) fn local_targets(tasks: &[Task]) -> Res<()> {
    let mut paths = tasks
        .iter()
        .filter(|t| t.enabled)
        .flat_map(|t| &t.writes)
        .peekable();
    if paths.peek().is_none() || paths.any(|p| external::absolute(p)) {
        return Err("执行时写入仅适用于项目内文件。含外部写入时请核对差异后单独确认。".into());
    }
    Ok(())
}

fn writers_ready(spec: &Spec, v: &View) -> bool {
    v.cells
        .iter()
        .filter(|c| c.task.enabled && !c.task.writes.is_empty())
        .all(|c| {
            c.state == "done"
                && c.gaps.is_empty()
                && c.evidence.as_ref().is_some_and(|e| {
                    e.accepted
                        && e.run_id == v.id
                        && e.spec_version == v.spec_version
                        && e.task_id == c.task.task_id
                        && e.attempt == c.attempt
                        && spec
                            .member(c.task.model)
                            .is_ok_and(|member| evidence::actor(member) == e.actor)
                })
        })
}

impl Run {
    // No worker or account slot is retained during the authorization wait.
    pub(super) fn needs_implementation(&self, v: &View, stage: usize) -> bool {
        self.spec.delivery_mode == Some(DeliveryMode::AnalyzeThenImplement)
            && v.implementation.is_none()
            && v.cells
                .iter()
                .any(|c| c.task.enabled && c.task.stage == stage && !c.task.writes.is_empty())
    }

    pub(super) fn authorize_implementation(&self, v: &mut View, write: bool) -> Res<()> {
        self.checkpoint()?;
        let stage = v
            .cells
            .iter()
            .filter(|c| c.task.enabled && matches!(c.state.as_str(), "pending" | "queued"))
            .map(|c| c.task.stage)
            .min()
            .ok_or("没有待实施的任务")?;
        if v.status != "implementationApproval" || !self.needs_implementation(v, stage) {
            return Err("当前没有待确认的实施方案".into());
        }
        let tasks: Vec<_> = v.cells.iter().map(|c| c.task.clone()).collect();
        if write {
            local_targets(&tasks)?;
        }
        brief::check(&self.spec)?;
        let w = self.work.lock().unwrap();
        w.entry.recheck(&self.spec, &w.root, &w.index)?;
        if v.spec_version != evidence::spec_version(&self.spec, v)
            || v.snapshot_id != evidence::snapshot(v, &w)
            || !w.changes.is_empty()
        {
            return Err("分析后计划或文件快照已变化，请重新核对。".into());
        }
        for c in v
            .cells
            .iter()
            .filter(|c| c.task.enabled && c.task.stage < stage)
        {
            external::verify(&self.spec, &w, c)?;
        }
        v.preconditions = w.preflight(&tasks);
        if let Some(p) = v
            .preconditions
            .iter()
            .find(|p| !matches!(p.status.as_str(), "passed" | "candidate"))
        {
            return Err(format!("实施前检查未通过 · {} · {}", p.path, p.evidence));
        }
        v.record_implementation(write);
        v.set(
            "working",
            if write {
                "已授权实施 · 按原分工写入项目文件，仍需验收"
            } else {
                "已确认按原分工生成候选 · 验收前不写入"
            },
        );
        Ok(())
    }

    /// A clarification may require seeing real project files. Keep the
    /// original blockers, and never convert this action into acceptance.
    pub(super) fn can_write_held(&self, v: &View) -> bool {
        v.status == "needsAction"
            && self.spec.requires_files()
            && !v.changes.is_empty()
            && !v.preview_written
            && !v.files_applied
            && !v.failures.is_empty()
            && v.failures.iter().all(|f| {
                matches!(
                    f.kind,
                    FailureKind::Clarify
                        | FailureKind::TestEvidence
                        | FailureKind::IndependentReview
                        | FailureKind::Counterexample
                )
            })
            && !v.changes.iter().any(|a| external::absolute(&a.path))
            && writers_ready(&self.spec, v)
    }

    pub(super) fn check_write(&self, v: &mut View, w: &Workspace) -> Res<Vec<Task>> {
        for cell in v.cells.iter().filter(|c| c.task.integration.is_some()) {
            if let Some(issue) = modules::mismatch(v, w, &cell.task) {
                return Err(issue.detail);
            }
        }
        self.check_write_safety(v, w, false)
    }

    // A partial delivery may omit a different, unfinished task's inputs.
    // Every file being written still needs a verified producer, unchanged
    // baseline, effective permission, and exact host snapshot.
    pub(super) fn check_write_safety(&self, v: &mut View, w: &Workspace, partial: bool) -> Res<Vec<Task>> {
        self.checkpoint()?;
        brief::check(&self.spec)?;
        if v.spec_version != evidence::spec_version(&self.spec, v)
            || v.snapshot_id != evidence::snapshot(v, w)
            || w.changes.is_empty()
        {
            return Err("候选内容或验收条件已变化，请重新核验".into());
        }
        let tasks: Vec<_> = v.cells.iter().map(|c| c.task.clone()).collect();
        for cell in &v.cells {
            external::verify(&self.spec, w, cell)?;
        }
        let states: Vec<_> = v.cells.iter().map(|c| c.state.clone()).collect();
        v.preconditions = w.preflight_stage(&tasks, None, Some(&states));
        if let Some(p) = v.preconditions.iter().find(|p| {
            p.status != "passed" && !(partial && p.status == "blocked" && p.operation == "读取"
                && !w.changes.contains_key(&p.path) && states.get(p.task - 1).is_some_and(|s| s != "done"))
        }) {
            let outcome = if v.preview_written {
                "验收前检查未通过，保留磁盘现状，未再次写入"
            } else {
                "关键前置检查未通过，未写入文件"
            };
            return Err(format!("{outcome} · {} · {}", p.path, p.evidence));
        }
        Ok(tasks)
    }

    /// Publish a consistent batch as soon as the last writer has finished,
    /// before post-build checks. A chain of writers may edit the same path.
    /// Never expose an intermediate version to a later writer as its baseline.
    pub(super) fn publish_implementation(&self, v: &mut View) -> Res<()> {
        if v.implementation.is_none()
            || !v.write_during_run
            || v.preview_written
            || v.changes.is_empty()
            || !v.failures.is_empty()
            || !writers_ready(&self.spec, v)
        {
            return Ok(());
        }
        let mut w = self.work.lock().unwrap();
        let tasks = self.check_write(v, &w)?;
        local_targets(&tasks)?;
        let result = w.preview_apply(&self.spec, &tasks);
        v.preview_written = !w.preview_backup.is_empty();
        result?;
        v.event(format!(
            "已按授权写入 {} 个项目文件 · 待验收，放弃时会尝试撤回",
            w.changes.len()
        ));
        Ok(())
    }
}
