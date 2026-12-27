import { models, type Model } from "./workbuddy.ts";
import {
  fromMagpie,
  isMagpie,
  sameConnection,
  type Route,
  type Gateway,
} from "./engines.ts";
import type { ConversationTurn, Job, Flow } from "./projects/schema.ts";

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
  /** Stable identity for per-message UI state and history restoration. */
  id?: string;
  text: string;
  kind?: "user" | "runtime" | "reply";
  extra?: Route;
  model?: Seat;
  stage?: string;
  elapsed?: number;
  usage?: number;
  /** Runtime stage state. Optional so older persisted rows remain valid. */
  phaseStatus?: "running" | "completed" | "failed" | "stopped";
  /** Links a runtime status row and its reply without changing old history. */
  runKey?: string;
};
export type Thread = {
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
};
export function fresh(
  mode: Thread["mode"] = "team",
  lead: Seat = "primary",
): Thread {
  return { id: crypto.randomUUID(), mode, lead, slots: {}, rows: [] };
}

/** A project task exists only after a job, history, message, goal or failure exists. */
export function threadHasProjectContent(thread: Pick<Thread, "projectId" | "job" | "jobHistory" | "rows" | "seed" | "brief" | "draftError">) {
  return !!thread.projectId || !!thread.job || !!thread.jobHistory?.length ||
    !!thread.rows.length || !!thread.seed?.trim() || !!thread.draftError?.trim() ||
    !!thread.brief?.refs?.length;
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
