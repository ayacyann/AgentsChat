import assert from "node:assert/strict";
import { test } from "node:test";
import { fromClient, fromMagpie } from "../src/agents/engines.ts";
import { canRecheckWritten } from "../src/agents/projects/writtenRecheck.ts";
import {
  getSpec,
  initialConfig,
  presets,
  promoteMember,
  reorderMembers,
} from "../src/agents/projects/schema.ts";
import {
  archivedReport,
  continuationIds,
  elapsedTime,
  interrupt,
  interruptedPlanning,
  offlineMessage,
  runningCells,
  taskDisplayState,
  recoveryMode,
  recoverAssignments,
  taskOnly,
  updateView,
} from "../src/agents/projects/recovery.ts";

test("closing during a delivery summary keeps the user's decision and never restores a write grant", () => {
  const { job } = scenario();
  const view = { ...job.view, status:"reporting", started:100, events:[], changes:[{path:"a.txt"}],
    summary:"合成测试未通过", deferredDelivery:{ disposition:"written", byLead:false,previous:false },
    filesApplied:true,acceptedSnapshot:"",deliveryOptions:{writeCurrent:true} };
  const recovered = interrupt(view);
  assert.equal(recovered.status,"partial");
  assert.equal(recovered.summary,view.summary);
  assert.equal(recovered.deliveryOptions,undefined);
  assert.equal(recoveryMode(recovered),null);
  assert.equal(canRecheckWritten(recovered),true);
  assert.equal(canRecheckWritten({...recovered,filesApplied:false,deferredDelivery:{disposition:"report"}}),false);
  assert.equal(canRecheckWritten({...recovered,acceptedSnapshot:"accepted"}),false);
  assert.equal(interrupt({...view,status:"testApproval",deferredDelivery:undefined}).status,"interrupted");
});

test("an old per-run test choice can suggest rechecking only the original room's receipts", () => {
  const spec = {projectId:"j",roomId:"r",root:"sample",test:"static"};
  const old = {spec,view:{id:"original",reusableTaskIds:["r1","r2","r3"],caseTest:"node"}};
  const view = {sourceRunId:"original",snapshotId:"",cells:[{taskId:"r1"},{taskId:"r2"}],
    reusableTaskIds:[],rerunReasons:{r1:"计划、权限或交接版本与原轮不一致",r2:"当前清单缺少文件"}};
  const job = {spec,view};
  assert.deepEqual(continuationIds(job,[old]),["r1"]);
  assert.deepEqual(continuationIds(job,[{...old,spec:{...spec,roomId:"other"}}]),[]);
  assert.deepEqual(continuationIds(job,[{...old,view:{...old.view,filesApplied:true}}]),[]);
  assert.deepEqual(continuationIds({...job,view:{...view,snapshotId:"approved"}},[old]),[]);
});

test("idle and interrupted runs never include time spent awaiting a decision or offline", () => {
  const base = { started: 100, ended: 0, events: [{time: 750}], cells: [], elapsedMs: 260, activeSince: 500 };
  assert.equal(elapsedTime({...base, status:"working"},1000),760);
  for (const status of ["plan","needsAction","testApproval","paused","stopping","preview","failed","partial","interrupted"]) {
    assert.equal(elapsedTime({...base, status},50000),260,status);
  }
  const offline = interrupt({...base,status:"working"});
  assert.equal(elapsedTime(offline,90000),510);
  assert.equal(offline.activeSince,0);
  const legacy = {started:100, cells:[], events:base.events, status:"needsAction"};
  assert.equal(elapsedTime(legacy,99000),650);
  assert.equal(elapsedTime(interrupt(legacy),99000),650);
});

