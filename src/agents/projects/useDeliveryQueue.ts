import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PictureError } from "../pictures";
import { DeliveryError } from "./deliveryMode";
import { threadProjectId, type Thread } from "../sessions";
import { ended, type AppendMessage, type DeliveryTarget, type Job, type Project, type View } from "./schema";
import {
  hasDeliveryIdentity, matchesReceipt, queuedTarget, reconcileMessage, restoreMessages, retirePriorMessages,
  sameTarget, type PendingUserMessage,
} from "./delivery";

type Message = PendingUserMessage;
type Update = (items: Message[]) => Message[];
type Room = {
  items: Message[];
  key: string;
  checked: Set<string>;
  checking?: boolean;
  sending?: Message;
  change: (update: Update) => boolean;
};
export type Outbox = {
  items: Message[];
  target: DeliveryTarget;
  change: Room["change"];
  enqueue: (text: string, imageIds?: string[], allowPlanner?: boolean, deliveryMode?: Message["deliveryMode"]) => boolean;
  retry: (item: Message) => Promise<void>;
  stop: () => void;
  busy: boolean;
};

function destination(job: Job, project: Project, roomId: string) {
  const { spec, view } = job;
  const nextPlan = ended(view);
  const members = nextPlan ? project.config : spec;
  const member = members.members[members.main - 1];
  const route = member?.route;
  return {
    target: { runId: view.id, projectId: spec.projectId || view.projectId || project.id, roomId, nextPlan },
    // Pin the recipient without copying endpoint URLs or credentials into the queue.
    lead: JSON.stringify([route?.engine, route?.id, route?.model, route?.auth, member?.reasoning ?? route?.reasoning]),
  };
}

function openRoom(target: DeliveryTarget, view: View, refresh: () => void): Room {
  const key = "agentschat.pending-project-messages." + target.roomId;
  let saved: unknown;
  try { saved = JSON.parse(localStorage.getItem(key) || "[]"); } catch { /* unavailable */ }
  const restored = restoreMessages(saved, target).map((item): Message => {
    // A persisted user turn or receipt outranks a stale queued marker.
    if (item.status === "queued" && (view.appendMessages?.some(r => r.id === item.id) ||
        view.conversation?.some(t => t.role === "user" && t.messageId === item.id))) {
      return { ...item, status: "unknown" };
    }
    return item;
  });
  // After a reload the saved view may still say "working" until the first
  // status check. Never drain a persisted queue against that stale view.
  // A plain room switch keeps the in-memory queue and its delivery order.
  const room: Room = {
    items: holdWaiting(restored, target, "重新打开后已保留，本条未发送，可放回输入框。"),
    key, checked: new Set(),
    change(update) {
      const items = update(room.items);
      if (items === room.items) return true;
      const data = JSON.stringify(items);
      if (data === JSON.stringify(room.items)) return true;
      // Persist the processing marker before IPC. If storage is full, never
      // send something that would still be 'queued' after a browser restart.
      try {
        if (items.length) localStorage.setItem(key, data);
        else localStorage.removeItem(key);
      } catch {
        if (items.some(i => i.status === "queued" || i.status === "processing")) return false;
      }
      room.items = items;
      if (!items.length) room.checked.clear();
      refresh();
      return true;
    },
  };
  return room;
}

function holdWaiting(items: Message[], target: DeliveryTarget, error = "未能确认后继计划，本条未发送，可放回输入框。"): Message[] {
  return items.map(item => item.status === "queued" && sameTarget(item.target, target)
    ? { ...item, status: "unsent", folded: false, error }
    : item);
}

function busy(room?: Room) {
  return !!room?.sending || !!room?.items.some(i => i.status === "processing" || i.status === "queued");
}

function syncRoom(room: Room, job: Job, project: Project, id: string, history: Job[]) {
  const { target, lead } = destination(job, project, id);
  const v = job.view;
  const items = room.items.map(item => queuedTarget(item, target, v, lead));
  room.change(() => retirePriorMessages(items, target, v, history).flatMap(item => {
    if (item.status === "unsent" || item.status === "archived" || item.status === "queued") return [item];
    const origin = item.target;
    if (!origin || origin.roomId !== id || origin.projectId !== project.id) return [item];
    const match = (r: AppendMessage) => r.id === item.id && r.runId === origin.runId;
    const record = v.appendMessages?.find(match) ??
      history.find(j => j.view.id === origin.runId)?.view.appendMessages?.find(match);
    // A stale polling snapshot must not turn an uncertain result into a new
    // in-flight operation or overwrite a more specific local diagnostic.
    return record && ["applied", "failed", "stopped", "cancelled"].includes(record.status) &&
      item.status !== record.status ? reconcileMessage(item, record, v.id) : [item];
  }));
}

