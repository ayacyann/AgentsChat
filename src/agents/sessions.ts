import { models, type Model } from "./workbuddy.ts";
import {
  fromMagpie,
  isMagpie,
  sameConnection,
  type Route,
  type Gateway,
} from "./engines.ts";
import { phases, type ConversationTurn, type Job, type Flow } from "./projects/schema.ts";

// Seat identity is independent of the provider and model chosen for the task.
export const seats = ["primary", "secondary"] as const;
export type Seat = (typeof seats)[number];
export type Slots = Partial<Record<Seat, Route>>;
/** 展示层虚拟分组，不对应真实项目记录或磁盘目录。 */
export const DEFAULT_AGENT_PROJECT_ID = "virtual:default-project";
export const DEFAULT_AGENT_PROJECT_NAME = "默认项目";

export function isDefaultAgentRoom(
  room: { projectId?: string | null; draftProjectId?: string | null },
  projectIds: ReadonlySet<string>,
): boolean {
  const bound = room.projectId ?? room.draftProjectId;
  return !bound || !projectIds.has(bound);
}

export function defaultAgentRooms<T extends { projectId?: string | null; draftProjectId?: string | null }>(
  rooms: readonly T[],
  projectIds: ReadonlySet<string>,
): T[] {
  return rooms.filter((room) => isDefaultAgentRoom(room, projectIds));
}

export type Row = {
  imageIds?: string[];
  /** Stable identity for per-message UI state and history restoration. */
  id?: string;
  text: string;
  kind?: "user" | "runtime" | "reply";
  extra?: Route;
  model?: Seat;
  stage?: string;
  elapsed?: number;
  usage?: number;
  /** Wall-clock time of the user message, runtime event, or reply. */
  time?: number;
  /** Runtime stage state. Optional so older persisted rows remain valid. */
  phaseStatus?: "running" | "completed" | "failed" | "stopped" | "interrupted";
  /** Native registration for an outstanding solo request. Older runKeys were unrelated. */
  requestId?: string;
  /** Links a runtime status row and its reply without changing old history. */
  runKey?: string;
};
export type Thread = {
  deliveryMode?: import("./projects/deliveryMode").DeliveryMode;
  reportSourceId?: string;
  // Unsent text is local to the room. Keep it out of the project goal,
  // execution snapshot, conversation history and delivery queue.
  chatDraft?: string;
  followupDraft?: string;
  pictureDraft?: import("./PictureComposer").PictureDraft;
  brief?: import("./projects/brief").Selection;
  projectId?: string;
  /** Folder selected for a project draft before the first real submission. */
  draftProjectId?: string;
  /** Last planning error is part of a recoverable draft, not transient UI state. */
  draftError?: string;
  draftSubmittedAt?: number;
  // Project drafts keep the full template revision independently of the folder.
  workflow?: Flow;
  job?: Job;
  /** Completed project runs retained when a user continues in the same room. */
  jobHistory?: Job[];
  /** Public per-agent context carried into the next task in this room. */
  agentContext?: Record<string, ConversationTurn[]>;
  seed?: string;
  // A single chat started on a catalog row need not add it to the shared pool.
  soloOnly?: string;
  extra?: Route[];
  id: string;
  mode: Seat | "team";
  slots: Slots;
  rows: Row[];
  lead: Seat;
  /** Optional user-facing title shown in the sidebar. */
  title?: string;
  /** Creation time for a newly opened project task, before its first message. */
  createdAt?: number;
};

export type ThreadActivityState = "running" | "completed" | "waiting" | "failed" | "stopped" | "interrupted" | "idle";

export type ThreadActivity = {
  state: ThreadActivityState;
  label: string;
};

export type ThreadActivityInput = {
  id?: string;
  projectId?: string;
  draftProjectId?: string;
  rows?: readonly Pick<Row, "time" | "kind" | "phaseStatus" | "runKey">[];
  job?: Job;
  jobHistory?: Job[];
  draftSubmittedAt?: number;
  draftError?: string;
  createdAt?: number;
};

