import type { AppendMessage, DeliveryTarget } from "./schema.ts";

export type PendingUserMessage = {
  id: string;
  time: number;
  text: string;
  target?: DeliveryTarget;
  status: "queued" | "processing" | "unknown" | "failed" | "stopped" | "nextPlan";
  error?: string;
};

/** A target with all three identities can be checked without guessing a run. */
export function hasDeliveryIdentity(target: DeliveryTarget | undefined): target is DeliveryTarget {
  return !!target && [target.runId, target.projectId, target.roomId].every((value) =>
    typeof value === "string" && value.trim().length > 0,
  );
}

export function sameTarget(a: DeliveryTarget | undefined, b: DeliveryTarget): boolean {
  return !!a && a.runId === b.runId && a.roomId === b.roomId &&
    a.projectId === b.projectId && a.nextPlan === b.nextPlan;
}

export function restoreMessages(saved: unknown, target: DeliveryTarget): PendingUserMessage[] {
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((p) => {
    if (!p || typeof p.id !== "string" || typeof p.text !== "string" ||
        ["applied", "cancelled"].includes(p.status)) return [];
    if (!sameTarget(p.target, target) || p.status === "processing" || !p.time) {
      return [{ ...p, status: "unknown", error: "仅核对原轮，可能已执行或计费" }];
    }
    return [{ ...p, status: ["queued","failed","stopped","nextPlan"].includes(p.status)
      ? p.status : "unknown" }];
  });
}

export function reconcileMessage(item: PendingUserMessage, receipt: AppendMessage | undefined,
  activeRunId: string, error?: string): PendingUserMessage[] {
  if (!receipt || receipt.id !== item.id || receipt.runId !== item.target?.runId ||
      !receipt.runId || (receipt.sentAt && receipt.sentAt !== item.time)) {
    return [{ ...item, status: "unknown", error: error || "无法核验原轮，可能已执行或计费" }];
  }
  if (receipt.status === "applied") {
    if (receipt.needsPlan && item.target?.nextPlan && receipt.successor !== activeRunId) {
      return [{ ...item, status: "nextPlan", error: receipt.successor
        ? "后继计划已创建，点击可查看原结果" : "原消息已登记，可继续创建计划" }];
    }
    return [];
  }
  if (receipt.status === "cancelled") return [];
  const status = receipt.status === "failed" || receipt.status === "stopped" ? receipt.status
    : receipt.status === "unknown" ? "unknown" : "processing";
  return [{ ...item, status, error: receipt.error || error }];
}
