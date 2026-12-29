import { isAntigravityOrchestrator, isMagpie, type Route } from "./engines.ts";

// Exclude an auto-discovered entry by its logical route. Magpie may restart
// on a new port and the same model can appear as a shortcut or a catalog row.
// A different client, an API key or a different provider stays independent.
export function discoveryKey(r: Route) {
  const kind = r.auth === "client" ? "native" : isMagpie(r) ? "magpie" : "";
  return kind ? JSON.stringify([kind, r.engine, r.model]) : "";
}
export const exclusionStorage = "agentschat.excluded.1";
export const pinStorage = "agentschat.solo.1";
export const routeStorage = "agentschat.routes";
export const nameStorage = "agentschat.names";
export function exclusions(): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(exclusionStorage) || "[]");
    return Array.isArray(data)
      ? data.filter((v) => typeof v === "string" && !!v)
      : [];
  } catch {
    return [];
  }
}
export function removeFromDiscovery(keys: string[], route: Route) {
  const key = discoveryKey(route);
  return key && !keys.includes(key) ? [...keys, key] : keys;
}
export function includeInDiscovery(keys: string[], routes: Route[]) {
  const added = new Set(routes.map(discoveryKey));
  return keys.filter((k) => !added.has(k));
}
export function matchesRemoval(r: Route, removed: Route) {
  // Unchecking the one visible mode must not reveal a second saved alias.
  if (isAntigravityOrchestrator(r) && isAntigravityOrchestrator(removed)) return true;
  const key = discoveryKey(removed);
  return r.id === removed.id || (!!key && discoveryKey(r) === key);
}
// Stage all profile changes before touching the credential vault. The caller
// can restore the old values if the vault rejects a deletion.
export function writeProfile(changes: Record<string, unknown>) {
  const undo = new Map<string, string | null>();
  const rollback = () => {
    for (const [key, old] of [...undo].reverse()) {
      if (old === null) localStorage.removeItem(key);
      else localStorage.setItem(key, old);
    }
  };
  try {
    for (const [key, value] of Object.entries(changes)) {
      const old = localStorage.getItem(key);
      const next = JSON.stringify(value);
      if (next === old) continue;
      localStorage.setItem(key, next);
      undo.set(key, old);
    }
    return rollback;
  } catch {
    rollback();
    throw Error("无法保存模型池，请检查本机存储空间。");
  }
}
