import { invoke } from "@tauri-apps/api/core";
import type { BotScope } from "./botsClient.ts";

export type BotReportSettings = { enabled: boolean; hour: number; minute: number };
export type BotReportKind = "completed" | "problem" | "attention" | "groupTask" | "missedRoutine";
export type BotReportCount = { kind: BotReportKind; total: number; inWindow: number };

export type BotReportEntry = {
  id: string;
  kind: BotReportKind;
  state: string;
  scope: BotScope;
  scopeName: string;
  title: string;
  at?: number;
  newInWindow: boolean;
  count?: number;
  inWindowCount?: number;
  messageId?: string;
  taskId?: string;
  routineId?: string;
  githubWriteId?: string;
};

export type BotReport = {
  date: string;
  fromAt: number;
  toAt: number;
  generatedAt: number;
  readAt?: number;
  scheduledAt?: number;
  counts: BotReportCount[];
  entries: BotReportEntry[];
};

export type BotReportList = { reports: BotReport[]; unreadCount: number; hasMore: boolean };

type Invoke = <T>(command: string, args: Record<string, unknown>) => Promise<T>;

export function createBotReportsClient(call: Invoke = invoke) {
  return {
    settings: () => call<BotReportSettings>("get_bot_report_settings", {}),
    save: (settings: BotReportSettings) => call<BotReportSettings>("save_bot_report_settings", { settings }),
    list: (beforeDate?: string, limit?: number) => call<BotReportList>("list_bot_reports", { beforeDate, limit }),
    generate: () => call<BotReport>("generate_bot_report", {}),
    markRead: (report: Pick<BotReport, "date" | "generatedAt">) =>
      call<BotReport>("mark_bot_report_read", { date: report.date, generatedAt: report.generatedAt }),
  };
}

export const botReportsClient = createBotReportsClient();

export type BotReportTarget =
  | { kind: "message"; scope: BotScope; messageId: string }
  | { kind: "groupTask"; scope: BotScope; taskId: string; messageId?: string }
  | { kind: "routine"; scope: BotScope; routineId: string }
  | { kind: "github"; scope: BotScope; githubWriteId: string };

export function botReportTarget(entry: BotReportEntry): BotReportTarget | undefined {
  const { scope, messageId, routineId, taskId, githubWriteId } = entry;
  if (taskId && scope.kind === "group") return { kind: "groupTask", scope, taskId, messageId };
  if (routineId) return { kind: "routine", scope, routineId };
  if (githubWriteId) return { kind: "github", scope, githubWriteId };
  if (messageId) return { kind: "message", scope, messageId };
}

export const BOT_REPORT_KINDS: Record<BotReportKind, string> = {
  completed: "已完成",
  problem: "失败与异常",
  attention: "待处理",
  groupTask: "群任务",
  missedRoutine: "定时任务漏跑",
};

const states: Record<string, string> = {
  completed: "已完成",
  failed: "执行失败",
  receiptUnknown: "执行回执缺失",
  interrupted: "已中断",
  waitingApproval: "等待审批",
  waitingAnswer: "等待回答",
  open: "待办",
  in_progress: "处理中",
  blocked: "受前置任务阻塞",
  queued: "排队中",
  running: "执行中",
  waiting_approval: "等待审批",
  waiting_answer: "等待回答",
  waiting_action: "等待处理",
  githubApproval: "GitHub 写入待审批",
  githubSending: "GitHub 写入正在提交",
  githubUnconfirmed: "GitHub 写入结果待核实",
  routineFailed: "定时任务派发失败",
  deliveryUnknown: "飞书送达未确认",
  missedPending: "漏跑待核对",
  missedIgnored: "漏跑已忽略",
  missedReplayed: "补跑已派发",
  missedReplayFailed: "补跑派发失败",
};

export function botReportStateLabel(state: string): string {
  return Object.prototype.hasOwnProperty.call(states, state) ? states[state] : "状态未知";
}

export type BotReportSettingsDraft = { enabled: boolean; time: string };

export function botReportSettingsDraft(settings: BotReportSettings): BotReportSettingsDraft {
  const pad = (value: number) => String(value).padStart(2, "0");
  return { enabled: settings.enabled, time: `${pad(settings.hour)}:${pad(settings.minute)}` };
}

export function parseBotReportSettings(draft: BotReportSettingsDraft): BotReportSettings | undefined {
  const time = /^(\d{2}):(\d{2})$/.exec(draft.time);
  if (!time) return;
  const hour = Number(time[1]);
  const minute = Number(time[2]);
  if (hour >= 24 || minute >= 60) return;
  return { enabled: draft.enabled, hour, minute };
}

export function mergeBotReports(previous: readonly BotReport[], incoming: readonly BotReport[]): BotReport[] {
  const byDate = new Map(previous.map(report => [report.date, report]));
  for (const report of incoming) {
    const old = byDate.get(report.date);
    if (!old || report.generatedAt > old.generatedAt || (
      report.generatedAt === old.generatedAt && (report.readAt ?? -1) >= (old.readAt ?? -1)
    )) byDate.set(report.date, report);
  }
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function applyBotReport(list: BotReportList, report: BotReport): BotReportList {
  const reports = mergeBotReports(list.reports, [report]);
  const previous = list.reports.find(item => item.date === report.date);
  const receipt = reports.find(item => item.date === report.date);
  const unread = (item?: BotReport) => Number(item != null && item.readAt == null);
  return { ...list, reports, unreadCount: Math.max(0, list.unreadCount + unread(receipt) - unread(previous)) };
}
