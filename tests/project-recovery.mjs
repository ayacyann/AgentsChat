// Two WebView2 processes never share a live profile. This test launches
// the previous application first when AGENTSCHAT_LEGACY_EXE is set.
import { checkBreaks } from "./composer-keys.mjs";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile, mkdtemp } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fromMagpie } from "../src/agents/engines.ts";
import { initialConfig, presets } from "../src/agents/projects/schema.ts";
import { models } from "../src/agents/workbuddy.ts";
import { projectHost } from "./project-host.mjs";
import { taskOnly } from "../src/agents/projects/recovery.ts";

const exe = path.resolve(
  process.env.AGENTSCHAT_TEST_EXE || "release/AgentsChat.exe",
);
const legacy = path.resolve(process.env.AGENTSCHAT_LEGACY_EXE || exe);
const basePort = Number(process.env.AGENTSCHAT_TEST_PORT ?? 19742);
const scratch = path.resolve(".dev/agent-lab/recovery-desktop");
await mkdir(scratch, { recursive: true });
const profile = await mkdtemp(path.join(scratch, "profile-"));
const root = await mkdtemp(path.join(scratch, "project-"));
const example = "mode: demo\napi_key: NEVER_SHARE_THIS_VALUE\n";
await writeFile(path.join(root, "config.yaml"), example);
await writeFile(path.join(root, "brief.txt"), "网页上应有一个标题。");
const workflow = presets.find((f) => f.id === "html-page");
const service = await projectHost();
service.state.mode = "recovery";
const routes = models.map((model, i) =>
  fromMagpie("direct", model, "saved-" + i, service.url + "/v1"),
);
const config = {
  ...initialConfig(routes, workflow.id),
  permission: "full",
  accountLimit: 2,
};
config.members.forEach((m) => (m.access = "full"));
const project = { id: "local", name: "网站项目", path: root, config };
const room = {
  id: "original-room",
  mode: "team",
  lead: "primary",
  slots: {},
  rows: [],
  projectId: project.id,
  workflow,
};
const goal = "根据现有项目完成网页、交互脚本及检查。";
let app,
  browser,
  p,
  port = basePort;
const errors = [];
const click = (name) => p.getByRole("button", { name, exact: true }).click();
const state = (phase) =>
  p.locator('.board[data-phase="' + phase + '"]').waitFor({ timeout: 22000 });
const ipc = (name, data = {}) =>
  p.evaluate(
    ([name, data]) => window.__TAURI_INTERNALS__.invoke(name, data),
    [name, data],
  );
const rooms = () =>
  p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.rooms.2")));
const job = async () => (await rooms()).find((t) => t.id === room.id).job;

function assertRestoredPlan(cells, original) {
  assert.equal(cells.length, original.length);
  assert.equal(new Set(cells.map(c => c.taskId)).size, original.length);
  for (const [i, saved] of original.entries()) {
    const cell = cells[i];
    assert.match(cell.taskId, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
    // Keep every original field, including a task ID if it already existed.
    // Missing fields in a pre-upgrade save may only acquire these defaults.
    assert.deepEqual(cell, {
      taskId: cell.taskId, highRisk:false, independentRequired:false, criteria:[],
      checkpoints:0, corrections:0, repairs:0, evidence:null, review:null,
      ...saved,
    });
  }
}
const capture = (name) =>
  p.screenshot({
    path: path.join(scratch, name + ".png"),
    animations: "disabled",
  });
const seed = async (list, pr = project) => {
  await p.evaluate(
    ({ pr, list, routes }) => {
      for (const [key, value] of Object.entries({
        "agentschat.projects.1": [pr],
        "agentschat.routes": routes,
        "agentschat.rooms.2": list,
        "agentschat.active-room.1": list[0].id,
      }))
        localStorage.setItem(key, JSON.stringify(value));
    },
    { pr, list, routes },
  );
  await p.reload();
};
async function open(binary) {
  const debug = ++port;
  app = spawn(binary, [], {
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...process.env,
      MAGPIE_ADDR: service.url,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --remote-debugging-port=" +
        debug,
    },
  });
  spawn(
    "pwsh.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      path.resolve("tests/hide-test-window.ps1"),
      String(app.pid),
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  for (let i = 0; i < 80 && !browser; i++) {
    await pause(200);
    if (app.exitCode !== null)
      throw Error("test process exited " + app.exitCode);
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:" + debug, {
        timeout: 800,
      });
    } catch {}
  }
  assert(browser);
  p = browser.contexts()[0].pages()[0];
  p.setDefaultTimeout(18000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.waitForFunction(() => window.__TAURI_INTERNALS__?.invoke);
  assert.equal((await ipc("inspect_magpie")).base, service.url + "/v1");
}
async function close() {
  if (!app) return;
  if (browser) {
    await browser.close();
    browser = undefined;
  }
  if (app.exitCode === null) {
    const ended = once(app, "exit");
    app.kill();
    await ended;
  }
  app = undefined;
  p = undefined;
}