const runningProjectStatuses = new Set(["planning", "working", "applying", "reporting", "stopping"]);
const stoppedProjectStatuses = new Set(["cancelled", "interrupted", "saved"]);

function finiteTime(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function addJobTimes(job: Job | undefined, times: number[]) {
  if (!job) return;
  const view = job.view;
  for (const value of [view.started, view.ended]) {
    const time = finiteTime(value);
    if (time !== undefined) times.push(time);
  }
  for (const value of view.events || []) {
    const time = finiteTime(value.time);
    if (time !== undefined) times.push(time);
  }
  for (const value of view.conversation || []) {
    const time = finiteTime(value.time);
    if (time !== undefined) times.push(time);
  }
  for (const value of view.appendMessages || []) {
    for (const stamp of [value.time, value.updated]) {
      const time = finiteTime(stamp);
      if (time !== undefined) times.push(time);
    }
  }
  for (const cell of view.cells || []) {
    for (const stamp of [cell.started, cell.ended]) {
      const time = finiteTime(stamp);
      if (time !== undefined) times.push(time);
    }
    for (const response of cell.responses || []) {
      const time = finiteTime(response.time);
      if (time !== undefined) times.push(time);
    }
  }
}

/** Return the latest persisted user-visible activity for stable sidebar sorting. */
export function threadLatestMessageAt(thread: ThreadActivityInput): number {
  const times: number[] = [];
  const createdAt = finiteTime(thread.createdAt);
  if (createdAt !== undefined) times.push(createdAt);
  for (const row of thread.rows || []) {
    const time = finiteTime(row.time);
    if (time !== undefined) times.push(time);
  }
  addJobTimes(thread.job, times);
  for (const job of thread.jobHistory || []) addJobTimes(job, times);
  const draftTime = finiteTime(thread.draftSubmittedAt);
  if (draftTime !== undefined) times.push(draftTime);
  return times.length ? Math.max(...times) : 0;
}

/** Sort only the conversations supplied by a project. Project order stays external. */
export function sortProjectThreads<T extends ThreadActivityInput>(threads: readonly T[]): T[] {
  return threads
    .map((thread, index) => ({
      thread,
      index,
      draft: thread.draftProjectId && !thread.projectId ? 1 : 0,
      time: threadLatestMessageAt(thread),
    }))
    .sort((a, b) => b.draft - a.draft || b.time - a.time || a.index - b.index)
    .map(({ thread }) => thread);
}

function latestRuntimeRow(rows: readonly Pick<Row, "kind" | "runKey" | "phaseStatus">[]) {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row.kind === "runtime" && (row.runKey || row.phaseStatus)) return { row, index };
  }
  return undefined;
}

/** Map persisted project/chat data to a non-color status used by all sidebar entries. */
export function threadActivity(thread: ThreadActivityInput): ThreadActivity {
  if (thread.job) {
    const status = thread.job.view.status;
    if (status === "partial" && thread.job.view.deferredDelivery) {
      const view = thread.job.view;
      const label = view.filesApplied ? "已写入，未验收" : view.deferredDelivery?.disposition === "disk"
        ? "已保留现场，未验收" : "已交付报告，暂缓核验";
      return { state: "stopped", label };
    }
    if (status === "done") return { state: "completed", label: phases.done };
    if (status === "partial") return { state: "failed", label: "部分交付，未全部验收" };
    if (status === "failed") return { state: "failed", label: phases.failed };
    if (stoppedProjectStatuses.has(status)) return { state: "stopped", label: phases[status as keyof typeof phases] || "已停止" };
    if (runningProjectStatuses.has(status)) return { state: "running", label: phases[status as keyof typeof phases] || "正在执行" };
    return { state: "waiting", label: phases[status as keyof typeof phases] || "等待处理" };
  }
  if (thread.draftError?.trim()) return { state: "failed", label: "规划失败，可重试" };
  if (finiteTime(thread.draftSubmittedAt) !== undefined) return { state: "waiting", label: "等待规划" };
  const latest = latestRuntimeRow(thread.rows || []);
  if (!latest) return { state: "idle", label: "尚未开始" };
  if (latest.row.phaseStatus === "completed") return { state: "completed", label: "已完成" };
  if (latest.row.phaseStatus === "failed") return { state: "failed", label: "执行失败" };
  if (latest.row.phaseStatus === "stopped") return { state: "stopped", label: "已停止" };
  if (latest.row.phaseStatus === "interrupted") return { state: "interrupted", label: "已中断" };
  if (latest.row.phaseStatus === "running") return { state: "running", label: "正在执行" };
  return { state: "waiting", label: "状态待确认" };
}

