import assert from "node:assert/strict";
import { test } from "node:test";
import { fromClient, fromMagpie } from "../src/agents/engines.ts";
import {
  getSpec,
  initialConfig,
  presets,
  promoteMember,
  reorderMembers,
} from "../src/agents/projects/schema.ts";
import {
  interrupt,
  offlineMessage,
  recoveryMode,
  recoverAssignments,
  taskOnly,
  updateView,
} from "../src/agents/projects/recovery.ts";

const page = presets.find((f) => f.id === "html-page");
function scenario() {
  const routes = [
    fromClient("antigravity", "claude-opus", "lead"),
    fromClient("codex", "astra", "astra"),
    fromMagpie("dsh", "proxy/deepseek-flash", "flash"),
    fromClient("codex", "sol", "sol"),
    fromClient("antigravity", "gemini-helium", "helium"),
  ];
  const project = {
    path: "C:\\fixture",
    config: initialConfig(routes, page.id),
  };
  const cells = [1, 2, 3, 4, 1, 1].map((model, i) => ({
    stage: [1, 2, 2, 3, 4, 5][i],
    model,
    state: "pending",
    attempt: 0,
    title: "task-" + i,
    goal: "task",
    why: "assigned",
    accept: "checks",
    reads: [],
    writes: [],
    after: i ? [1] : [],
    output: "discard this",
    note: "old",
  }));
  const job = {
    spec: structuredClone(getSpec(project, page, "goal")),
    view: {
      id: "old",
      status: "plan",
      cells,
      tests: [],
      changes: [],
      round: 0,
      stage: 0,
    },
  };
  return { project, job };
}

test("offline plans and partial runs are distinct, no replay during apply/stop or without a plan", () => {
  const { job } = scenario();
  const v = job.view;
  assert.equal(recoveryMode(v), null);
  assert.equal(recoveryMode(interrupt(v)), "plan");
  assert.equal(recoveryMode({ ...v, status: "interrupted" }), "plan");
  assert.equal(recoveryMode({ ...v, status: "saved" }), "plan");
  for (const status of ["paused", "working", "preview", "testApproval"])
    assert.equal(recoveryMode(interrupt({ ...v, status })), "restart");
  for (const status of ["applying", "stopping"])
    assert.equal(recoveryMode(interrupt({ ...v, status })), null);
  for (const status of ["cancelled", "failed", "done"])
    assert.equal(recoveryMode({ ...v, status }), null);
  assert.equal(recoveryMode(interrupt({ ...v, cells: [] })), null);
  for (const patch of [
    { stage: 1 },
    { tests: [{}] },
    { changes: [{}] },
    { round: 1 },
    { summary: "result" },
  ])
    assert.equal(
      recoveryMode({ ...v, status: "interrupted", ...patch }),
      "restart",
    );
  v.cells[1].attempt = 1;
  assert.equal(recoveryMode({ ...v, status: "interrupted" }), "restart");
});

test("legacy deadline failures can be replayed only as fresh, unapproved plans", () => {
  const {
    job: { view },
  } = scenario();
  view.status = "failed";
  const cell = view.cells[1];
  for (const note of [
    "客户端 170 秒未完成，已结束本次进程，未重试",
    "请求超时",
  ]) {
    cell.note = note;
    cell.state = "pending";
    assert.equal(recoveryMode(view), null);
    cell.state = "failed";
    assert.equal(recoveryMode(view), "restart");
    assert.equal(recoveryMode({ ...view, status: "done" }), null);
  }
  cell.note = "测试未通过";
  assert.equal(recoveryMode(view), null);
});
test("five-member pool keeps two Codex models, two Antigravity models and DSH separate after reordering", () => {
  const { project, job } = scenario();
  project.config = reorderMembers(project.config, 1, 3);
  const restored = recoverAssignments(project, page, job);
  assert.equal(restored.problem, "");
  assert.equal(restored.changed, false);
  assert.deepEqual(
    restored.entries.map((e) => e.previous),
    [1, 4, 2, 3, 1, 1],
  );
  assert.deepEqual(
    restored.entries.map((e) => restored.spec.members[e.previous - 1].route.id),
    ["lead", "astra", "flash", "sol", "lead", "lead"],
  );
  assert(
    restored.entries.every((e) => !("output" in e.task) && !("note" in e.task)),
  );
  project.config = promoteMember(project.config, 4);
  const moved = recoverAssignments(project, page, job);
  assert(moved.changed);
  assert.equal(moved.entries.at(-1).pinned, 1);
  assert.equal(moved.entries.at(-1).previous, 2);
  assert.equal(moved.spec.members[0].route.id, "helium");
  assert.equal(job.spec.members[0].route.id, "lead");
});

test("reused route ID cannot silently swap providers or endpoints; directory and stage drift fail closed", () => {
  const { project, job } = scenario();
  project.config.members[2].route.base = "http://127.0.0.1:3001/v1";
  const result = recoverAssignments(project, page, job);
  assert(result.changed);
  assert.equal(result.entries[2].previous, 0);
  assert.match(
    recoverAssignments({ ...project, path: "C:\\other" }, page, job).problem,
    /目录/,
  );
  const draft = job.view.cells.map(taskOnly);
  draft[1].stage = 5;
  assert.match(
    recoverAssignments(project, page, { ...job, draft }).problem,
    /分工/,
  );
});

test("archived workflow remaps pinned stages by identity, only pending jobs retain a draft", () => {
  const { project, job } = scenario();
  job.spec.stages[2].pinned = 4;
  project.config = reorderMembers(project.config, 3, 1);
  const result = recoverAssignments(
    project,
    { ...page, id: "saved-test" },
    job,
  );
  assert.equal(result.entries[3].pinned, 2);
  job.draft = job.view.cells.map(taskOnly);
  job.draft[1].model = 5;
  assert.equal(recoverAssignments(project, page, job).entries[1].previous, 5);
  for (const status of ["plan", "saved", "interrupted"])
    assert.deepEqual(updateView(job, { ...job.view, status }).draft, job.draft);
  for (const status of ["working", "cancelled", "failed", "done"])
    assert.equal(updateView(job, { ...job.view, status }).draft, undefined);
});

test("a saved failure returns to approval and lost preview bytes need manual reconciliation", () => {
  const v = {status:"interrupted",offlineFrom:"needsAction",stage:2,cells:[{state:"failed"}],
    tests:[],changes:[],failures:[{kind:"unknown"}]};
  assert.equal(recoveryMode(v),"plan");
  assert.equal(recoveryMode({...v,status:"saved"}),"plan");
  assert.equal(recoveryMode({...v,previewWritten:true}),null);
  assert.match(offlineMessage(v),/待处理问题/);
  assert.doesNotMatch(offlineMessage(v),/尚未开始/);
  assert.match(offlineMessage({...v,previewWritten:true}),/人工核对项目文件/);
});
