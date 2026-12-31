import type { AppendMessage, DeliveryTarget, Job, View } from "./schema.ts";

export function guidanceLabel(r: AppendMessage, finished: boolean) {
  if (r.execution) {
    const adopted = r.guidance === "adopted" ? " · 已交给后续任务" :
      r.guidance === "unused" || (finished && r.guidance === "queued") ? " · 没有新派发的任务采用这条消息" : "";
    return (r.notice || "已记录执行要求") + adopted;
  }
  return "主控已回复 · " + (r.guidance === "adopted" ? "已交给后续任务" :
    r.guidance === "unused" || finished ? "指导未采用" : "等待后续任务采用");
}

export function incrementalDraft(v: View, r: AppendMessage) {
  if (!r.incremental || r.runId !== v.id || r.status !== "applied") return;
  const original = v.conversation?.find(turn => turn.messageId === r.id && turn.role === "user");
  if (!original?.text) return;
  const done = v.cells.filter(c => c.state === "done").map(c => c.title).join("、");
  const instruction = "仅为上轮未交付的新增要求制定增量实施计划。先核对实际文件，不要重做已完成的任务。";
  const prefix = instruction + (done ? "\n上轮已完成任务（以实际文件为准） " +
    Array.from(done).slice(0, 550).join("") : "") + "\n原追加要求\n";
  // Drop optional context first. Never clip the actual user instruction.
  const heading = [prefix, instruction + "\n"].find(s => s.length + original.text.length <= 4000);
  return { text: (heading || "") + original.text, ids: original.imageIds };
}

export type PendingUserMessage = {
  deliveryMode?: import("./deliveryMode").DeliveryMode;
  imageIds?: string[];
  allowPlanner?: boolean;
  lead?: string;
  id: string;
  time: number;
  text: string;
  target?: DeliveryTarget;
  status: "queued" | "processing" | "unsent" | "unknown" | "failed" | "stopped" | "nextPlan" | "archived";
  error?: string;
  // Only the notice is folded. Delivery state and the original intent are retained.
  folded?: boolean;
  noticeRun?: string;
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

export function noticeExpanded(items: PendingUserMessage[], runId: string) {
  return items.some(item => item.status !== "archived" && item.folded !== true &&
    (item.noticeRun ?? item.target?.runId) === runId);
}

// A new plan ID or a planning request isn't proof that execution restarted.
// An approved snapshot also covers a run that finished while this room was closed.
export function retirePriorMessages(items: PendingUserMessage[], target: DeliveryTarget, view: View, history: Job[]) {
  const phase = view.status === "interrupted" ? view.offlineFrom : view.status;
  const started = phase === "working" || phase === "paused" || phase === "implementationApproval" || phase === "testApproval" ||
    phase === "preview" || phase === "applying" || phase === "done" || phase === "partial" ||
    !!view.snapshotId || view.stage > 0;
  if (!started || view.id !== target.runId || !hasDeliveryIdentity(target)) return items;
  return items.flatMap((item): PendingUserMessage[] => {
    const origin = item.target;
    if (item.status === "archived" || !origin?.runId || origin.runId === view.id ||
        (origin.roomId && origin.roomId !== target.roomId) ||
        (origin.projectId && origin.projectId !== target.projectId)) return [item];
    const previous = history.find(job => job.view.id === origin.runId);
    if (!previous && origin.runId !== view.sourceRunId) return [item];
    if (previous?.view.conversation?.some(turn => turn.role === "user" && turn.messageId === item.id)) return [];
    // Retain a local-only copy for history when there was no persisted turn.
    // This is not an acknowledgement and never enters the model's context.
    return [{ ...item, status: "archived" }];
  });
}

export function restoreMessages(saved: unknown, target: DeliveryTarget): PendingUserMessage[] {
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((p) => {
    if (!p || typeof p.id !== "string" || typeof p.text !== "string" ||
        ["applied", "cancelled"].includes(p.status)) return [];
    // A local attachment error happens before IPC. There is no receipt to poll.
    if (p.status === "archived" || p.status === "unsent") return [p];
    if (!sameTarget(p.target, target) || p.status === "processing" || !p.time || !hasDeliveryIdentity(p.target)) {
      return [{ ...p, status: "unknown", error: "仅核对原轮，可能已执行或计费" }];
    }
    return [{ ...p, status: ["queued","failed","stopped","nextPlan"].includes(p.status)
      ? p.status : "unknown" }];
  });
}

export function matchesReceipt(item: PendingUserMessage, receipt: AppendMessage | undefined): receipt is AppendMessage {
  return !!receipt && !!receipt.runId && receipt.id === item.id && receipt.runId === item.target?.runId &&
    (!receipt.sentAt || receipt.sentAt === item.time);
}

export function reconcileMessage(item: PendingUserMessage, receipt: AppendMessage | undefined,
  activeRunId: string, error?: string): PendingUserMessage[] {
  if (item.status === "archived") return [item];
  if (!matchesReceipt(item, receipt)) {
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
  if (receipt.status === "failed" && receipt.imageNotSent && item.imageIds?.length) {
    return [{ ...item, status: "unsent", error: error || receipt.error || "图片未发送，请检查主控和图片通道设置" }];
  }
  const status = receipt.status === "failed" || receipt.status === "stopped" ? receipt.status
    : receipt.status === "unknown" ? "unknown" : "processing";
  return [{ ...item, status, error: receipt.error || error }];
}

/** Only a confirmed follow-up can carry its unsent siblings into a new run. */
export function queuedTarget(item: PendingUserMessage, target: DeliveryTarget, view: View,
  lead: string, first?: PendingUserMessage): PendingUserMessage {
  if (item.status !== "queued") return item;
  const old = item.target;
  const bound = hasDeliveryIdentity(old) && hasDeliveryIdentity(target) &&
    old.roomId === target.roomId && old.projectId === target.projectId &&
    (!view.projectId || view.projectId === target.projectId) && (!view.roomId || view.roomId === target.roomId) &&
    (!item.lead || item.lead === lead);
  if (bound && sameTarget(old, target)) return item;
  if (bound && item.lead && !old.retryOf && view.id === target.runId) {
    const completed = !old.nextPlan && old.runId === target.runId && target.nextPlan &&
      (view.status === "done" || view.status === "partial");
    const successor = old.nextPlan && !target.nextPlan && old.runId === view.sourceRunId &&
      first && sameTarget(first.target, old) && view.appendMessages?.some(r =>
        r.id === first.id && r.sentAt === first.time && r.runId === old.runId &&
        r.status === "applied" && r.needsPlan && r.successor === target.runId);
    if (completed || successor) return { ...item, target, noticeRun: target.runId };
  }
  return { ...item, status: "unsent", error: "原轮或主控已变化，本条未投递，可放回输入框。", folded: false, noticeRun: target.runId };
}
