import { invoke } from "@tauri-apps/api/core";
import type { View } from "./schema.ts";

// The cursor belongs to one uninterrupted polling session. A new panel,
// action or room starts with a full read. No cursor goes into saved history.
export function statusPoll(id: string) {
  let known = "";
  return async () => {
    const reply = await invoke<View | { cursor: string; view: View } | null>(
      "flow_status", { id, known },
    );
    if (!reply) return null;
    const view = "cursor" in reply ? reply.view : reply;
    if (view.id !== id) throw new Error("进度与当前任务不匹配");
    known = "cursor" in reply ? reply.cursor : "";
    return view;
  };
}

// A changed snapshot still includes every public reply. Reuse equal JSON
// branches so one task changing does not invalidate all other rendered cards.
// Only plain JSON from the host passes through here, never local draft state.
export function shareSnapshot<T>(previous: T | undefined, value: T): T {
  if (previous === value || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const prior = Array.isArray(previous) ? previous : undefined;
    let same = prior?.length === value.length;
    const items = value.map((item, i) => {
      const next = shareSnapshot(prior?.[i], item);
      if (prior?.[i] !== next) same = false;
      return next;
    });
    return same ? previous! : items as T;
  }
  const prior = previous && typeof previous === "object" && !Array.isArray(previous)
    ? previous as Record<string, unknown> : undefined;
  const copy = { ...value } as Record<string, unknown>;
  let same = !!prior && Object.keys(prior).length === Object.keys(value).length;
  for (const key of Object.keys(copy)) {
    const next = shareSnapshot(prior?.[key], copy[key]);
    if (!prior || prior[key] !== next || !Object.prototype.hasOwnProperty.call(prior, key)) same = false;
    copy[key] = next;
  }
  return same ? previous! : copy as T;
}