// Exercise two real new app processes with no in-memory run or workspace in
// common. The old user confirmation must not authorize a same-length replacement.
async function restartEvidence() {
  const dir = await mkdtemp(path.join(scratch, "evidence-"));
  const target = path.join(dir, "version.txt");
  await writeFile(target, "BASE");
  const spec = {
    projectId: "version-project", roomId: "version-room", root:dir,
    goal:"生成四个字符并重新核对", title:"候选重验", main:1,
    parallel:2,accountLimit:1,permission:"full",rules:[],test:"static",repair:true,maxRollback:1,
    stages:[
      {kind:"build",title:"写入候选",access:"write"},
      {kind:"test",title:"测试候选",access:"read"},
      {kind:"review",title:"独立复核",access:"read"},
      {kind:"summary",title:"验收小结",access:"read"},
    ],members:config.members,
  };
  async function until(run, wanted) {
    for (let i=0; i<200; i++) {
      const v=await ipc("flow_status",{id:run.id});
      if (v.status===wanted) return v;
      if (["needsAction","failed","done","cancelled"].includes(v.status))
        throw Error(v.status+" "+v.message+" "+JSON.stringify(v.failures));
      await pause(100);
    }
    throw Error("missing phase "+wanted);
  }
  const action=(v,action,snapshotId=v.snapshotId)=>ipc("flow_action",{id:v.id,version:v.version,snapshotId,action});
  const after=v=>ipc("flow_diff",{id:v.id,path:"version.txt"}).then(d=>d.after);
  service.state.mode="snapshot";
  service.state.version="AAAA";
  const plan=await until(await ipc("flow_plan",{spec}),"plan");
  const a=await until(await action(plan,"approve"),"preview");
  assert.equal(await after(a),"AAAA");
  assert(a.tests[0].current && a.tests[0].ok && a.cells[2].review.independent);
  assert.equal(await readFile(target,"utf8"),"BASE");
  await close();
  await open(exe);
  const before=service.state.requests.length;
  service.state.version="BBBB";
  const restarted=await ipc("flow_resume",{spec,tasks:a.cells.map(taskOnly),previous:a});
  const b=await until(restarted,"preview");
  assert.equal(b.sourceRunId,a.id);
  assert.deepEqual(a.cells.map(c=>c.taskId),b.cells.map(c=>c.taskId));
  assert.equal(await after(b),"BBBB");
  assert.notEqual(b.snapshotId,a.snapshotId);
  assert.equal(b.tests.length,2);
  assert(!b.tests[0].current && b.tests[1].current && b.tests[1].ok);
  assert.equal(b.tests[0].evidence.evidenceId,a.tests[0].evidence.evidenceId);
  assert.equal(b.tests[1].evidence.snapshotId,b.snapshotId);
  assert.equal(service.state.requests.length,before+4);
  for (const [i,cell] of b.cells.entries()) {
    assert.notEqual(cell.evidence.evidenceId,a.cells[i].evidence.evidenceId);
    assert.equal(cell.evidence.runId,b.id);
    assert.equal(cell.responses[0].accepted,false);
  }
  await assert.rejects(action(a,"apply"),/离线/);
  for (const op of ["preview_write","apply"]) await assert.rejects(action(b,op,a.snapshotId),/候选版本已变化/);
  assert.equal(await readFile(target,"utf8"),"BASE");
  const done=await until(await action(b,"apply"),"done");
  assert.equal(done.acceptedSnapshot,b.snapshotId);
  assert.equal(await readFile(target,"utf8"),"BBBB");
  console.log("PASS restart A to B, complete re-review and re-test, prior preview/write rejected, only B applied");

  // A lost reply to a follow-up must never create a second successor, even
  // when the process holding the first successor has gone away.
  const origin={runId:b.id,messageId:"successor-message",sentAt:1700000000040,message:"再次核对"};
  const next={origin,spec:{...spec,goal:"用户追加要求：\n"+origin.message}};
  const successor=await until(await ipc("flow_plan",next),"plan");
  const revise={id:successor.id,projectId:spec.projectId,roomId:spec.roomId,
    messageId:"revision-message",sentAt:origin.sentAt+10,message:"不要更改文件范围"};
  await ipc("flow_message",revise);
  const sent=service.state.requests.length;
  await close();
  await open(exe);
  const saved=await ipc("flow_receipt",revise);
  assert.equal(saved.runId,successor.id);
  assert.equal(saved.sentAt,revise.sentAt);
  assert.equal(saved.status,"applied");
  const linked=await ipc("flow_receipt",{...revise,id:b.id,messageId:origin.messageId});
  assert.equal(linked.successor,successor.id);
  await assert.rejects(ipc("flow_plan",next),/离线/);
  await assert.rejects(ipc("flow_message",revise),/离线/);
  assert.equal(service.state.requests.length,sent);
  assert.equal(await readFile(target,"utf8"),"BBBB");
  console.log("PASS durable original-plan and successor receipts after exit, no extra calls or writes");
}

