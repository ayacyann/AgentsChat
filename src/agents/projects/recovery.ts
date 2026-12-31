import { isMagpie, sameConnection } from "../engines.ts";
import {
  ended,
  getSpec,
  type Cell,
  type Flow,
  type Job,
  type Project,
  type Task,
  type View,
  mergeAppendMessages,
} from "./schema.ts";

// A plan never contains model replies, terminal output, file data or grants.
export function taskOnly(t: Task): Task {
  const { taskId, stage, model, access, enabled, title, goal, why, accept, reads, writes, after, highRisk, independentRequired, criteria, module, integration, commands } = t;
  return { taskId, stage, model, access, enabled, title, goal, why, accept, reads, writes, after, highRisk, independentRequired, criteria, module, integration, ...(commands?.length ? { commands } : {}) };
}

export function lastRunTime(v: View) {
  return Math.max(v.started || 0, v.activeSince || 0, v.events?.[v.events.length - 1]?.time || 0,
    ...v.cells.map(c => c.ended || c.started || 0));
}

// A terminal snapshot retains the host's last dispatch and receipt states for
// history and recovery. Only the presentation of unfinished work changes.
export function runningCells(view?: View) {
  return !view || ended(view) ? [] : view.cells.filter(cell => cell.state === "busy");
}

export function taskDisplayState(view: View, cell: Cell) {
  if (!ended(view)) return cell.state;
  if (cell.state === "busy") return view.status === "interrupted" ? "interrupted" : "cancelled";
  if (cell.state === "queued" || (cell.state === "pending" && view.status !== "saved")) return "notStarted";
  if (cell.state === "checkpoint") return "notReviewed";
  return cell.state;
}

export function interruptedPlanning(v: View) {
  return v.status === "interrupted" && !v.cells.length && v.offlineFrom === "planning";
}

export function elapsedTime(v: View, now: number) {
  const active = ["planning", "working", "applying"].includes(v.status) && !v.ended;
  if (v.elapsedMs != null) {
    return v.elapsedMs + (active && v.activeSince ? Math.max(0, now - v.activeSince) : 0);
  }
  // Legacy runs have no phase clock. Never add idle time on reopening.
  return Math.max(0, (v.ended || (active ? now : lastRunTime(v))) - v.started);
}

// A saved job from an older host may have useful task answers but no
// overall report. This display-only reconstruction never mutates the job
// or promotes its contents to evidence for a later run.
export function archivedReport(v: View): string {
  if (v.summary || !["interrupted", "saved", "failed"].includes(v.status) ||
      !v.cells.some(c => c.attempt > 0 || c.state === "failed")) return "";
  // Dispatch increments attempt before any answer arrives. Nothing has been
  // delivered if all we have is the initial dispatch and its waiting list.
  if (v.status === "interrupted" && (!v.offlineFrom || v.offlineFrom === "working") &&
      !v.previewWritten && !v.filesApplied && !v.writeDuringRun && !v.canWriteHeld &&
      !v.changes?.length && !v.tests?.length && !v.failures?.length && !v.blockers?.length &&
      !v.preconditions?.some(check => check.status !== "passed") &&
      v.cells.every(c => ["busy", "queued", "pending", "skipped"].includes(c.state) &&
        c.attempt <= 1 && !c.highRisk && !c.commandResults?.length && !c.gaps?.length && !c.review)) return "";
  const results: string[] = [];
  const gaps: string[] = [];
  v.cells.forEach((c, i) => {
    if (c.enabled === false || c.state === "skipped") return;
    const title = "#" + (i + 1) + " " + c.title;
    if (c.state === "done" && c.output?.trim()) results.push("### " + title + "\n\n" + c.output);
    else {
      const reason = c.state === "busy" || c.state === "queued"
        ? (c.attempt ? "已停止，结果未核验" : "尚未执行")
        : c.note || (c.attempt ? "结果未核验" : "尚未执行");
      gaps.push("- " + title + " · " + reason);
    }
  });
  const title = v.status === "interrupted" && !results.length ? "中断记录" : "阶段交付报告";
  return ["## " + title, "根据本机会话记录整理，未重新调用模型，未通过本轮完整验收。",
    "## 历史阶段成果", results.join("\n\n") || "暂无可核对的完整答复。",
    "## 未完成与待核验", gaps.join("\n") || "仍需重新核对整轮结果。",
    ...(v.failures || []).map(issue => issue.detail)].join("\n\n");
}