test("host disappearance ends live indications without rewriting tasks, calls, history or drafts", () => {
  const { job } = scenario();
  const states = ["busy", "queued", "pending", "done", "failed", "checkpoint"];
  const view = {
    ...job.view, status: "working", started: 100, events: [{ time: 200, text: "正在派发" }],
    cells: job.view.cells.map((cell, i) => ({
      ...cell, state: states[i], taskId: String(i), started: i === 0 ? 110 : 0,
      attempt: i === 0 || i === 3 ? 1 : 0, note: i === 0 ? "正在执行" : "",
      output: i === 3 ? "完整交付" : "", responses: i === 3 ? [{ kind: "reply", text: "完整交付" }] : [],
    })),
    usage: [{ result: "pending", callId: "unconfirmed" }, { result: "ok", callId: "received" }],
    agentContext: { member: [{ role: "assistant", text: "保留上下文" }] },
    appendMessages: [{ id: "sent", status: "processing" }],
  };
  const draft = view.cells.map(taskOnly);
  const before = structuredClone(view);
  assert.deepEqual(runningCells(view), [view.cells[0]]);
  assert.deepEqual(view.cells.map(c => taskDisplayState(view, c)), states);
  const offline = interrupt(view);
  const next = updateView({ ...job, view, draft }, offline);
  assert.deepEqual(next.draft, draft);
  assert.deepEqual(next.view.cells.map(c => taskDisplayState(next.view, c)),
    ["interrupted", "notStarted", "notStarted", "done", "failed", "notReviewed"]);
  assert.deepEqual(runningCells(next.view), []);
  assert.match(archivedReport(next.view), /完整交付/);
  assert.doesNotMatch(archivedReport(next.view), /正在执行/);
  assert.deepEqual(view, before);
  for (const key of ["cells", "events", "usage", "agentContext", "appendMessages"])
    assert.deepEqual(next.view[key], before[key], key);
  for (const status of ["cancelled", "failed", "partial", "done", "saved", "interrupted"]) {
    const old = { ...view, status, ended: 0 };
    assert.equal(runningCells(old).length, 0);
    assert.notEqual(taskDisplayState(old, old.cells[0]), "busy");
    assert.notEqual(taskDisplayState(old, old.cells[1]), "queued");
  }
});

test("reassigning an interrupted task preserves both member memories in separate contexts", () => {
  const {project, job} = scenario();
  const keys=job.spec.members.slice(0,2).map(m=>m.label+"::"+m.route.id);
  job.view.agentContext=Object.fromEntries(keys.map((k,i)=>[k,[{text:"private-"+i}]]));
  job.view.status="partial";
  assert.equal(recoveryMode(job.view),"restart");
  const recovered=recoverAssignments(project,page,job);
  assert.equal(recovered.spec.agentContext[keys[1]][0].text,"private-1");
  assert.equal(recovered.spec.agentContext[keys[0]][0].text,"private-0");
  assert.equal(recoveryMode({...job.view,previewWritten:true,filesApplied:false}),null);
});

test("old interrupted records expose usable work without trusting rejected output", () => {
  const { job: {view} } = scenario();
  Object.assign(view, {status:"interrupted",offlineFrom:"needsAction"});
  Object.assign(view.cells[0], {state:"done",attempt:1,output:"KEEP"});
  Object.assign(view.cells[1], {state:"failed",attempt:1,output:"NEVER TRUST",note:"回执缺失"});
  const report=archivedReport(view);
  assert.match(report,/KEEP/);
  assert.match(report,/回执缺失/);
  assert.doesNotMatch(report,/NEVER TRUST/);
  assert.equal(view.summary,undefined);
});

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

test("read-only interruptions explain that nothing will be replayed and writes keep the warning", () => {
  const v = {status:"interrupted", offlineFrom:"working", stage:1, cells:[{writes:[]}], tests:[], changes:[]};
  assert.match(offlineMessage(v), /不会自动重跑或发送草稿/);
  assert.doesNotMatch(offlineMessage(v), /未验收的文件/);
  assert.match(offlineMessage({...v, cells:[{writes:["sample.txt"]}]}), /未验收的文件/);
  assert.match(offlineMessage({...v, changes:[{}]}), /未验收的文件/);
});

