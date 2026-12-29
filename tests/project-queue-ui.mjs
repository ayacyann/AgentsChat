// node tests/project-queue-ui.mjs [build-directory | --dev]
// The only server is local Vite. All views, pictures and IPC replies are synthetic.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { createServer, preview } from "vite";
import { clientIds, fromClient } from "../src/agents/engines.ts";
import { models } from "../src/agents/workbuddy.ts";
import { getSpec, initialConfig, presets } from "../src/agents/projects/schema.ts";
import { button, checkCompactTray, pasteOrDrop, plannerSettings, sampleImage } from "./project-pictures-ui.mjs";
import { configured, direct, seedProfile } from "./sample-pool.mjs";

const roomId = "queue-room", runId = "original-run", projectId = "queue-project";
const nextId = "successor-run", key = "agentschat.pending-project-messages." + roomId;
const composer = p => p.getByLabel("继续与主控对话", { exact: true });
const calls = p => p.evaluate(() => window.queueIPC.calls);
const pending = p => p.evaluate(k => JSON.parse(localStorage.getItem(k) || "[]"), key);
const waitForCall = (p, i) => p.waitForFunction(i => !!window.queueIPC.gates[i], i);
const finish = (p, i, result = "applied") => p.evaluate(([i, result]) => window.queueIPC.gates[i](result), [i, result]);
const choose = (p, id) => p.locator('[data-room="' + id + '"] .project-room').click();
const noCheckButton = async p => assert.equal(await p.locator(".conversation-queue button").filter({ hasText: "核对状态" }).count(), 0);

async function setup(p, status, orchestrated) {
  const workflow = presets.find(f => f.id === "general");
  const routes = orchestrated ? [fromClient("antigravity", "@orchestrator", "queue-lead"), direct[1]] : direct;
  const project = { id: projectId, name: "队列样本", path: "C:/synthetic/queue", config: initialConfig(routes, workflow.id) };
  const spec = getSpec(project, workflow, "合成原任务", {}, roomId);
  const started = Date.now() - 6000;
  const view = {
    id: runId, projectId, roomId, status, started, ended: ["done","cancelled"].includes(status) ? started + 500 : 0,
    version: 1, round: 1, stage: 0, peak: 1, calls: 1, fileCount: 0, message: "合成样本", summary: "",
    cells: [], events: [], changes: [], tests: [], appendMessages: [],
    conversation: [{ time: started, role: "user", text: spec.goal }],
  };
  const room = { id: roomId, mode: "team", lead: "primary", slots: {}, rows: [], workflow };
  await seedProfile(p, { ...configured, "agentschat.routes": routes, "agentschat.projects.1": [project], "agentschat.active-room.1": roomId,
    "agentschat.rooms.2": [{ ...room, projectId, job: { spec, view } },
      { ...room, id: "other", draftProjectId: projectId, seed: "另一会话的隔离草稿" }] });
  await p.addInitScript(({ ids, models, roomId, nextId, initial }) => {
    window.isTauri = true;
    // Persisted snapshots survive reload, pending promises and IPC counters do not.
    let view = JSON.parse(localStorage.getItem("agentschat.rooms.2") || "[]").find(r => r.id === roomId)?.job.view ?? initial;
    const q = window.queueIPC = { calls: [], gates: [], queries: [], statusReads: 0, active: 0, peak: 0 };
    window.__TAURI_INTERNALS__ = { async invoke(method, args) {
      if (method === "available_agents") return Object.fromEntries(ids.map(k => [k, true]));
      if (method === "inspect_agent") return { status: "authorized", version: "1.0" };
      if (method === "inspect_magpie") return { status: "online", base: "http://127.0.0.1:3425/v1", bindings: {}, models };
      if (method === "credential_status") return {};
      if (method === "flow_live") return [];
      if (method === "flow_status") {
        if (args.id !== view.id) throw Error("原轮已结束");
        q.statusReads++;
        // Like the archived WebView fixture, the host still has an earlier
        // snapshot with the same version but a different terminal status.
        if (view.status === "cancelled") return { ...view, status: "done" };
        return structuredClone(view);
      }
      if (method === "flow_receipt") {
        q.queries.push(args);
        const receipt = view.appendMessages.find(r => r.id === args.messageId && r.runId === args.id);
        if (!receipt) throw Error("合成回执暂不可用");
        return structuredClone(receipt);
      }
      if (!["flow_message", "flow_plan", "route_chat"].includes(method)) throw Error("unavailable " + method);
      const plan = method === "flow_plan", request = plan ? args.origin : args;
      const { message, messageId, sentAt, retryOf } = request || {};
      const runId = plan ? request?.runId : args.id;
      const { projectId, roomId } = plan ? args.spec : args;
      const images = [];
      const index = q.calls.push({ method, runId, projectId, roomId, message, messageId, sentAt, retryOf, images }) - 1;
      q.peak = Math.max(q.peak, ++q.active);
      try {
        for (const image of args.images || []) {
          const data = Uint8Array.from(atob(image.data), c => c.charCodeAt(0));
          const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
          const digest = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
          images.push({ id: image.id, mime: image.mime, digest, allowPlanner: !!image.allowPlanner });
        }
        const result = await new Promise(resolve => { q.gates[index] = resolve; });
        const status = result === "saved" ? "failed" : result;
        if (status === "unknown") throw Error("合成 IPC 应答丢失");
        if (plan) {
          view = { ...view, id: nextId, sourceRunId: runId, status: "planning", version: 0, round: view.round + 1,
            started: Date.now(), ended: 0, conversation: [], appendMessages: [] };
          q.ready = () => { view.status = "plan"; view.version++; };
        }
        view.version++;
        view.conversation.push({ role: "user", time: sentAt, text: message, messageId, imageIds: images.map(i => i.id) });
        view.appendMessages.push({ runId, id: messageId, time: Date.now(), sentAt, status,
          ...(plan && { needsPlan: true, successor: nextId }) });
        if (result === "saved") {
          view.status = "saved";
          view.ended = Date.now();
          throw Error("合成修订失败，原计划已暂存");
        }
        return structuredClone(view);
      } finally { q.active--; }
    } };
  }, { ids: clientIds, models, roomId, nextId, initial: view });
}