export function interrupt(view: View): View {
  const stopped = view.ended || lastRunTime(view) || Date.now();
  if (view.status === "reporting" && view.deferredDelivery && view.summary) {
    return {
      ...view, status: "partial", ended: stopped, activeSince: 0, deliveryOptions: undefined,
      message: "主控摘要中断，已保留本机报告和原交付选择。本轮未验收。",
    };
  }
  return {
    ...view,
    deliveryOptions: undefined,
    offlineFrom: view.offlineFrom ?? view.status,
    status: "interrupted",
    ended: stopped,
    elapsedMs: elapsedTime(view, stopped),
    activeSince: 0,
    message: "原执行进程已结束。",
  };
}

export function updateView(job: Job, view: View): Job {
  // The host has incorporated this exact draft into the plan, or the lead
  // has replaced the task graph. Same-version polling must keep later edits.
  const replaced = view.version > job.view.version && view.status === "plan" && (
    view.acceptanceRevision === view.version ||
    view.cells.some((cell, i) => cell.taskId && cell.taskId !== job.view.cells[i]?.taskId)
  );
  const mergedView = view.appendMessages || job.view.appendMessages
    ? { ...view, appendMessages: mergeAppendMessages(job.view.appendMessages, view.appendMessages) }
    : view;
  return {
    ...job,
    view: mergedView,
    draft:
      mergedView.status === "plan" ||
      mergedView.status === "interrupted" ||
      mergedView.status === "saved"
        ? replaced ? undefined : job.draft
        : undefined,
  };
}

// Old saves already marked "interrupted" have no offlineFrom field. Only a
// completely untouched checklist can replace its original room in place.
// Early builds compared a restored static plan to the old, per-run Node
// recipe before the user could confirm it. Offer a fresh *check* of those
// IDs only. The host still validates its ledger and all approved inputs.
export function continuationIds(job: Job, history: Job[]): string[] {
  const v = job.view;
  if (v.reusableTaskIds?.length || v.snapshotId || !v.sourceRunId ||
      v.cells.some(c => c.attempt || c.started) || !v.rerunReasons) return v.reusableTaskIds ?? [];
  const old = history.find(h => h.view.id === v.sourceRunId && h.spec.root === job.spec.root &&
    h.spec.roomId === job.spec.roomId && h.spec.projectId === job.spec.projectId)?.view;
  if (!old?.caseTest || old.filesApplied || old.previewWritten || old.caseTest === job.spec.test) return [];
  return (old.reusableTaskIds ?? []).filter(id =>
    v.rerunReasons?.[id] === "计划、权限或交接版本与原轮不一致" && v.cells.some(c => c.taskId === id));
}

export function recoveryMode(v: View) {
  if (v.deferredDelivery && (v.filesApplied || v.deferredDelivery.disposition === "disk")) return null;
  if (v.previewWritten && !v.filesApplied) return null;
  // Legacy, unversioned records sometimes flag a test verdict as a worker
  // failure. Only offer a replay for a known invocation or a client error.
  if (v.cells.length && v.status === "partial") return "restart";
  if (v.status === "failed" && v.cells.some(c =>
    c.attempt > 0 || (c.state === "failed" &&
      (v.snapshotId || /客户端|请求超时|供应商|模型调用|分段完整性/.test(c.note))))) return "restart";
  if (
    (v.status !== "interrupted" && v.status !== "saved") ||
    !v.cells.length ||
    v.offlineFrom === "applying" ||
    v.offlineFrom === "stopping"
  )
    return null;
  // An unresolved or deliberately saved failure always returns to editable
  // approval, never straight back to model dispatch on a restart.
  if (v.status === "saved" || v.offlineFrom === "needsAction" || v.failures?.length) return "plan";
  const untouched =
    (!v.offlineFrom || v.offlineFrom === "plan") &&
    !v.stage &&
    !v.round &&
    !v.tests.length &&
    !v.changes.length &&
    !v.summary &&
    v.cells.every(
      (c) => c.state === "pending" && !c.attempt && !c.started && !c.ended,
    );
  return untouched ? "plan" : "restart";
}