try {
  await open(legacy);
  await seed([room]);
  await p.getByLabel("项目目标").fill(goal);
  await click("生成计划");
  await state("plan");
  const initial = await job();
  assert.equal(initial.view.cells.length, 6);
  assert.equal(service.state.requests.length, 1);
  await p.reload();
  await state("plan");
  await close();

  // The old application itself marks the history as interrupted. No
  // fabricated job state is needed to reproduce the user's screenshot.
  await open(legacy);
  await state("interrupted");
  assert.equal((await job()).view.id, initial.view.id);
  await capture("old-offline");
  await close();
  await open(exe);
  await state("interrupted");
  await capture("recover");
  await p.locator(".action-wrap").screenshot({
    path: path.join(scratch, "action.png"),
    animations: "disabled",
  });
  await click("恢复原计划");
  await state("plan");
  const recovered = await job();
  assert.notEqual(recovered.view.id, initial.view.id);
  assert.equal(recovered.view.calls, 0);
  assertRestoredPlan(recovered.view.cells, initial.view.cells);
  assert.equal(recovered.view.tests.length,0);
  assert.equal(recovered.view.changes.length,0);
  assert.equal(recovered.view.acceptedSnapshot,"");
  assert(!recovered.view.filesApplied);
  assert(!recovered.view.previewWritten);
  assert.equal((await rooms()).length, 1);
  assert.equal(service.state.requests.length, 1);
  await assert.rejects(ipc("flow_plan", { spec: recovered.spec }), /已有任务/);
  await capture("review");
  console.log(
    "PASS", legacy===exe ? "same-profile restart" : "cross-version upgrade",
    "six original tasks, fresh evidence, no model requests, locked until approval",
  );
  await p.getByRole("button", { name: /批准并执行/ }).click();
  await p.locator(".scope-blocked").waitFor();
  await click("移出读取清单");
  const first = p.locator('.task-card[data-task="0"]');
  await first.locator(".scope-editor summary").click();
  await p
    .getByLabel("执行要求 1", { exact: true })
    .fill("只参考说明文件，保留导航层次。");
  await p.getByLabel("任务模型 4", { exact: true }).selectOption("1");
  assert.deepEqual((await job()).draft[0].reads, ["brief.txt"]);
  await p.reload();
  await state("plan");
  assert.equal((await job()).draft[3].model, 1);
  await close();
  await open(exe);
  await state("interrupted");
  await click("恢复原计划");
  await state("plan");
  const finalPlan = await job();
  assert.deepEqual(finalPlan.view.cells[0].reads, ["brief.txt"]);
  assert.equal(finalPlan.view.cells[0].goal, "只参考说明文件，保留导航层次。");
  assert.equal(finalPlan.view.cells[3].model, 1);
  assert.equal(service.state.requests.length, 1);
  assert.equal(finalPlan.view.calls, 0);
  assert.equal(finalPlan.draft, undefined);
  await p.getByRole("button", { name: /批准并执行/ }).click();
  await state("preview");
  assert(!existsSync(path.join(root, "index.html")));
  assert(!existsSync(path.join(root, "app.js")));
  assert.equal(service.state.requests.filter(([t]) => t === "plan").length, 1);
  assert.equal(service.state.requests.length, 7);
  assert.equal(service.state.leaked, false);
  await p.getByRole("button", { name: /验收并应用/ }).click();
  await click("确认写入");
  await state("done");
  assert.match(
    await readFile(path.join(root, "index.html"), "utf8"),
    /Local fixture/,
  );
  assert.match(
    await readFile(path.join(root, "app.js"), "utf8"),
    /dataset.ready/,
  );
  assert.equal(await readFile(path.join(root, "config.yaml"), "utf8"), example);
  console.log(
    "PASS protected file excluded, manual edits after restart, 6 tasks, separate final acceptance",
  );
  await capture("recovered-done");

  // A background tab can discover an expired lease before the user visits
  // it. Pre-0.5.4 sessions could put the main model in the second position.
  const old = structuredClone(initial);
  old.spec.main = 2;
  old.spec.members.reverse();
  old.spec.stages.forEach((s) => {
    if (s.pinned) s.pinned = 3 - s.pinned;
  });
  old.view.cells.forEach((c) => (c.model = 3 - c.model));
  await seed([
    { ...room, id: "other" },
    { ...room, job: old },
  ]);
  await p.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("agentschat.rooms.2"))[1]?.job?.view
        .status === "interrupted",
  );
  assert.equal((await job()).view.offlineFrom, "plan");
  const previous = p.locator(
    '.project-entry[data-room="original-room"] .project-room',
  );
  assert.match(await previous.getAttribute("title"), /可恢复/);
  await p
    .locator('.project-entry[data-room="original-room"] .room-flow')
    .filter({ hasText: /可恢复/ })
    .waitFor();
  await previous.click();
  await state("interrupted");
  await click("恢复原计划");
  await state("plan");
  assert.equal((await job()).spec.main, 1);
  assertRestoredPlan((await job()).view.cells, initial.view.cells);
  const held = (await job()).view;
  await p.locator('.task-card[data-task="1"] .scope-editor summary').click();
  await p
    .getByLabel("执行要求 2", { exact: true })
    .fill("调整设置后继续，保留当前计划。");
  await click("暂存计划");
  await state("saved");
  await p.reload();
  await state("saved");
  assert.equal((await job()).draft[1].goal, "调整设置后继续，保留当前计划。");
  assert.equal(
    (
      await ipc("flow_action", {
        id: held.id,
        version: held.version,
        action: "approve",
      })
    ).status,
    "saved",
  );
  await click("项目设置");
  await click("取消");
  await click("恢复原计划");
  await state("plan");
  assert.equal(
    (await job()).view.cells[1].goal,
    "调整设置后继续，保留当前计划。",
  );
  assert.notEqual((await job()).view.id, held.id);
  assert.equal(service.state.requests.length, 7);
  const discard = async () => {
    await click("放弃");
    await click("确认放弃");
    await state("cancelled");
  };
  await discard();
  console.log(
    "PASS background tab, old lead at #2, original assignments, save, stale approval refused, restore after reload",
  );

  // No replay of work or grants from a previously running session. Keep
  // the old record and require a deliberate choice for every removed route.
  const partial = structuredClone(initial);
  partial.view.status = "interrupted";
  partial.view.cells[0].state = "done";
  partial.view.cells[0].attempt = 1;
  partial.view.stage = 2;
  partial.view.ended = Date.now();
  const pr = structuredClone(project);
  pr.config.members.splice(1, 1);
  pr.config.permission = "read";
  await seed([{ ...room, job: partial }], pr);
  await state("interrupted");
  await click("按原计划重跑");
  const load = p.getByRole("button", { name: "载入计划", exact: true });
  assert(await load.isDisabled());
  assert.match(
    await p
      .getByLabel("恢复任务模型 2", { exact: true })
      .locator('option[value="1"]')
      .innerText(),
    /只读/,
  );
  await capture("remap");
  for (const [i, cell] of partial.view.cells.entries()) {
    const pick = p.getByLabel("恢复任务模型 " + (i + 1), { exact: true });
    if (cell.model === 2) {
      assert.equal(await pick.inputValue(), "0");
      await pick.selectOption("1");
    }
  }
  await load.click();
  await state("plan");
  const updated = await rooms();
  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, room.id);
  assert.deepEqual(updated[0].jobHistory.at(-1), partial);
  assert.equal(service.state.requests.length,7);
  const fresh = updated[0].job;
  assert.equal(fresh.restoredFrom, partial.view.id);
  assert.equal(fresh.spec.permission, "read");
  assert.equal(fresh.view.calls, 0);
  assert.equal(fresh.view.tests.length, 0);
  assert.equal(fresh.view.changes.length, 0);
  assert(
    fresh.view.cells.every(
      (c) => c.model === 1 && c.state === "pending" && !c.attempt,
    ),
  );
  await p.getByRole("button", { name: /批准并执行/ }).click();
  await p
    .locator(".action-wrap [role=alert]")
    .filter({ hasText: "无写权限" })
    .waitFor();
  assert.equal(service.state.requests.length, 7);
  await discard();
  console.log(
    "PASS same-room replay with original history, missing model reassignment, current read-only access enforced",
  );

  await seed([{ ...room, id: "keytest" }]);
  const goalBox = p.getByLabel("项目目标");
  await goalBox.fill("试用");
  await p.getByRole("button", { name: "生成计划" }).click({ trial: true });
  await checkBreaks(goalBox);
  await goalBox.fill("第一行");
  await goalBox.press("Control+Enter");
  await goalBox.pressSequentially("Hello");
  await goalBox.press("Shift+Enter");
  await goalBox.pressSequentially("Web");
  assert.equal(await goalBox.inputValue(), "第一行\nHello\nWeb");
  assert.equal(service.state.requests.length, 7);
  await goalBox.press("Enter");
  await state("plan");
  const keyboardPlan=(await rooms())[0].job;
  assert.equal(keyboardPlan.spec.goal, "第一行\nHello\nWeb");
  assert.equal(keyboardPlan.view.calls,1);
  assert.equal(service.state.requests.length,8);
  await discard();
  console.log(
    "PASS WebView2 Enter / Shift+Enter / Ctrl+Enter, selection, undo, length, IME events and one plan before approval",
  );
  service.state.mode = "keyboard";
  for (const mode of ["primary", "team"]) {
    const primary = routes[0],
      secondary = routes[1];
    await seed([
      {
        id: "chat-" + mode,
        mode,
        lead: "primary",
        slots: mode === "team" ? { primary, secondary } : { primary },
        rows: [],
      },
    ]);
    const sent = service.state.requests.length;
    const box = p.getByLabel("输入消息");
    await box.fill("检查授权");
    await p.getByLabel("发送", { exact: true }).click({ trial: true });
    await checkBreaks(box);
    await box.fill("第一行第二行第三行");
    await box.evaluate((el) => el.setSelectionRange(3, 3));
    await box.press("Shift+Enter");
    await box.evaluate((el) => el.setSelectionRange(7, 7));
    await box.press("Control+Enter");
    const text = "第一行\n第二行\n第三行";
    assert.equal(await box.inputValue(), text);
    assert.equal(service.state.requests.length, sent);
    await box.press("Enter");
    if (mode === "team")
      await p
        .locator("article em")
        .getByText("定稿", { exact: true })
        .waitFor();
    else
      await p
        .getByText("已收到换行测试 " + primary.model, { exact: true })
        .waitFor();
    assert.equal(await box.inputValue(), "");
    const expected =
      mode === "team" ? [primary, secondary, primary] : [primary];
    assert.deepEqual(
      service.state.requests.slice(sent),
      expected.map((r) => ["message", r.model, text]),
    );
    assert.equal((await rooms())[0].rows[0].text, text);
    console.log(
      "PASS WebView2",
      mode,
      "one submission preserves all three lines",
    );
  }
  await restartEvidence();
  assert.deepEqual(errors, []);
} catch (e) {
  if (p && !p.isClosed()) {
    await capture("failed").catch(() => {});
    console.error(
      await p
        .locator(".phase-msg,[role=alert]")
        .allTextContents()
        .catch(() => []),
    );
  }
  console.error(errors);
  throw e;
} finally {
  await close();
  service.close();
}