async function send(p, text, busy = false, image) {
  const input = composer(p);
  await input.fill(text);
  if (image) {
    await pasteOrDrop(input, image);
    await checkCompactTray(p);
  }
  if (busy) await button(p, "继续发送").click();
  else await input.press("Enter");
  assert.equal(await input.inputValue(), "");
}

async function verifySequence(p, expected, image, allowPlanner = false) {
  await p.locator(".conversation-queue").waitFor({ state: "detached" });
  const received = await calls(p);
  assert.deepEqual(received.map(c => [c.method, c.runId, c.message]), expected);
  assert.ok(received.every(c => c.projectId === projectId && c.roomId === roomId && c.messageId && c.sentAt));
  assert.equal(new Set(received.map(c => c.messageId)).size, received.length);
  assert.equal(await p.evaluate(() => window.queueIPC.peak), 1, "同会话请求必须串行");
  const id = createHash("sha256").update(image.buffer).digest("hex");
  assert.deepEqual(received[1].images, [{ id, mime: image.mimeType, digest: id, allowPlanner }]);
  assert.deepEqual(received.flatMap(c => c.images), received[1].images);
  assert.deepEqual(await pending(p), []);
  assert.ok(await p.evaluate(() => Object.values(localStorage).every(s => !s.includes("iVBORw0K") && !s.includes("data:image"))));
  await p.waitForFunction(({ roomId, id }) => JSON.parse(localStorage.getItem("agentschat.rooms.2"))
    .find(r => r.id === roomId).job.view.conversation.some(t => t.messageId === id), { roomId, id: received.at(-1).messageId });
  const rooms = await p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.rooms.2")));
  const room = rooms.find(r => r.id === roomId);
  assert.deepEqual(room.job.view.conversation.filter(t => t.role === "user" && t.messageId).map(t => t.messageId),
    received.map(c => c.messageId), "每次发送应只保留一条用户消息");
  assert.ok(!rooms.find(r => r.id === "other").job, "不得串入其他会话");
  return room;
}

