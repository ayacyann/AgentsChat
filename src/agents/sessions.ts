import { models, type Model } from "./workbuddy.ts";
import {
  fromMagpie,
  isMagpie,
  sameConnection,
  type Route,
  type Gateway,
} from "./engines.ts";
import type { Job } from "./projects/schema.ts";

// Seat identity is independent of the provider and model chosen for the task.
export const seats = ["primary", "secondary"] as const;
export type Seat = (typeof seats)[number];
export type Slots = Partial<Record<Seat, Route>>;
export type Row = {
  text: string;
  extra?: Route;
  model?: Seat;
  stage?: string;
  elapsed?: number;
  usage?: number;
};
export type Thread = {
  projectId?: string;
  job?: Job;
  seed?: string;
  extra?: Route[];
  id: string;
  mode: Seat | "team";
  slots: Slots;
  rows: Row[];
  lead: Seat;
};
export function fresh(
  mode: Thread["mode"] = "team",
  lead: Seat = "primary",
): Thread {
  return { id: crypto.randomUUID(), mode, lead, slots: {}, rows: [] };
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

// Only bring forward Magpie routes the user already pinned or assigned.
// An old catalog, a binding or an unused starter conversation is not consent.
export function retainSavedMagpie(
  saved: Route[],
  referenced: Route[],
  excluded: (r: Route) => boolean,
) {
  const list = [...saved];
  for (const r of referenced) {
    if (!r || r.auth !== "none" || !isMagpie(r) || excluded(r)) continue;
    if (!/^(?:magpie-[01]$|quick-|project-|linked-|dsh-flash$)/.test(r.id))
      continue;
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