test("only planning interrupted before the task list existed replaces task metrics", () => {
  const { job: { view } } = scenario();
  const planning = { ...view, status: "planning", started: 100, cells: [],
    events: [{ time: 250 }], usage: [{ result: "pending", callId: "planning" }] };
  const stopped = interrupt(planning);
  assert.equal(interruptedPlanning(stopped), true);
  assert.equal(interruptedPlanning(planning), false);
  assert.equal(interruptedPlanning({ ...stopped, cells: view.cells }), false);
  for (const status of ["working", "applying", "stopping", "needsAction"])
    assert.equal(interruptedPlanning(interrupt({ ...planning, status })), false);
  assert.equal(elapsedTime(stopped, 99999), 150);
  assert.deepEqual(stopped.usage, planning.usage);
  assert.equal(recoveryMode(stopped), null);
  assert.equal(archivedReport(stopped), "");
});

test("dispatch alone is not partial delivery and cannot create a report from unfinished output", () => {
  const { job: { view } } = scenario();
  const cells = view.cells.map((task, i) => ({
    ...task, state: i < 3 ? "busy" : i === 3 ? "queued" : "pending",
    attempt: i < 3 ? 1 : 0, started: i < 3 ? 100 : 0, ended: 0, note: "", output: "",
  }));
  const stopped = interrupt({ ...view, status: "working", started: 100, cells });
  const before = structuredClone(stopped);
  assert.equal(archivedReport(stopped), "");
  assert.deepEqual(stopped, before);

  const mixedCells = structuredClone(cells);
  Object.assign(mixedCells[2], { state: "done", ended: 19600, output: "仅此项完整" });
  mixedCells[0].output = "上次未核验的内容";
  const mixed = interrupt({ ...view, status: "working", started: 100, cells: mixedCells });
  assert.equal(mixed.ended, 19600);
  assert.match(archivedReport(mixed), /^## 阶段交付报告[\s\S]*仅此项完整/);
  assert.doesNotMatch(archivedReport(mixed), /上次未核验的内容/);
  assert.equal(taskDisplayState(mixed, mixed.cells[0]), "interrupted");
  assert.equal(mixed.cells[0].ended, 0);
  assert.equal(taskDisplayState(mixed, mixed.cells[2]), "done");
});

test("interrupted work keeps file, review and failure records without claiming delivery", () => {
  const { job: { view } } = scenario();
  const task = { ...view.cells[0], state: "busy", attempt: 1, output: "不可采纳" };
  const stopped = interrupt({ ...view, status: "working", started: 100, cells: [task] });
  for (const patch of [
    { previewWritten: true }, { filesApplied: true }, { writeDuringRun: true },
    { changes: [{ path: "a.txt" }] }, { tests: [{ ok: false }] },
    { blockers: ["待核对"] }, { offlineFrom: "needsAction" }, { offlineFrom: "applying" },
    { preconditions: [{ status: "failed" }] }, { cells: [{ ...task, attempt: 2 }] },
    { cells: [{ ...task, state: "failed" }] }, { cells: [{ ...task, state: "checkpoint" }] },
    { cells: [{ ...task, highRisk: true }] }, { cells: [{ ...task, commandResults: [{}] }] },
  ]) {
    const record = archivedReport({ ...stopped, ...patch });
    assert.match(record, /^## 中断记录/);
    assert.doesNotMatch(record, /阶段交付报告|不可采纳/);
  }
  assert.match(archivedReport({ ...stopped, failures: [{ detail: "仍需授权" }] }), /仍需授权/);
  assert.equal(archivedReport({ ...stopped, summary: "## 阶段交付报告\n原始报告" }), "");
  for (const status of ["failed", "saved"])
    assert.match(archivedReport({ ...stopped, status }), /^## 阶段交付报告/);
});