// The queue belongs to App, so switching panels cannot create a second
// consumer, stop delivery, or redirect a late result to the focused thread.
export function useDeliveryQueue(threads: Thread[], projects: Project[], active: Thread,
  send: (thread: Thread, project: Project, message: Message) => Promise<View>,
  onView: (roomId: string, view: View) => void) {
  const rooms = useRef(new Map<string, Room>()).current;
  const [, refresh] = useReducer(n => n + 1, 0);
  const project = projects.find(p => p.id === threadProjectId(active));
  const address = active.job && project ? destination(active.job, project, active.id) : undefined;
  const room = address && active.job ? rooms.get(active.id) ?? openRoom(address.target, active.job.view, refresh) : undefined;

  useLayoutEffect(() => {
    if (room) rooms.set(active.id, room);
    for (const [id, q] of rooms) {
      const t = threads.find(t => t.id === id);
      if (!t) {
        rooms.delete(id);
        try { localStorage.removeItem(q.key); } catch { /* unavailable */ }
        continue;
      }
      if (q.sending || !q.items.length || !t.job) continue;
      const p = projects.find(p => p.id === threadProjectId(t));
      if (p) syncRoom(q, t.job, p, id, t.jobHistory ?? []);
    }
  });

  async function check(q: Room, item: Message, activeRun: string, error?: string) {
    const target = item.target;
    if (!hasDeliveryIdentity(target)) return;
    q.checked.add(item.id);
    let receipt: AppendMessage | undefined;
    try {
      receipt = await invoke<AppendMessage>("flow_receipt", {
        id: target.runId, projectId: target.projectId, roomId: target.roomId, messageId: item.id,
      });
    } catch (e) {
      const detail = String(e);
      error = error && error !== detail ? error + " · " + detail : detail;
    }
    // A missing historical receipt cannot authorize replacing the local
    // snapshot. A revision just submitted here may have saved its plan
    // despite a lost reply, so refresh that active run before its next send.
    const activeRevision = q.sending?.id === item.id && !target.nextPlan;
    if (target.runId === activeRun && (activeRevision || matchesReceipt(item, receipt))) {
      const v = await invoke<View>("flow_status", { id: target.runId }).catch(() => undefined);
      if (v?.id === activeRun) onView(target.roomId, v);
    }
    q.change(items => items.flatMap(entry => entry.id === item.id && entry.status !== "archived"
      ? reconcileMessage(entry, receipt, activeRun, error) : [entry]));
    return receipt;
  }

  function holdSiblings(q: Room, first: Message) {
    const target = first.target;
    if (!target?.nextPlan) return;
    // The successor might already exist on the host after a lost IPC
    // reply. A fresh ID for a sibling would create another plan.
    q.change(items => holdWaiting(items, target));
  }

  async function post(q: Room, t: Thread, p: Project, item: Message) {
    const id = t.job!.view.id;
    try {
      const v = await send(t, p, item);
      const receipt = v.appendMessages?.find(entry => entry.id === item.id);
      if (!receipt) {
        await check(q, item, id);
        holdSiblings(q, item);
        return;
      }
      const { target } = destination({ spec: t.job!.spec, view: v }, p, t.id);
      // A finished room may have a different historical lead. The new
      // project lead was bound on enqueue and will be checked again against
      // the successor's committed spec before the next dispatch.
      const lead = item.lead ?? destination(t.job!, p, t.id).lead;
      q.change(items => items.flatMap(entry => entry.id === item.id
        ? reconcileMessage(entry, receipt, v.id)
        : [queuedTarget(entry, target, v, lead, item)]));
    } catch (e) {
      if (e instanceof PictureError || e instanceof DeliveryError) {
        q.change(items => items.map(entry => entry.id === item.id
          ? { ...entry, status: "unsent", error: e.message, folded: false, noticeRun: id } : entry));
      } else {
        await check(q, item, id, String(e));
        holdSiblings(q, item);
      }
    } finally {
      q.sending = undefined;
      refresh();
    }
  }

  useEffect(() => {
    for (const [id, q] of rooms) {
      if (q.sending || q.checking || !q.items.length) continue;
      const t = threads.find(t => t.id === id);
      if (!t?.job) continue;
      const p = projects.find(p => p.id === threadProjectId(t));
      if (!p) continue;
      const v = t.job.view;
      const unresolved = q.items.find(item => item.status === "unknown" && !q.checked.has(item.id) &&
        hasDeliveryIdentity(item.target) && item.target.roomId === id && item.target.projectId === p.id);
      if (unresolved) {
        q.checking = true;
        void check(q, unresolved, v.id).finally(() => {
          q.checking = false;
          refresh();
        });
        continue;
      }
      if (["planning", "applying", "stopping"].includes(v.status) ||
          q.items.some(m => m.status === "processing")) continue;
      const next = q.items.find(m => m.status === "queued");
      if (!next || !sameTarget(next.target, destination(t.job, p, id).target)) continue;
      // One request per committed view, never a loop over a stale run ID.
      q.sending = next;
      if (!q.change(items => items.map(i => i.id === next.id ? { ...i, status: "processing" } : i))) {
        q.sending = undefined;
        continue;
      }
      void post(q, t, p, next);
    }
  });

  const outbox: Outbox | undefined = room && address ? {
    items: room.items, target: address.target, change: room.change, busy: busy(room),
    enqueue(text, imageIds, allowPlanner, deliveryMode) {
      return room.change(items => [...items, {
        id: crypto.randomUUID(), time: Date.now(), text, imageIds,
        ...(address.target.nextPlan && deliveryMode ? { deliveryMode } : {}),
        ...(imageIds?.length && allowPlanner ? { allowPlanner: true } : {}), ...address, status: "queued",
      }]);
    },
    stop() {
      room.change(items => items.map(i => i.status !== "queued" ? i : {
        ...i, status: "unsent", error: "已停止，排队消息未发送。", folded: false,
      }));
    },
    async retry(item) {
      if (!sameTarget(item.target, address.target)) return;
      await check(room, item, address.target.runId);
      room.change(items => {
        const current = items.find(i => i.id === item.id);
        if (!current) return items;
        if (current.status === "nextPlan" && current.target?.nextPlan) {
          return items.map(i => i === current ? { ...i, status: "queued", error: undefined } : i);
        }
        if (!["failed", "stopped"].includes(current.status)) return items;
        return [...items.filter(i => i !== current), {
          ...current, id: crypto.randomUUID(), time: Date.now(), status: "queued", folded: false,
          noticeRun: address.target.runId, target: { ...address.target, retryOf: item.id }, error: undefined,
        }];
      });
    },
  } : undefined;
  return { outbox, isSending: (id: string) => busy(rooms.get(id)) };
}
