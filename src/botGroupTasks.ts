import { invoke } from "@tauri-apps/api/core";
import type { RoundtableMessageLocation } from "./roundtableModel";

export type BotTaskManualStatus = "open" | "in_progress" | "completed";
export type BotTaskStatus = BotTaskManualStatus | "blocked" | "queued" | "running"
  | "waiting_approval" | "waiting_answer" | "waiting_action" | "failed" | "cancelled"
  | "interrupted" | "unknown";

export interface BotGroupTaskInput {
  id: string;
  expectedRevision?: number;
  title: string;
  description: string;
  assigneeId: string | null;
  dependsOn: string[];
  manualStatus: BotTaskManualStatus;
  messageId: string | null;
}

export interface BotGroupTask {
  id: string;
  title: string;
  description: string;
  assigneeId: string | null;
  dependsOn: string[];
  manualStatus: BotTaskManualStatus;
  messageId: string | null;
  revision: number;
  createdAt: number;
  updatedAt: number;
  result?: { text: string; botId: string; updatedAt: number; source: RoundtableMessageLocation };
}

export interface BotTaskRun {
  id: string;
  botId: string;
  botName: string;
  status: BotTaskStatus;
  startedAt: number | null;
  finishedAt: number | null;
  elapsedMs: number | null;
  error: string | null;
  artifacts: string[];
  usage: BotTaskRunUsage | null;
  retryable: boolean;
  submissionUncertain: boolean;
}

// The Bot run receipt uses the per-turn TurnUsage, independent of session telemetry.
export interface BotTaskRunUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  contextWindow?: number;
  model?: string;
}

export interface BotGroupTaskView extends BotGroupTask {
  status: BotTaskStatus;
  blockedBy: string[];
  runs: BotTaskRun[];
}

export interface BotGroupMessageExecution {
  messageId: string;
  createdAt: number;
  archived: boolean;
  status: BotTaskStatus;
  runs: BotTaskRun[];
}

export const BOT_TASK_STATUS_LABEL: Record<BotTaskStatus, string> = {
  open: "待开始",
  in_progress: "进行中",
  blocked: "等待前置任务",
  queued: "排队中",
  running: "执行中",
  waiting_approval: "等待审批",
  waiting_answer: "等待回答",
  waiting_action: "等待处理",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
  unknown: "回执未确认",
};

export function formatBotTaskElapsed(elapsedMs: number | null): string {
  if (elapsedMs == null || !Number.isFinite(elapsedMs) || elapsedMs < 0) return "—";
  if (elapsedMs < 1000) return `${Math.floor(elapsedMs)} 毫秒`;
  const seconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = seconds % 60;
  if (hours) return `${hours} 小时 ${minutes} 分钟`;
  return minutes ? `${minutes} 分 ${remainder} 秒` : `${remainder} 秒`;
}

export function formatBotTaskTokens(count: number | null | undefined): string {
  return count == null || !Number.isFinite(count) || count < 0 ? "未上报" : count.toLocaleString("zh-CN");
}

export function createBotGroupTaskDraft(id: string, task?: BotGroupTask): BotGroupTaskInput {
  return {
    id: task?.id ?? id,
    expectedRevision: task?.revision,
    title: task?.title ?? "",
    description: task?.description ?? "",
    assigneeId: task?.assigneeId ?? null,
    dependsOn: [...(task?.dependsOn ?? [])],
    manualStatus: task?.manualStatus ?? "open",
    messageId: task?.messageId ?? null,
  };
}

export function validateBotGroupTask(
  draft: BotGroupTaskInput,
  tasks: readonly BotGroupTaskView[],
  groupMembers: readonly string[],
): string | null {
  const title = draft.title.trim();
  if (!title || Array.from(title).length > 120 || title.includes("\0")) {
    return "请输入 1–120 字的任务标题";
  }
  const description = draft.description.trim();
  if (Array.from(description).length > 4000 || description.includes("\0")) {
    return "任务说明最多 4,000 字";
  }
  const byId = new Map(tasks.map(task => [task.id, task]));
  const previous = byId.get(draft.id);
  if (draft.assigneeId && !groupMembers.includes(draft.assigneeId) && previous?.assigneeId !== draft.assigneeId) {
    return "负责人必须是当前群成员";
  }
  if (draft.dependsOn.length > 24 || new Set(draft.dependsOn).size !== draft.dependsOn.length) {
    return "最多选择 24 个不同的前置任务";
  }
  const pending = [...draft.dependsOn];
  const visited = new Set<string>();
  while (pending.length) {
    const dependency = pending.pop()!;
    if (dependency === draft.id) return "任务依赖不能形成循环";
    if (visited.has(dependency)) continue;
    visited.add(dependency);
    const task = byId.get(dependency);
    if (!task) return "前置任务不在当前群聊";
    pending.push(...task.dependsOn);
  }
  const priorDependencies = previous?.dependsOn;
  const dependenciesChanged = !priorDependencies || priorDependencies.length !== draft.dependsOn.length
    || priorDependencies.some((id, index) => id !== draft.dependsOn[index]);
  const linked = Boolean(draft.messageId || previous?.messageId);
  const progressing = !linked && draft.manualStatus !== "open"
    && (dependenciesChanged || previous?.manualStatus !== draft.manualStatus);
  const newAssociation = linked && !previous?.messageId;
  if ((newAssociation || (linked && dependenciesChanged) || progressing)
    && draft.dependsOn.some(id => byId.get(id)?.status !== "completed")) {
    return "请先完成前置任务";
  }
  return null;
}

export function botGroupTaskStartBlocker(
  task: BotGroupTaskView,
  groupMembers: readonly string[],
  archived: boolean,
): string | null {
  if (archived) return "请先恢复已归档的群聊";
  if (task.messageId) return "任务已有群聊消息，请在原会话查看或重试";
  if (task.manualStatus === "completed") return "任务已完成";
  if (!task.assigneeId || !groupMembers.includes(task.assigneeId)) return "请选择当前群成员担任负责人";
  if (task.blockedBy.length) return "请先完成前置任务";
  return null;
}

export const botGroupTasksClient = {
  list: (groupId: string) => invoke<BotGroupTaskView[]>("list_bot_group_tasks", { groupId }),
  execution: (groupId: string, messageId: string) =>
    invoke<BotGroupMessageExecution>("get_bot_group_message_execution", { groupId, messageId }),
  save: (groupId: string, input: BotGroupTaskInput) => invoke<BotGroupTask>("save_bot_group_task", { groupId, input }),
  start: (groupId: string, id: string, expectedRevision: number) =>
    invoke<BotGroupTask>("start_bot_group_task", { groupId, id, expectedRevision }),
  remove: (groupId: string, id: string, expectedRevision: number) =>
    invoke<void>("delete_bot_group_task", { groupId, id, expectedRevision }),
};
