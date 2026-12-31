import test from "node:test";
import assert from "node:assert/strict";
import { createSessionWriter } from "../src/agents/sessions.ts";
import { mergeAgentContexts } from "../src/agents/projects/schema.ts";
import { statusPoll, shareSnapshot } from "../src/agents/projects/statusPoll.ts";

test("poll cursors are scoped to a run, survive failed reads and reset on remount", async t => {
  const calls = [];
  const pending = [];
  const view = { id: "a", version: 1, cells: [] };
  const original = globalThis.window;
  t.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original; });
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (method, args) => {
    assert.equal(method, "flow_status");
    calls.push(args);
    const value = pending.shift();
    if (value instanceof Error) throw value;
    return value;
  } } };
  const a = statusPoll("a");
  const b = statusPoll("b");
  pending.push({ cursor: "a:1", view }, null, { cursor: "b:1", view: { ...view, id: "b" } },
    new Error("暂时无法连接"), { cursor: "b:2", view: { ...view, id: "b" } },
    { cursor: "", view }, view, { cursor: "a:5", view }, view);
  assert.deepEqual(await a(), view);
  assert.equal(await a(), null);
  assert.equal((await b()).id, "b");
  await assert.rejects(a(), /暂时/);
  await assert.rejects(a(), /不匹配/);
  assert.deepEqual(await a(), view);
  assert.deepEqual(await a(), view);
  await a();
  await statusPoll("a")();
  assert.deepEqual(calls.map(({ id, known }) => [id, known]), [
    ["a", ""], ["a", "a:1"], ["b", ""], ["a", "a:1"], ["a", "a:1"],
    ["a", "a:1"], ["a", ""], ["a", ""], ["a", ""],
  ]);
});

test("same-version output, event and receipt updates retain untouched branches and all previous turns", () => {
  const previous = {
    id: "first", version: 4, status: "working", events: [{ time: 1, text: "执行中" }],
    cells: [{ responses: [{ text: "原答复" }] }, { responses: [], output: "" }],
    agentContext: { member: [{ time: 1, text: "完整原文\n\n第二段" }] },
    appendMessages: [{ id: "m", status: "processing" }], old: "removed",
  };
  assert.equal(shareSnapshot(previous, structuredClone(previous)), previous);
  const next = structuredClone(previous);
  next.events.push({ time: 2, text: "完成" });
  next.cells[1].output = "第二个任务";
  next.cells[1].responses.push({ text: "第二个任务" });
  next.appendMessages[0].status = "applied";
  delete next.old;
  next.missing = null;
  const saved = shareSnapshot(previous, next);
  assert.deepEqual(saved, next);
  assert.notEqual(saved, previous);
  assert.equal(saved.events[0], previous.events[0]);
  assert.equal(saved.cells[0], previous.cells[0]);
  assert.equal(saved.agentContext, previous.agentContext);
  assert.notEqual(saved.cells[1], previous.cells[1]);
  next.cells[1].responses.push({ text: "later" });
  assert.equal(saved.cells[1].responses.length, 1);
  assert.equal(previous.cells[1].responses.length, 0);
  assert.deepEqual(shareSnapshot({ a: [] }, { a: {} }), { a: {} });
  assert.deepEqual(shareSnapshot({ a: 1 }, { b: 1 }), { b: 1 });
});

test("overlapping histories preserve long prefixes, repeated turns at different times and ties", () => {
  const turns = Array.from({ length: 2048 }, (_, time) =>
    ({ time, role: "assistant", agent: "甲", model: "a", text: "重复文本" }));
  const last = turns.at(-1);
  const distinct = [{ ...last, text: "另一条" }, { ...last, role: "user" },
    { ...last, model: "b" }, { ...last, agent: "乙" }];
  const result = mergeAgentContexts([{ a: turns, empty: [] }, undefined,
    { a: [...turns].reverse().concat(distinct, last), b: [last] }]);
  assert.deepEqual(result, { a: [...turns, ...distinct], empty: [], b: [last] });
  assert.equal(turns.length, 2048);
});

test("synchronous room persistence keeps byte-identical JSON, retries quota errors and forces a save before ack", t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => { if (old) Object.defineProperty(globalThis, "localStorage", old); else delete globalThis.localStorage; });
  const writes = [];
  let fail = false;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    setItem(key, raw) {
      if (fail) throw new Error("quota");
      writes.push([key, raw]);
    },
  } });
  const history = [{ id: "r1", rows: [{ text: "同名" }, { text: "同名" }],
    jobHistory: [{ view: { agentContext: { a: [{ text: "第一行\n第二行" }] } } }] }];
  const active = { id: "r2", followupDraft: "未发送", job: { view: { cells: [], events: [] } } };
  const rooms = [...history, active];
  const writer = createSessionWriter();
  writer.value("projects", history);
  writer.rooms("rooms", rooms, false);
  writer.value("projects", history);
  writer.rooms("rooms", rooms.slice(), false);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes.at(-1), ["rooms", JSON.stringify(rooms)]);
  const updated = [{ ...active, followupDraft: "保留换行\n和引号\"" }, ...history];
  fail = true;
  assert.throws(() => writer.rooms("rooms", updated, false), /quota/);
  fail = false;
  writer.rooms("rooms", updated, false);
  writer.rooms("rooms", updated, true);
  assert.equal(writes.length, 4);
  assert.deepEqual(writes.at(-1), ["rooms", JSON.stringify(updated)]);
  writer.rooms("rooms", [], false);
  assert.deepEqual(writes.at(-1), ["rooms", "[]"]);
});
