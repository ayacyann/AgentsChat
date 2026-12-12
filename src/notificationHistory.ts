import { invoke } from "@tauri-apps/api/core";

export const NOTIFICATION_HISTORY_STORAGE_KEY = "crewvela-notification-history-v1";
export const NOTIFICATION_HISTORY_EVENT = "crewvela:notification-history";
export const NOTIFICATION_HISTORY_RETENTION_DAYS = 30;

export type NotificationCategory = "task" | "intervention" | "terminal" | "quota" | "test" | "general";

export interface NotificationHistoryRecord {
  id: string;
  title: string;
  body: string;
  category: NotificationCategory;
  createdAt: number;
  read: boolean;
  url?: string;
}

export interface NotificationHistoryInput extends Omit<NotificationHistoryRecord, "read"> {
  read?: boolean;
}

// A null payload asks a mounted history panel to refresh. No panel means
// no full-history read or IPC payload for a background notification.
function emitHistoryChanged(records: NotificationHistoryRecord[] | null): void {
  window.dispatchEvent(new CustomEvent(NOTIFICATION_HISTORY_EVENT, { detail: records }));
}

function legacyHistory(): NotificationHistoryRecord[] {
  try {
    const value = JSON.parse(localStorage.getItem(NOTIFICATION_HISTORY_STORAGE_KEY) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

// The desktop dispatcher may run writes concurrently. Keep mutation order
// within the window, without queuing a click behind a slow history list.
let writeTail = Promise.resolve();
function queueWrite<T>(write: () => Promise<T>): Promise<T> {
  const result = writeTail.then(write);
  // Always return the original result, including the error, to its caller.
  writeTail = result.then(() => undefined, () => undefined);
  return result;
}

function removeLegacySnapshot(snapshot: NotificationHistoryRecord[]) {
  if (!snapshot.length) return;
  // Another webview may have buffered a notice while IPC was pending.
  const ids = new Set(snapshot.map(record => record.id));
  const remaining = legacyHistory().filter(record => !ids.has(record.id));
  if (remaining.length) localStorage.setItem(NOTIFICATION_HISTORY_STORAGE_KEY, JSON.stringify(remaining));
  else localStorage.removeItem(NOTIFICATION_HISTORY_STORAGE_KEY);
}

async function migrateLegacyHistory(): Promise<NotificationHistoryRecord[] | undefined> {
  const legacy = legacyHistory();
  if (legacy.length === 0) return undefined;

  const migrated = await invoke<NotificationHistoryRecord[]>("notification_history_import", { records: legacy });
  removeLegacySnapshot(legacy);
  return migrated;
}

export async function loadNotificationHistory(): Promise<NotificationHistoryRecord[]> {
  try {
    const migrated = legacyHistory().length ? await queueWrite(migrateLegacyHistory) : undefined;
    if (migrated !== undefined) {
      emitHistoryChanged(migrated);
      return migrated;
    }
    return await invoke<NotificationHistoryRecord[]>("notification_history_list");
  } catch (error) {
    if ("__TAURI_INTERNALS__" in window) throw error;
    return legacyHistory();
  }
}

export function appendNotificationHistory(input: NotificationHistoryInput): Promise<NotificationHistoryRecord[]>;
export function appendNotificationHistory(input: NotificationHistoryInput, includeHistory: false): Promise<NotificationHistoryRecord[] | null>;
export function appendNotificationHistory(input: NotificationHistoryInput, includeHistory = true): Promise<NotificationHistoryRecord[] | null> {
  const record: NotificationHistoryRecord = { ...input, read: input.read ?? false };
  return queueWrite(() => appendRecord(record, includeHistory));
}

async function appendRecord(record: NotificationHistoryRecord, includeHistory: boolean) {
  try {
    await migrateLegacyHistory();
    const records = await invoke<NotificationHistoryRecord[] | null>("notification_history_append", { record, includeHistory });
    emitHistoryChanged(records);
    return records;
  } catch (error) {
    if ("__TAURI_INTERNALS__" in window) console.error("通知暂存到本地，数据库写入失败", error);
    const records = legacyHistory();
    const next = records.some((item) => item.id === record.id) ? records : [record, ...records];
    localStorage.setItem(NOTIFICATION_HISTORY_STORAGE_KEY, JSON.stringify(next));
    // A local fallback only contains unsynced notices. Do not replace the
    // desktop panel's last complete database snapshot with that subset.
    emitHistoryChanged("__TAURI_INTERNALS__" in window ? null : next);
    return next;
  }
}

export function markAllNotificationsRead(): Promise<NotificationHistoryRecord[]> {
  return queueWrite(markAllRead);
}

async function markAllRead(): Promise<NotificationHistoryRecord[]> {
  try {
    await migrateLegacyHistory();
    const records = await invoke<NotificationHistoryRecord[]>("notification_history_mark_all_read");
    emitHistoryChanged(records);
    return records;
  } catch (error) {
    if ("__TAURI_INTERNALS__" in window) throw error;
    const records = legacyHistory().map((item) => ({ ...item, read: true }));
    localStorage.setItem(NOTIFICATION_HISTORY_STORAGE_KEY, JSON.stringify(records));
    emitHistoryChanged(records);
    return records;
  }
}

export function clearNotificationHistory(): Promise<NotificationHistoryRecord[]> {
  return queueWrite(clearHistory);
}

async function clearHistory(): Promise<NotificationHistoryRecord[]> {
  const snapshot = legacyHistory();
  try {
    await invoke("notification_history_clear");
  } catch (error) {
    if ("__TAURI_INTERNALS__" in window) throw error;
    // Browser preview still clears its local copy.
  }
  removeLegacySnapshot(snapshot);
  emitHistoryChanged([]);
  return [];
}
