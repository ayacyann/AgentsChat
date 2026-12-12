import type { Automation, AutomationRun } from "./types";

export const RUN_LABELS: Record<string, string> = {
  dispatching: "正在派发", queued: "已入队", submitted: "已提交·待回执", received: "已接收·待结果",
  running: "执行中", waiting: "等待处理", stopping: "正在停止", completed: "已完成", failed: "失败",
  cancelled: "已取消", unconfirmed: "结果未确认", acknowledged: "已核对·结果未知", skipped: "已跳过", idle: "尚未执行",
};
export type RunFilter = "all" | "active" | "completed" | "failed" | "attention";
export function runStage(run?: AutomationRun): string {
  // Old `ok` means dispatch succeeded. It must never manufacture completion.
  return run ? run.stage ?? (run.ok ? "unconfirmed" : "failed") : "idle";
}
export function activeRun(run?: AutomationRun): boolean {
  return ["dispatching", "queued", "submitted", "received", "running", "waiting", "stopping", "unconfirmed"].includes(runStage(run));
}
export function currentRun(item: Automation): AutomationRun | undefined {
  let latest: AutomationRun | undefined;
  for (let i = item.recentRuns.length - 1; i >= 0; --i) {
    const run = item.recentRuns[i];
    if (runStage(run) === "skipped") continue;
    if (activeRun(run)) return run;
    latest ??= run;
  }
  return latest;
}
function runGroup(item: Automation): Exclude<RunFilter, "all"> | undefined {
  const stage = runStage(currentRun(item));
  if (stage === "waiting" || stage === "unconfirmed") return "attention";
  if (stage === "completed" || stage === "failed") return stage;
  if (["dispatching", "queued", "submitted", "received", "running", "stopping"].includes(stage)) return "active";
}
export function matchesRunFilter(item: Automation, filter: RunFilter): boolean {
  return filter === "all" || runGroup(item) === filter;
}
export function groupAutomations(items: Automation[]): Record<RunFilter, Automation[]> {
  const groups: Record<RunFilter, Automation[]> = { all: items, active: [], attention: [], completed: [], failed: [] };
  for (const item of items) {
    const group = runGroup(item);
    if (group) groups[group].push(item);
  }
  return groups;
}
export function planState(item: Automation): string {
  if (!item.enabled) return item.consecutiveFailures >= item.maxConsecutiveFailures ? "计划已熔断" : "计划已暂停";
  if (item.maxRuns !== null && item.runCount >= item.maxRuns) return "触发次数已用完";
  if (item.trigger.kind === "once" && item.runCount > 0) return "一次性触发已结束";
  return "计划已启用";
}