export function offlineMessage(v: View) {
  if (v.previewWritten && !v.filesApplied)
    return "预览备份已离线，请先人工核对项目文件。不会自动覆盖或撤回。";
  const mode = recoveryMode(v);
  if (mode === "plan" && (v.offlineFrom === "needsAction" || v.failures?.length))
    return "原轮仍有待处理问题，报告已保留。请先核对分工和权限，重新批准后再生成和验证候选。";
  if (mode === "plan")
    return (
      "上次执行进程已结束，" +
      v.cells.length +
      " 项任务尚未开始。可恢复原计划，核对后再批准。"
    );
  if (mode === "restart" && !v.changes?.length && v.cells.every(c => !c.writes?.length))
    return "上次执行已中断，原记录已保留。不会自动重跑或发送草稿。";
  if (mode === "restart")
    return "原进程已结束，未验收的文件内容没有保存在会话中。可沿用原计划，从第 1 项重新执行，原记录保留。";
  if (v.offlineFrom === "applying" || v.offlineFrom === "stopping")
    return "上次退出时正在写入或停止。请先核对项目目录，再决定是否带入原目标。";
  return "上次退出时没有保存完整计划。可以带入原目标重新规划。";
}

export function recoverAssignments(project: Project, flow: Flow, job: Job,
  roomId?: string, brief?: import("./brief").Selection) {
  const old = job.spec;
  // Keep the session's workflow revision. Always use the current directory
  // permissions, authorized members, ordering and test configuration.
  const spec = getSpec(
    project,
    {
      ...flow,
      title: old.title,
      stages: old.stages,
      reportOnFailure: old.reportOnFailure,
    },
    old.goal, {}, roomId, brief,
  );
  // A historical stage may have a narrower cap than today's built-in preset.
  spec.stages.forEach((stage, i) => {
    stage.access = old.stages[i].access;
    const prior = old.deliveryStageMap?.[i];
    if (prior !== undefined && stage.kind !== "summary") {
      const id = prior === -1 ? undefined : project.config.bindings[flow.id + "." + prior];
      stage.pinned = id ? spec.members.findIndex(m => m.route.id === id) + 1 : 0;
    }
  });
  if (old.deliveryMode) spec.deliveryMode = old.deliveryMode;
  if (old.deliveryMode === "analysis" && !old.reportOnFailure) spec.test = "static";
  if (old.reportSourceId) spec.reportSourceId = old.reportSourceId;
  if (old.deliveryStageMap) spec.deliveryStageMap = old.deliveryStageMap;
  if (!spec.brief?.compact) spec.agentContext = job.view.agentContext ?? old.agentContext ?? {};
  const tasks = (job.draft ?? job.view.cells).map(taskOnly);
  const positions = old.members.map(
    (m) =>
      spec.members.findIndex(
        (n) =>
          m.route.id === n.route.id &&
          sameConnection(m.route, n.route) &&
          !!isMagpie(m.route) === !!isMagpie(n.route),
      ) + 1,
  );
  // An archived template has no binding key in the current project.
  // Translate its fixed assignments by identity instead of old row number.
  if (flow.id.startsWith("saved-")) {
    spec.stages.forEach((s, i) => {
      const pinned = old.stages[i].pinned;
      if (pinned && s.kind !== "summary" && !s.pinned)
        s.pinned = positions[pinned - 1] || 0;
    });
  }
  const entries = tasks.map((task, i) => {
    const original = old.members[task.model - 1];
    const previous = positions[task.model - 1] || 0;
    const pinned = spec.stages[task.stage - 1]?.pinned || 0;
    return { i, task, original, previous, pinned };
  });
  const invalid =
    job.view.cells.length !== tasks.length ||
    !tasks.length ||
    entries.some(
      ({ task, original, i }) =>
        !original ||
        !spec.stages[task.stage - 1] ||
        task.stage !== job.view.cells[i].stage,
    );
  const rootError = old.root !== project.path;
  const problem = rootError
    ? "任务目录与当前项目不一致，请核对项目位置。"
    : invalid
      ? "缺少完整的任务分工，请带入原目标重新规划。"
      : !spec.members.length
        ? "当前项目模型池为空，请先添加成员。"
        : "";
  const changed =
    !!old.moduleMode !== !!spec.moduleMode ||
    JSON.stringify(old.brief) !== JSON.stringify(spec.brief) ||
    old.members.length !== spec.members.length ||
    old.members.some((m,i) => !positions[i] ||
      m.access !== spec.members[positions[i]-1]?.access || m.label !== spec.members[positions[i]-1]?.label) ||
    positions[old.main - 1] !== spec.main ||
    old.permission !== spec.permission ||
    old.test !== spec.test ||
    JSON.stringify(spec.rules) !== JSON.stringify(old.rules) ||
    entries.some(
      (e) =>
        !e.previous ||
        (e.pinned && e.pinned !== e.previous) ||
        e.original?.access !== spec.members[e.previous - 1]?.access,
    );
  return { spec, entries, problem, changed };
}