function finishSoloRow(row: Row, status: "completed" | "interrupted" | "stopped" | "failed"): Row {
  const label = { completed: "已完成", stopped: "已停止", interrupted: "已中断", failed: "失败" }[status];
  return { ...row, requestId: undefined, phaseStatus: status, text: row.text.replace(/正在回复$/, label) };
}

/** Only at startup. A new user turn must never complete an older unanswered one. */
export function restoreSoloChat(room: Thread, native: boolean): Thread {
  if (room.mode === "team" || threadProjectId(room) || room.job || room.jobHistory?.length) return room;
  const rows = room.rows.map((row, index) => {
    if (row.kind !== "runtime" || (row.phaseStatus && row.phaseStatus !== "running")) return row;
    const next = room.rows[index + 1];
    if (next?.kind === "reply" && next.stage === row.stage &&
        (!row.model || next.model === row.model) && (!next.runKey || next.runKey === row.runKey)) {
      return finishSoloRow(row, "completed");
    }
    // Only the last turn can still have a native request in this room.
    if (native && !next && row.requestId && row.phaseStatus === "running") return row;
    return finishSoloRow(row, "interrupted");
  });
  return { ...room, rows };
}

export function outstandingSoloRequest(room: Thread) {
  if (room.mode === "team" || threadProjectId(room) || room.job || room.jobHistory?.length) return;
  const last = room.rows[room.rows.length - 1];
  return last?.kind === "runtime" && last.phaseStatus === "running" ? last.requestId : undefined;
}

export type SoloRequest = { roomId: string; id: string };
export type SoloResult =
  | { status: "completed"; text: string; time: number; elapsed: number; usage?: number }
  | { status: "failed" | "stopped" | "missing" };

// Both the original callback and refresh recovery use this single state change.
// The first successful transition removes the outstanding id. A later callback
// cannot append twice, change a newer turn or replace a draft typed meanwhile.
export function settleSoloRequest(room: Thread, request: SoloRequest, result: SoloResult): Thread {
  if (!request.id || room.id !== request.roomId || outstandingSoloRequest(room) !== request.id) return room;
  const last = room.rows[room.rows.length - 1];
  const status = result.status === "missing" ? "interrupted" : result.status;
  const runtime = finishSoloRow(last, status);
  const rows = room.rows.slice(0, -1);
  // Exactly one terminal row carries the receipt id for the post-save ack.
  if (result.status === "completed") {
    runtime.elapsed = result.elapsed;
    rows.push(runtime, {
      kind: "reply", id: request.id, runKey: last.runKey, model: last.model,
      text: result.text, time: result.time, elapsed: result.elapsed, usage: result.usage,
    });
  } else {
    rows.push({ ...runtime, id: request.id });
  }
  return { ...room, rows };
}

/** Keep unsuccessful turns visible locally without resubmitting them as conversation history. */
export function soloHistory(rows: Row[]) {
  return rows.filter((row, index) => {
    if (row.kind === "runtime") return false;
    const next = rows[index + 1];
    return row.kind !== "user" || next?.kind !== "runtime" ||
      (next.phaseStatus !== "interrupted" && next.phaseStatus !== "failed" && next.phaseStatus !== "stopped");
  });
}

export function fresh(
  mode: Thread["mode"] = "team",
  lead: Seat = "primary",
): Thread {
  return { id: crypto.randomUUID(), mode, lead, slots: {}, rows: [] };
}

