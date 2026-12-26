import { isMagpie, sameConnection } from "../engines.ts";
import {
  getSpec,
  type Flow,
  type Job,
  type Project,
  type Task,
  type View,
  mergeAppendMessages,
} from "./schema.ts";

// A plan never contains model replies, terminal output, file data or grants.
export function taskOnly(t: Task): Task {
  const { taskId, stage, model, access, enabled, title, goal, why, accept, reads, writes, after, highRisk, independentRequired, criteria, module, integration } = t;
  return { taskId, stage, model, access, enabled, title, goal, why, accept, reads, writes, after, highRisk, independentRequired, criteria, module, integration };
}

export function interrupt(view: View): View {
  return {
    ...view,
    offlineFrom: view.offlineFrom ?? view.status,
    status: "interrupted",
    ended: view.ended || Date.now(),
    message: "原执行进程已结束。",
  };
}

export function updateView(job: Job, view: View): Job {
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
        ? job.draft
        : undefined,
  };
}

// Old saves already marked "interrupted" have no offlineFrom field. Only a
// completely untouched checklist can replace its original room in place.
export function recoveryMode(v: View) {
  // Earlier clients killed active jobs at a fixed deadline. A replay
  // creates a new plan and requires fresh authorization, never an implicit retry.
  if (
    v.status === "failed" &&
    v.cells.some(
      (c) =>
        c.state === "failed" && /客户端\s*\d+\s*秒未完成|请求超时/.test(c.note),
    )
  )
    return "restart";
  if (
    (v.status !== "interrupted" && v.status !== "saved") ||
    !v.cells.length ||
    v.offlineFrom === "applying" ||
    v.offlineFrom === "stopping"
  )
    return null;
  if (v.previewWritten && !v.filesApplied) return null;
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