async function activeRound(p) {
  const image = await sampleImage(p);
  await send(p, "首条处理中");
  await waitForCall(p, 0);
  await send(p, "第二条含图片", true, image);
  await send(p, "取消这一条", true);
  await noCheckButton(p);
  const row = p.locator(".conversation-queue-item").filter({ hasText: "取消这一条" });
  await button(row, "取消排队").click();
  await row.waitFor({ state: "detached" });
  await choose(p, "other");
  await composer(p).waitFor({ state: "detached" });
  assert.equal(await p.locator(".conversation-queue").count(), 0);
  await choose(p, roomId);
  await send(p, "切回后发送", true);
  await composer(p).fill("保留未发送草稿");
  assert.deepEqual((await pending(p)).map(m => m.text), ["首条处理中", "第二条含图片", "切回后发送"]);
  assert.equal((await calls(p)).length, 1);
  await finish(p, 0);
  await waitForCall(p, 1);
  assert.equal((await calls(p)).length, 2);
  await finish(p, 1);
  await waitForCall(p, 2);
  await finish(p, 2);
  await verifySequence(p, ["首条处理中", "第二条含图片", "切回后发送"].map(text => ["flow_message", runId, text]), image, true);
  assert.equal(await composer(p).inputValue(), "保留未发送草稿");
}

async function settingsScope(p) {
  const image = await sampleImage(p);
  await p.setViewportSize({ width: 820, height: 540 });
  const { dialog, option } = await plannerSettings(p, true);
  const shots = process.env.AGENTSCHAT_TEST_SHOTS;
  if (shots) {
    await mkdir(shots, { recursive: true });
    await p.screenshot({ path: shots + "/planner-setting-820.png" });
  }
  await option.press("Space");
  assert.equal(await option.isChecked(), false);
  await button(dialog, "取消").click();
  await plannerSettings(p, true);
  await option.uncheck();
  await button(dialog, "外观与配色").click();
  await button(dialog, "继续编辑").click();
  assert.equal(await option.isChecked(), false);
  await button(dialog, "保存设置").click();
  await p.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
  await composer(p).waitFor();
  await plannerSettings(p, false);
  await button(dialog, "取消").click();

  await send(p, "关闭时发送", false, image);
  await waitForCall(p, 0);
  await send(p, "关闭时排队", true, image);
  await plannerSettings(p, false);
  await button(dialog, "恢复默认").click();
  assert.equal(await option.isChecked(), true);
  await button(dialog, "保存设置").click();
  await finish(p, 0);
  await waitForCall(p, 1);
  await send(p, "开启后发送", true, image);
  await finish(p, 1);
  await waitForCall(p, 2);
  await send(p, "投递前关闭", true, image);
  await plannerSettings(p, true);
  await option.uncheck();
  await button(dialog, "保存设置").click();
  await finish(p, 2);
  await waitForCall(p, 3);
  await finish(p, 3);
  await p.locator(".conversation-queue").waitFor({ state: "detached" });
  const id = createHash("sha256").update(image.buffer).digest("hex");
  const expected = [false, false, true, false].map(allowPlanner => [{ id, mime: image.mimeType, digest: id, allowPlanner }]);
  assert.deepEqual((await calls(p)).map(c => c.images), expected, "排队时和投递时都允许，才可改用规划主模型");
}

async function nextRound(p) {
  const image = await sampleImage(p, 1);
  await send(p, "启动下一轮");
  await waitForCall(p, 0);
  await send(p, "新轮补图", true, image);
  await send(p, "新轮补充", true);
  assert.equal((await calls(p)).length, 1);
  await finish(p, 0);
  await p.waitForFunction(nextId => JSON.parse(localStorage.getItem("agentschat.rooms.2"))
    .some(r => r.job?.view.id === nextId && r.job.view.status === "planning"), nextId);
  assert.equal((await calls(p)).length, 1, "后继计划尚未生成，不能抢先请求");
  await p.evaluate(() => window.queueIPC.ready());
  await waitForCall(p, 1);
  await finish(p, 1);
  await waitForCall(p, 2);
  await finish(p, 2);
  const room = await verifySequence(p, [["flow_plan", runId, "启动下一轮"],
    ["flow_message", nextId, "新轮补图"], ["flow_message", nextId, "新轮补充"]], image);
  assert.deepEqual(room.jobHistory.map(job => job.view.id), [runId]);
  assert.equal(room.job.view.sourceRunId, runId);
  assert.equal(room.job.view.id, nextId);
}