/** A project task exists only after a job, history, message, goal or failure exists. */
export function threadHasProjectContent(thread: Pick<Thread, "projectId" | "job" | "jobHistory" | "rows" | "seed" | "brief" | "draftError" | "pictureDraft" | "chatDraft" | "followupDraft">) {
  return !!thread.projectId || !!thread.job || !!thread.jobHistory?.length ||
    !!thread.chatDraft || !!thread.followupDraft ||
    !!thread.rows.length || !!thread.seed?.trim() || !!thread.draftError?.trim() ||
    !!thread.brief?.refs?.length || !!thread.pictureDraft?.ids.length;
}

/** Keep meaningful drafts and historical rooms while dropping unused new-task shells. */
export function retainProjectThreads(threads: Thread[], activeId?: string, preparing?: ReadonlyMap<string, unknown>) {
  return threads.filter((thread) =>
    threadHasProjectContent(thread) || preparing?.has(thread.id) ||
    (!!activeId && thread.id === activeId && !!thread.draftProjectId),
  );
}

/** Delete orphaned per-run/per-room UI state keys after rooms are removed. */
export function pruneOrphanRunStorage(retained: readonly Thread[]) {
  try {
    const validRuns = new Set<string>();
    const validRooms = new Set<string>();
    for (const room of retained) {
      validRooms.add(room.id);
      if (room.job?.view.id) validRuns.add(room.job.view.id);
      for (const past of room.jobHistory || []) {
        if (past.view.id) validRuns.add(past.view.id);
      }
    }
    const staleKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith("agentschat.live-expanded.")) {
        const id = key.slice("agentschat.live-expanded.".length);
        if (!validRuns.has(id)) staleKeys.push(key);
      } else if (key.startsWith("agentschat.live-collapsed.")) {
        const id = key.slice("agentschat.live-collapsed.".length);
        if (!validRuns.has(id)) staleKeys.push(key);
      }
    }
    for (const key of staleKeys) localStorage.removeItem(key);
    const replyRaw = localStorage.getItem("agentschat.reply-expansion.1");
    if (replyRaw) {
      const parsed = JSON.parse(replyRaw) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        let changed = false;
        for (const id of Object.keys(parsed)) {
          if (!validRooms.has(id)) {
            delete parsed[id];
            changed = true;
          }
        }
        if (changed) localStorage.setItem("agentschat.reply-expansion.1", JSON.stringify(parsed));
      }
    }
  } catch {
    // Best-effort cleanup; ignore storage errors.
  }
}

// Room updates replace immutable Thread objects. Reuse the JSON of other
// rooms but keep the exact, complete array format and synchronous commit.
export function createSessionWriter() {
  const encoded = new WeakMap<Thread, string>();
  const written = new Map<string, unknown>();
  return {
    value(key: string, value: unknown) {
      if (written.has(key) && written.get(key) === value) return;
      localStorage.setItem(key, JSON.stringify(value));
      written.set(key, value);
    },
    rooms(key: string, rooms: Thread[], force: boolean): string | null {
      const old = written.get(key) as Thread[] | undefined;
      if (!force && old?.length === rooms.length && rooms.every((t, i) => t === old[i])) return null;
      const parts = rooms.map(thread => {
        let json = encoded.get(thread);
        if (json === undefined) {
          json = JSON.stringify(thread);
          encoded.set(thread, json);
        }
        return json;
      });
      const payload = "[" + parts.join(",") + "]";
      try {
        localStorage.setItem(key, payload);
        // Do not skip a retry after quota failures or acknowledge unsaved replies.
        written.set(key, rooms);
      } catch (error) {
        // Re-throw so the caller can fall back to the native SQLite store.
        throw Object.assign(new Error("localStorage quota exceeded"), { payload, cause: error });
      }
      return payload;
    },
  };
}

export function threadProjectId(thread: Pick<Thread, "projectId" | "draftProjectId">) {
  return thread.projectId ?? thread.draftProjectId;
}

// Picture captions already persist in older rooms. Keep one authoritative
// copy of the text, moving it when the first/last attachment changes.
type MessageField = "chatDraft" | "followupDraft";
export function editMessageDraft(room: Thread, field: MessageField, text: string): Thread {
  return room.pictureDraft
    ? { ...room, pictureDraft: { ...room.pictureDraft, caption: text } }
    : { ...room, [field]: text || undefined };
}

