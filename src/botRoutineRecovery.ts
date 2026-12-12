import { invoke } from "@tauri-apps/api/core";
import type { BotScope } from "./botsClient.ts";

export type RoutineRunStatus =
  | "dispatched"
  | "failed"
  | "unchanged"
  | "deliveryPending"
  | "delivered"
  | "deliveryUnknown"
  | "cancelled"
  | "unknown";

export type RoutineReceipt = {
  at: number;
  scheduledAt?: number;
  manual: boolean;
  messageId?: string | null;
  error?: string | null;
  status?: RoutineRunStatus;
};

export type RoutineMissRun = {
  scheduledAt: number;
  resolvedAt: number;
  status: "dispatched" | "failed";
  messageId?: string;
  error?: string;
};

export type RoutineMissBatch = {
  id: string;
  firstScheduledAt: number;
  lastScheduledAt: number;
  count: number;
  pendingCount: number;
  status: "pending" | "resolved";
  canReplay: boolean;
  pendingAts: number[];
  hasMorePending: boolean;
  hasMoreActions: boolean;
  ignoredAt?: number;
  actions: RoutineMissRun[];
};

export type RoutineMissList = {
  batches: RoutineMissBatch[];
  pendingCount: number;
  hasMore: boolean;
};

export type RoutineMissDecision =
  | { action: "ignore" }
  | { action: "run" | "runLatest"; scheduledAt: number };

export type RoutineMissAction = RoutineMissDecision["action"];

type Invoke = <T>(command: string, args: Record<string, unknown>) => Promise<T>;
type MissTarget = { scope: BotScope; id: string };

export function createRoutineRecoveryClient(call: Invoke = invoke) {
  return {
    list: (target: MissTarget, offset = 0) =>
      call<RoutineMissList>("list_bot_routine_misses", { ...target, offset }),
    resolve: (target: MissTarget, batchId: string, decision: RoutineMissDecision, confirmed: boolean) =>
      call<RoutineMissList>("resolve_bot_routine_miss", { ...target, batchId, ...decision, confirmed }),
  };
}

export const routineRecoveryClient = createRoutineRecoveryClient();

export function prepareRoutineMissDecision(
  batch: RoutineMissBatch,
  action: RoutineMissAction,
  selection?: number,
): RoutineMissDecision | undefined {
  if (batch.status !== "pending" || batch.pendingCount <= 0) return;
  if (action === "ignore") return { action };
  if (!batch.canReplay) return;

  // Pending times returned by the server start with the latest one. Use
  // the displayed time as the identity so a retry cannot run an older slot.
  const scheduledAt = action === "runLatest" ? batch.pendingAts[0] : selection;
  if (scheduledAt === undefined || !Number.isSafeInteger(scheduledAt) || !batch.pendingAts.includes(scheduledAt)) return;
  return { action, scheduledAt };
}

export function routineMissConfirmation(
  batch: RoutineMissBatch,
  decision: RoutineMissDecision,
  formatTime: (timestamp: number) => string,
): string {
  if (decision.action === "ignore") {
    return `忽略该批剩余的 ${batch.pendingCount} 次漏跑？`;
  }
  const time = formatTime(decision.scheduledAt);
  if (decision.action === "runLatest" && batch.pendingCount > 1) {
    return `补跑 ${time} 的计划？派发成功后忽略本批其余 ${batch.pendingCount - 1} 次漏跑。`;
  }
  return `补跑 ${time} 的计划？`;
}

export function routineReceiptStatus(
  receipt: RoutineReceipt,
  legacyDelivery?: "pending" | "sent" | "failed" | "cancelled",
): RoutineRunStatus {
  if (receipt.status) return receipt.status;
  if (receipt.error) return "failed";
  if (receipt.messageId) return "dispatched";
  switch (legacyDelivery) {
    case "pending": return "deliveryPending";
    case "sent": return "delivered";
    case "failed": return "deliveryUnknown";
    case "cancelled": return "cancelled";
    default: return "unknown";
  }
}

export const ROUTINE_STATUS_LABELS: Record<RoutineRunStatus, string> = {
  dispatched: "已派发",
  failed: "派发失败",
  unchanged: "无变化",
  deliveryPending: "等待飞书送达",
  delivered: "飞书已送达",
  deliveryUnknown: "飞书送达未确认",
  cancelled: "已取消",
  unknown: "状态未知",
};