async function backgroundQueue(p) {
  await send(p,"离开会话前的第一条");
  await waitForCall(p,0);
  await send(p,"后台排队消息",true);
  await choose(p,"other");
  await composer(p).waitFor({state:"detached"});
  await finish(p,0);
  await waitForCall(p,1);
  assert.equal(await p.locator(".conversation-queue").count(),0);
  assert.equal(await p.getByLabel("项目目标").inputValue(),"另一会话的隔离草稿");
  await finish(p,1);
  await p.waitForFunction(k=>!localStorage.getItem(k),key);
  await choose(p,roomId);
  await composer(p).waitFor();
  assert.deepEqual((await calls(p)).map(c=>[c.roomId,c.runId,c.message]),[
    [roomId,runId,"离开会话前的第一条"],[roomId,runId,"后台排队消息"]]);
  assert.equal(await p.evaluate(()=>window.queueIPC.peak),1);
  await p.locator(".user-message").filter({hasText:"后台排队消息"}).waitFor();
}

async function quotaFailure(p) {
  await p.evaluate(k=>{
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if(key===k) throw new DOMException("test only","QuotaExceededError");
      return write.call(this,key,value);
    };
  },key);
  const input = composer(p);
  await input.fill("存储不足时应保留输入");
  await input.press("Enter");
  await p.locator(".continuation-info [role=alert]").filter({hasText:"未发送"}).waitFor();
  assert.equal(await input.inputValue(),"存储不足时应保留输入");
  assert.deepEqual(await calls(p),[]);
}

async function noReplay(p) {
  for (const [index, result] of ["failed", "stopped", "unknown"].entries()) {
    await send(p, "合成消息 " + result);
    await waitForCall(p, index);
    await finish(p, index, result);
    await p.waitForFunction(({ key, index, result }) =>
      JSON.parse(localStorage.getItem(key) || "[]")[index]?.status === result, { key, index, result });
    assert.equal((await calls(p)).length, index + 1);
    const item = p.locator(".conversation-queue-item").filter({hasText:"合成消息 " + result});
    assert.equal(await button(item,"重试").count(), result==="unknown" ? 0 : 1);
    assert.match(await item.innerText(), {failed:/失败/,stopped:/已停止/,unknown:/回执未知/}[result]);
  }
  const sent = await calls(p);
  await checkLostReply(p, sent.at(-1));
  assert.deepEqual((await pending(p)).map(m => [m.id, m.status]),
    sent.map((c, i) => [c.messageId, ["failed", "stopped", "unknown"][i]]));
}

async function retryConfirmedFailure(p) {
  await send(p, "合成重试样本");
  await waitForCall(p, 0);
  await finish(p, 0, "failed");
  const retry = button(p.locator(".conversation-queue-item"), "重试");
  await retry.waitFor();
  assert.equal((await calls(p)).length, 1);
  await composer(p).fill("重试时保留此草稿");
  await retry.press("Enter");
  await waitForCall(p, 1);
  const [failed, retried] = await calls(p);
  assert.notEqual(retried.messageId, failed.messageId);
  assert.equal(retried.retryOf, failed.messageId);
  assert.equal(retried.message, failed.message);
  assert.equal(retried.runId, failed.runId);
  await finish(p, 1);
  await p.locator(".conversation-queue").waitFor({state:"detached"});
  assert.equal(await composer(p).inputValue(), "重试时保留此草稿");
  assert.equal((await calls(p)).length, 2);
}

async function reloadInFlight(p) {
  await send(p, "请求发出后页面重启");
  await waitForCall(p, 0);
  assert.equal((await pending(p))[0].status, "processing");
  const [sent] = await calls(p);
  await checkLostReply(p, sent);
  assert.deepEqual((await pending(p)).map(m => [m.id, m.text, m.status]), [[sent.messageId, sent.message, "unknown"]]);
}