export function changeDraftPictures(room: Thread, origin: Thread, ids?: string[], captionOverride?: string): Thread {
  // Decoding can finish after switching rooms or opening a different composer.
  if (!!room.job !== !!origin.job || room.pictureDraft?.ids !== origin.pictureDraft?.ids) return room;
  if (threadProjectId(room) && !room.job) {
    return { ...room, pictureDraft: ids ? { ids, caption: "" } : undefined };
  }
  const field: MessageField = threadProjectId(room) ? "followupDraft" : "chatDraft";
  const caption = captionOverride ?? room.pictureDraft?.caption ?? room[field] ?? "";
  return { ...room, [field]: ids ? undefined : caption || undefined, pictureDraft: ids ? { ids, caption } : undefined };
}

export function commitProjectDraft(thread: Thread, submittedAt = Date.now(), goal?: string): Thread {
  if (!thread.draftProjectId || thread.projectId) return thread;
  return {
    ...thread,
    projectId: thread.draftProjectId,
    draftProjectId: undefined,
    draftError: undefined,
    draftSubmittedAt: submittedAt,
    ...(goal?.trim() ? { seed: goal.trim() } : {}),
  };
}

export function recordProjectDraftError(thread: Thread, error: string): Thread {
  return error.trim() ? { ...thread, draftError: error } : { ...thread, draftError: undefined };
}

type LegacyThread = Omit<Thread, "mode" | "slots" | "rows" | "lead"> & {
  mode: Model | "team";
  lead: Model;
  slots: Record<Model, Route>;
  rows: (Omit<Row, "model"> & { model?: Model })[];
};
// Prior versions named the two positions after sample WorkBuddy models.
// Keep messages and explicit choices. Discard implicit starter seats in an
// unused room, including an unused secondary position in a solo room.
export function restoreThread(t: Thread | LegacyThread): Thread {
  if (t.lead === "primary" || t.lead === "secondary") return t as Thread;
  const old = t as LegacyThread;
  const position = (key: Model): Seat =>
    key === models[1] ? "secondary" : "primary";
  const slots: Slots = {};
  for (const model of models) {
    const route = old.slots[model];
    if (!route || (old.mode !== "team" && old.mode !== model)) continue;
    if (
      !old.rows.length &&
      old.mode === "team" &&
      /^magpie-[01]$/.test(route.id)
    )
      continue;
    slots[position(model)] = route;
  }
  return {
    ...old,
    mode: old.mode === "team" ? "team" : position(old.mode),
    lead: position(old.lead),
    slots,
    rows: old.rows.map(({ model, ...row }) =>
      model ? { ...row, model: position(model) } : row,
    ),
  };
}

// Keep legacy catalog selections the user pinned or assigned, even after
// changing the catalog UI to explicit checkboxes.
// An old catalog, a binding or an unused starter conversation is not consent.
export function retainSavedSelections(
  saved: Route[],
  referenced: Route[],
  excluded: (r: Route) => boolean,
) {
  const list = [...saved];
  for (const r of referenced) {
    if (!r || excluded(r)) continue;
    const nativeSelection = r.auth === "client" && r.id.startsWith("catalog-");
    const legacyProxy =
      r.auth === "none" &&
      isMagpie(r) &&
      /^(?:magpie-[01]$|quick-|project-|linked-|dsh-flash$)/.test(r.id);
    if (!nativeSelection && !legacyProxy) continue;
    if (!list.some((item) => item.id === r.id || sameConnection(item, r)))
      list.push(r);
  }
  return list;
}

// The optional browser demo has no desktop provider editor. Show only
// models actually returned by its allowlisted local server, with no defaults.
export function webOptions(gateway: Gateway) {
  return gateway.status === "online"
    ? models
        .filter((id) => gateway.models.includes(id))
        .map((id) =>
          fromMagpie("direct", id, "web-" + models.indexOf(id), gateway.base),
        )
    : [];
}
