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
  phaseStatus?: "running" | "completed" | "failed" | "stopped";
  /** Links a runtime status row and its reply without changing old history. */
  runKey?: string;
};
export type Thread = {
  deliveryMode?: import("./projects/deliveryMode").DeliveryMode;
  reportSourceId?: string;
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

export type ThreadActivityState = "running" | "completed" | "waiting" | "failed" | "stopped" | "idle";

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

const runningProjectStatuses = new Set(["planning", "working", "applying", "stopping"]);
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
    if (row.kind === "runtime" && row.runKey) return { row, index };
  }
  return undefined;
}

/** Map persisted project/chat data to a non-color status used by all sidebar entries. */
export function threadActivity(thread: ThreadActivityInput): ThreadActivity {
  if (thread.job) {
    const status = thread.job.view.status;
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
  if (latest.row.phaseStatus === "running") return { state: "running", label: "正在执行" };
  return { state: "waiting", label: "状态待确认" };
}
export function fresh(
  mode: Thread["mode"] = "team",
  lead: Seat = "primary",
): Thread {
  return { id: crypto.randomUUID(), mode, lead, slots: {}, rows: [] };
}

/** A project task exists only after a job, history, message, goal or failure exists. */
export function threadHasProjectContent(thread: Pick<Thread, "projectId" | "job" | "jobHistory" | "rows" | "seed" | "brief" | "draftError" | "pictureDraft">) {
  return !!thread.projectId || !!thread.job || !!thread.jobHistory?.length ||
    !!thread.rows.length || !!thread.seed?.trim() || !!thread.draftError?.trim() ||
    !!thread.brief?.refs?.length || !!thread.pictureDraft?.ids.length;
}

/** Keep meaningful drafts and historical rooms while dropping unused new-task shells. */
export function retainProjectThreads(threads: Thread[], activeId?: string) {
  return threads.filter((thread) =>
    threadHasProjectContent(thread) ||
    (!!activeId && thread.id === activeId && !!thread.draftProjectId),
  );
}

export function threadProjectId(thread: Pick<Thread, "projectId" | "draftProjectId">) {
  return thread.projectId ?? thread.draftProjectId;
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