async function lostPlan(p) {
  await send(p, "后继计划回执丢失");
  await waitForCall(p, 0);
  await send(p, "先保留的补充", true);
  await finish(p, 0, "unknown");
  const restore = button(p.locator(".conversation-queue-item").filter({hasText:"先保留的补充"}), "放回输入框");
  await restore.waitFor();
  const [sent] = await calls(p);
  assert.deepEqual((await calls(p)).map(c => c.method), ["flow_plan"]);
  await checkLostReply(p, sent);
  await restore.click();
  assert.equal(await composer(p).inputValue(),"先保留的补充");
  assert.deepEqual(await calls(p), []);
}

async function failedRevision(p) {
  const image = await sampleImage(p, 2);
  await send(p, "首条修订");
  await waitForCall(p, 0);
  await send(p, "尚未投递的图文", true, image);
  await finish(p, 0, "saved");
  const row = p.locator(".conversation-queue-item").filter({ hasText: "尚未投递的图文" });
  await button(row, "放回输入框").click();
  await p.locator(".photo-tray .photo-thumb:enabled").waitFor();
  assert.equal(await composer(p).inputValue(), "尚未投递的图文");
  assert.deepEqual((await calls(p)).map(c => c.message), ["首条修订"]);
}

async function passiveTerminal(p) {
  const item = { id:"archived-message", time:Date.now(), text:"未确认的历史消息", status:"unknown",
    target:{ projectId, roomId, runId, nextPlan:true } };
  await p.evaluate(({key, item}) => localStorage.setItem(key, JSON.stringify([item])), {key, item});
  await checkLostReply(p, { messageId: item.id });
  await p.locator(".conversation-queue-item").filter({hasText:"合成回执暂不可用"}).waitFor();
  assert.equal(await p.locator(".board").getAttribute("data-phase"), "cancelled");
  assert.equal(await p.evaluate(() => window.queueIPC.statusReads), 0);
  assert.equal((await pending(p))[0].status, "unknown");
  assert.equal(await button(p.locator(".conversation-queue-item"), "重试").count(),0);
}

async function checkLostReply(p, lost) {
  await p.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
  await composer(p).waitFor();
  await p.waitForFunction(id => window.queueIPC.queries.some(q => q.messageId === id), lost.messageId);
  const query = await p.evaluate(id => window.queueIPC.queries.find(q => q.messageId === id), lost.messageId);
  assert.deepEqual([query.id, query.roomId, query.projectId], [runId, roomId, projectId]);
  assert.deepEqual(await calls(p), [], "重启仅查询旧回执，不能重放失败、停止或未知的消息");
}

export async function verifyQueue(browser, origin) {
  const failures = [];
  for (const [scenario, status] of [[activeRound, "working"], [backgroundQueue, "plan"], [quotaFailure,"working"],
    [settingsScope, "working"], [nextRound, "done"], [noReplay, "working"], [retryConfirmedFailure, "working"],
    [reloadInFlight, "working"], [passiveTerminal, "cancelled"], [lostPlan, "done"], [failedRevision, "plan"]]) {
    const p = await browser.newPage({ viewport: { width: 1360, height: 840 } });
    const errors = [];
    p.setDefaultTimeout(8000);
    p.on("pageerror", e => errors.push(e.message));
    await p.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    try {
      await setup(p, status, scenario === activeRound || scenario === settingsScope);
      await p.goto(origin, { waitUntil: "domcontentloaded", timeout: 30000 });
      await composer(p).waitFor();
      await scenario(p);
      await noCheckButton(p);
      assert.deepEqual(errors, []);
      console.log("PASS project queue", scenario.name);
    } catch (error) {
      console.error(scenario.name, { errors, calls: await calls(p), pending: await pending(p) });
      failures.push(error);
    } finally { await p.close(); }
  }
  if (failures.length) throw new AggregateError(failures, "追加消息队列回归失败");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] || "dist";
  const local = { host: "127.0.0.1", port: 0 };
  const server = target === "--dev"
    ? await (await createServer({ configFile: false, server: { ...local, hmr: false, watch: null } })).listen()
    : await preview({ configFile: false, build: { outDir: target }, preview: local });
  try {
    const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined });
    try { await verifyQueue(browser, "http://127.0.0.1:" + server.httpServer.address().port); }
    finally { await browser.close(); }
  } finally { await server.close(); }
}
