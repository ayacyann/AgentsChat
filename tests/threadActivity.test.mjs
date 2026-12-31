import test from "node:test";
import assert from "node:assert/strict";
import {
  sortProjectThreads,
  threadActivity,
  threadLatestMessageAt,
} from "../src/agents/sessions.ts";

const view = (status, patch = {}) => ({
  id: `run-${status}`,
  status,
  started: 100,
  ended: status === "done" ? 200 : 0,
  events: [],
  cells: [],
  conversation: [],
  appendMessages: [],
  ...patch,
});

const room = (id, patch = {}) => ({
  id,
  rows: [],
  ...patch,
});

test("project status distinguishes running, waiting, completed, failed and stopped", () => {
  for (const status of ["planning", "working", "applying", "stopping"]) {
    assert.deepEqual(threadActivity(room(status, { job: { view: view(status) } })), {
      state: "running",
      label: status === "working" ? "执行中" : status === "planning" ? "正在拆分" : status === "applying" ? "应用中" : "停止中",
    });
  }
  for (const status of ["plan", "paused", "implementationApproval", "testApproval", "needsAction", "preview"]) {
    assert.equal(threadActivity(room(status, { job: { view: view(status) } })).state, "waiting");
  }
  assert.equal(threadActivity(room("gate",{job:{view:view("implementationApproval")}})).label,"等待实施授权");
  assert.equal(threadActivity(room("done", { job: { view: view("done") } })).state, "completed");
  assert.equal(threadActivity(room("failed", { job: { view: view("failed") } })).state, "failed");
  assert.deepEqual(threadActivity(room("partial", { job: { view: view("partial") } })), {
    state: "failed", label: "部分交付，未全部验收",
  });
  for (const status of ["cancelled", "interrupted", "saved"]) {
    assert.equal(threadActivity(room(status, { job: { view: view(status) } })).state, "stopped");
  }
});

test("legacy runtime rows do not invent completion and explicit terminal rows remain readable", () => {
  assert.equal(threadActivity(room("legacy-running", { rows: [{ kind: "runtime", runKey: "r", text: "正在执行" }] })).state, "waiting");
  assert.equal(threadActivity(room("row-running", { rows: [{ kind: "runtime", runKey: "r", phaseStatus: "running", text: "正在执行" }] })).state, "running");
  assert.equal(threadActivity(room("row-done", { rows: [{ kind: "runtime", runKey: "r", phaseStatus: "completed", text: "已完成" }] })).state, "completed");
  assert.equal(threadActivity(room("draft-error", { draftError: "规划失败" })).state, "failed");
  assert.equal(threadActivity(room("submitted-draft", { draftSubmittedAt: 10 })).state, "waiting");
});

test("project rooms sort by latest visible message and keep source order on ties", () => {
  const older = room("older", { rows: [{ kind: "user", text: "old", time: 10 }] });
  const newer = room("newer", { job: { view: view("done", { conversation: [{ time: 30, role: "assistant", text: "new" }] }) } });
  const tiedA = room("tie-a", { rows: [{ kind: "user", text: "same", time: 50 }] });
  const tiedB = room("tie-b", { rows: [{ kind: "user", text: "same", time: 50 }] });
  assert.equal(threadLatestMessageAt(newer), 200);
  assert.deepEqual(sortProjectThreads([older, newer, tiedA, tiedB]).map((item) => item.id), ["newer", "tie-a", "tie-b", "older"]);
});

test("continuation and history timestamps move a room without changing project order", () => {
  const historyRoom = room("history", {
    rows: [],
    jobHistory: [{ view: view("done", { started: 70, ended: 0, conversation: [{ time: 80, role: "user", text: "续聊" }] }) }],
  });
  const freshRoom = room("fresh", { rows: [{ kind: "user", text: "最新", time: 90 }] });
  assert.deepEqual(sortProjectThreads([historyRoom, freshRoom]).map((item) => item.id), ["fresh", "history"]);
  const resumed = { ...historyRoom, id: "resumed", job: { view: view("working", { conversation: [{ time: 120, role: "user", text: "继续" }] }) } };
  assert.deepEqual(sortProjectThreads([historyRoom, resumed, freshRoom]).map((item) => item.id), ["resumed", "fresh", "history"]);
});

test("newly created project drafts sort before older project sessions", () => {
  const old = room("old", { rows: [{ kind: "user", text: "旧任务", time: 200 }] });
  const draft = room("draft", { draftProjectId: "project-a", createdAt: 1 });
  assert.equal(threadLatestMessageAt(draft), 1);
  assert.deepEqual(sortProjectThreads([old, draft]).map((item) => item.id), ["draft", "old"]);
});
