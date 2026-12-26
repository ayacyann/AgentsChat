import type { SessionRecord } from "./types";

export const SESSION_COMPLETION_NOTICE_KEY = "crewvela:session-completion-notices.v1";

export interface CompletionNoticeStore {
  seen: Record<string, string>;
  unread: string[];
}

const emptyStore = (): CompletionNoticeStore => ({ seen: {}, unread: [] });

export function completionStamp(session: Pick<SessionRecord, "updatedAt" | "exitCode" | "status">): string {
  return `${session.updatedAt}:${session.exitCode ?? ""}:${session.status}`;
}

export function readCompletionNoticeStore(storage: Pick<Storage, "getItem"> = window.localStorage): CompletionNoticeStore {
  try {
    const value: unknown = JSON.parse(storage.getItem(SESSION_COMPLETION_NOTICE_KEY) ?? "null");
    if (!value || typeof value !== "object") return emptyStore();
    const raw = value as Partial<CompletionNoticeStore>;
    const seen = Object.fromEntries(Object.entries(raw.seen ?? {}).filter(([, stamp]) => typeof stamp === "string"));
    const unread = Array.isArray(raw.unread) ? [...new Set(raw.unread.filter((id): id is string => typeof id === "string"))] : [];
    return { seen, unread };
  } catch {
    return emptyStore();
  }
}

export function writeCompletionNoticeStore(store: CompletionNoticeStore, storage: Pick<Storage, "setItem"> = window.localStorage): void {
  try { storage.setItem(SESSION_COMPLETION_NOTICE_KEY, JSON.stringify(store)); } catch { /* 本窗口仍可显示当前状态。 */ }
}

/**
 * Updates completion notices from a session snapshot. The first snapshot is
 * treated as a baseline so old completed sessions do not all become unread.
 * A later completion with a new stamp is unread unless it is already visible.
 */
export function reconcileCompletionNotices(
  previous: readonly SessionRecord[],
  next: readonly SessionRecord[],
  current: CompletionNoticeStore,
  viewedId: string | null,
  focused: boolean,
): CompletionNoticeStore {
  const store: CompletionNoticeStore = { seen: { ...current.seen }, unread: [...new Set(current.unread)] };
  const previousById = new Map(previous.map(session => [session.id, session]));
  const nextIds = new Set(next.map(session => session.id));
  for (const id of Object.keys(store.seen)) if (!nextIds.has(id)) delete store.seen[id];
  store.unread = store.unread.filter(id => nextIds.has(id));
  for (const session of next) {
    if (session.status !== "completed" || session.archivedAt != null || session.runtimeCommandHost) continue;
    const stamp = completionStamp(session);
    const oldStamp = store.seen[session.id];
    const previousStatus = previousById.get(session.id)?.status;
    const changed = oldStamp !== undefined && oldStamp !== stamp;
    const completedNow = previousStatus !== undefined && previousStatus !== "completed";
    store.seen[session.id] = stamp;
    if ((changed || completedNow) && !(session.id === viewedId && focused)) {
      if (!store.unread.includes(session.id)) store.unread.push(session.id);
    }
  }
  return store;
}

export function markCompletionRead(store: CompletionNoticeStore, id: string): CompletionNoticeStore {
  return { seen: { ...store.seen }, unread: store.unread.filter(item => item !== id) };
}

