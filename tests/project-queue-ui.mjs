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
import { prepareDelivery } from "../src/agents/projects/deliveryMode.ts";
import { button, checkCompactTray, pasteOrDrop, plannerSettings, sampleImage } from "./project-pictures-ui.mjs";
import { configured, direct, seedProfile } from "./sample-pool.mjs";
import { verifyMarkdownReplies } from "./markdown-replies-ui.mjs";
import { verifyReceipts } from "./project-receipts-ui.mjs";
import { interruptionFixture, saveExcerpts, verifyInterruptedProject } from "./project-interruption-ui.mjs";

const roomId = "queue-room", runId = "original-run", projectId = "queue-project";
const nextId = "successor-run", key = "agentschat.pending-project-messages." + roomId;
const composer = p => p.getByLabel("继续与主控对话", { exact: true });
const calls = p => p.evaluate(() => window.queueIPC.calls);
const pending = p => p.evaluate(k => JSON.parse(localStorage.getItem(k) || "[]"), key);
const waitForCall = (p, i) => p.waitForFunction(i => !!window.queueIPC.gates[i], i);
const finish = (p, i, result = "applied") => p.evaluate(([i, result]) => window.queueIPC.gates[i](result), [i, result]);
const choose = (p, id) => p.locator('[data-room="' + id + '"] .project-room').click();
const noCheckButton = async p => assert.equal(await p.locator(".conversation-queue button").filter({ hasText: "核对状态" }).count(), 0);
async function captureReview(p, name, target) {
  const shots = process.env.AGENTSCHAT_TEST_SHOTS;
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  const viewport = p.viewportSize();
  try {
    // The live page scrolls inside the board. Include the whole review in the evidence.
    await p.setViewportSize({ ...viewport, height: 1680 });
    await target.screenshot({ path: shots + "/" + name + ".png", animations: "disabled" });
  } finally { await p.setViewportSize(viewport); }
}

async function setup(p, status, scenario) {
  const orchestrated = scenario === activeRound || scenario === settingsScope;
  const review = [planDisplay, planLayout, leadAcceptance, testCoverage, failedTestCoverage, recoveredChecks, conflictDisplay, verifyInterruptedProject].includes(scenario);
  const workflow = presets.find(f => f.id === (review ? "develop" : "general"));
  const routes = orchestrated ? [fromClient("antigravity", "@orchestrator", "queue-lead"), direct[1]] : direct;
  const project = { id: projectId, name: "队列样本", path: "C:/synthetic/queue", config: initialConfig(routes, workflow.id) };
  if (review) {
    project.config.permission = "write";
    project.config.members.forEach(m => { m.access = "write"; });
  }
  const spec = review
    ? prepareDelivery(getSpec(project, workflow, "修改界面样式", {}, roomId), "analyzeThenImplement").spec
    : getSpec(project, workflow, "合成原任务", {}, roomId);
  const started = Date.now() - 6000;
  const view = {
    id: runId, projectId, roomId, status, started, ended: ["done","cancelled"].includes(status) ? started + 500 : 0,
    version: 1, round: 1, stage: 0, peak: 1, calls: 1, fileCount: 0, message: "合成样本", summary: "",
    cells: [], events: [], changes: [], tests: [], appendMessages: [],
    conversation: [{ time: started, role: "user", text: spec.goal }],
  };
  if (review) {
    view.entryPaths = ["index.html", "style.css", "src/main.tsx"];
    view.cells = spec.stages.map(({ kind, title }, i) => ({
      stage: i + 1, model: kind === "review" ? 2 : 1, title, goal: title, why: "合成分工", accept: "核对文字",
      reads: ["index.html"], writes: kind === "build" ? ["index.html"] : [], after: [], enabled: true,
      state: status === "plan" ? "queued" : "done", output: "", note: "", attempt: 1,
    }));
    view.plannedTargets = { "index.html": "modify" };
    if (scenario === leadAcceptance) {
      spec.permission = "full";
      spec.test = "static";
      spec.members.forEach(m => { m.access = "full"; });
      spec.stages.forEach(s => { s.access = "full"; });
      Object.assign(view.cells[1], { goal: "保持旧数据兼容", highRisk: true, criteria: [] });
    }
    if (scenario === planLayout) {
      spec.permission = spec.members[0].access = spec.stages[0].access = "full";
      Object.assign(view.cells[0], {
        title: "核对组件和标题层级",
        reads: Array.from({ length: 14 }, (_, i) => "C:/synthetic/reference/合成资料-" + i + ".md"),
        highRisk: true, commands: [{ program: "synthetic", args: [], cwd: "" }],
      });
      view.cells[3].taskId = "reviewed";
      view.reusableTaskIds = ["reviewed"];
      view.cells[0].taskId = "changed";
      view.cells[1].taskId = "downstream";
      view.rerunReasons = {
        changed: "读取内容已变化 · " + "合成材料/".repeat(30) + "清单.md",
        downstream: "原答复引用的任务 #1 需要重跑",
      };
    }
    if (scenario === testCoverage || scenario === failedTestCoverage) {
      view.snapshotId = "current-files";
      view.specVersion = "current-plan";
      const source = "tests/badge.test.mjs";
      const test = { source, input: "{}", expected: "未登记", required: true, caseName: "missing-label" };
      view.cells[1].criteria = [test, { ...test, caseName: "trim-label" }];
      view.cells[0].enabled = false;
      view.cells[0].criteria = [{ ...test, caseName:"disabled-case" }];
      view.tests = [{ stage: 3, current: true, ok: true, verifiedCases: ["trim-label"],
        command: "node --test", text: "✔ trim-label", elapsed: 15, attempt: 1, environment: "node", fileCount: 2,
        evidence: { runId, snapshotId: view.snapshotId, specVersion: view.specVersion, evidenceId: "test-proof" } }];
      view.failures = [];
      if (scenario === failedTestCoverage) {
        Object.assign(view.cells[1], { taskId: "test-author", writes: ["badge.mjs",source] });
        Object.assign(view.tests[0], { ok:false, verifiedCases:[], failedCases:["missing-label"],
          text:"✖ missing-label (2ms)\nℹ pass 0\nℹ fail 1" });
        view.failures = [{ kind:"counterexample", owner:"主控", stage:3, paths:[source], tasks:["test-author"],
          snapshotId:view.snapshotId, evidenceId:"test-proof", detail:"合成测试报错", next:"请原作者核对测试和实现" }];
        view.resolutionActions = ["retest","repair"];
      }
    }
    if (scenario === recoveredChecks) {
      view.offlineFrom = "needsAction";
      view.ended = started + 500;
      const paths = Array.from({ length: 10 }, (_, i) => "src/合成布局/section-" + i + ".css");
      const reviewIndex = spec.stages.findIndex(s => s.kind === "review");
      view.cells[reviewIndex].reads = paths;
      view.preconditions = paths.map(path => ({
        task: reviewIndex + 1, operation: "读取", path, checked: started,
        status: "passed", evidence: "目标存在，读取基线已核对",
      }));
    }
    if (status === "preview") {
      view.snapshotId = "fixture-snapshot";
      view.changes = [{ path: "index.html", nature: "modify", author: 1, bytes: 32 }];
      view.preconditions = view.cells.flatMap((cell, i) => [
        { task: i + 1, operation: "读取", path: "index.html", checked: started, status: "passed", evidence: "读取基线已核对" },
        ...cell.writes.map(path => ({ task: i + 1, operation: "写入", path, checked: started, status: "failed", evidence: "磁盘文件已变更" })),
      ]);
    }
  }
  const room = { id: roomId, mode: "team", lead: "primary", slots: {}, rows: [], workflow };
  if (scenario === verifyInterruptedProject) interruptionFixture(view);
  const completed = { ...room, id: "completed", projectId, job: {
    spec: { ...spec, roomId: "completed", goal: "同项目已完成任务" },
    view: { ...view, id: "completed-run", roomId: "completed", status: "done", ended: started + 100 },
  } };
  const solo = { id: "solo", mode: "primary", lead: "primary", slots: { primary: direct[0] },
    rows: [{ kind: "user", text: "单聊历史" }] };
  await seedProfile(p, { ...configured, "agentschat.routes": routes, "agentschat.projects.1": [project], "agentschat.active-room.1": roomId,
    "agentschat.rooms.2": [{ ...room, projectId, job: { spec, view } },
      { ...room, id: "other", draftProjectId: projectId, seed: "另一会话的隔离草稿" },
      completed, solo, ...configured["agentschat.rooms.2"]] });
  await p.addInitScript(({ ids, models, roomId, nextId, initial }) => {
    window.isTauri = true;
    // Persisted snapshots survive reload, pending promises and IPC counters do not.
    let view = JSON.parse(localStorage.getItem("agentschat.rooms.2") || "[]").find(r => r.id === roomId)?.job.view ?? initial;
    const q = window.queueIPC = { calls: [], gates: [], queries: [], statusReads: 0, active: 0, peak: 0 };
    q.complete = () => { view.status = "done"; view.ended = Date.now(); view.version++; };
    q.probes = [];
    q.outputReads = [];
    q.outputDeletes = [];
    q.noteDeletes = [];
    q.cancels = [];
    q.acks = [];
    const ready = sessionStorage.getItem("ready-on-load");
    if (ready) {
      const { key, result } = JSON.parse(ready);
      sessionStorage.setItem(key, JSON.stringify(result));
      sessionStorage.removeItem("ready-on-load");
    }
    window.__TAURI_INTERNALS__ = { async invoke(method, args) {
      if (method === "available_agents") return Object.fromEntries(ids.map(k => [k, true]));
      if (method === "inspect_agent") return { status: "authorized", version: "1.0" };
      if (method === "inspect_magpie") return { status: "online", base: "http://127.0.0.1:3425/v1", bindings: {}, models };
      if (method === "credential_status") return {};
      if (method === "flow_live") return q.frames || [];
      if (method === "flow_check_clear_notes") {
        return new Promise(resolve => {
          q.removals ??= [];
          q.removals.push({ args, resolve });
        });
      }
      if (method === "flow_clear_notes") {
        const saved = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
        q.noteDeletes.push({ ...args, remaining: saved.filter(t =>
          args.roomId ? t.id === args.roomId : (t.projectId ?? t.draftProjectId) === args.projectId).length });
        return;
      }
      if (method === "read_interrupted_output") {
        q.outputReads.push(args);
        const { projectId, roomId, id } = args.scope;
        const entries = JSON.parse(sessionStorage.getItem("excerpts:" + JSON.stringify([projectId, roomId, id])) || "[]");
        if (args.slot == null) return entries.map(({ text, summary, ...info }) => info);
        return entries.filter(item => item.slot === args.slot);
      }
      if (method === "clear_interrupted_output") {
        q.outputDeletes.push(args.rooms);
        return;
      }
      if (method === "route_live") {
        if (sessionStorage.getItem("live-chat") !== args.id || args.known) return null;
        return { revision: 1, slot: 0, mode: "opening", started: Date.now(), steps: [], activity: Date.now(), text: "进度预览不作答复", clipped: true };
      }
      if (method === "route_chat_result") {
        q.probes.push(args);
        if (sessionStorage.getItem("probe-error")) throw Error("合成状态查询失败");
        const key = "receipt:" + args.roomId + ":" + args.id;
        const receipt = sessionStorage.getItem(key);
        if (receipt) return JSON.parse(receipt);
        return { status: sessionStorage.getItem("live-chat") === args.id ? "running" : "missing" };
      }
      if (method === "route_chat_ack") {
        const room = JSON.parse(localStorage.getItem("agentschat.rooms.2")).find(t => t.id === args.roomId);
        const persisted = room?.rows.filter(row => row.kind === "reply" && row.id === args.id).length;
        q.acks.push({ ...args, persisted });
        sessionStorage.removeItem("receipt:" + args.roomId + ":" + args.id);
        return;
      }
      if (method === "route_cancel") {
        q.cancels.push(args.id);
        sessionStorage.setItem("receipt:" + args.roomId + ":" + args.id, JSON.stringify({ status: "stopped" }));
        sessionStorage.removeItem("live-chat");
        return true;
      }
      if (method === "flow_diff") return { path: args.path, before: "原始文字", after: "候选文字", binary: false };
      if (method === "flow_action") { q.calls.push({ method, action: args.action }); throw Error("不应执行任务操作"); }
      if (method === "flow_acceptance") {
        q.calls.push({ method, ...structuredClone(args) });
        if (args.version !== view.version || args.id !== view.id) throw Error("计划已更新");
        const cells = view.cells.map((cell, i) => ({ ...cell, ...args.tasks[i] }));
        if (args.supplement) {
          const source = "tests/acceptance-2.test.mjs";
          cells[1].writes = [...cells[1].writes, source];
          cells[1].criteria = [{ source, input: "{}", expected: "空态", caseName: "missing", required: true }];
        }
        const version = view.version + 1;
        view = { ...view, version, acceptanceRevision: version, cells,
          caseTest: args.test === "static" ? undefined : args.test };
        return structuredClone(view);
      }
      if (method === "flow_status") {
        if (args.id !== view.id) throw Error("原轮已结束");
        q.statusReads++;
        if (q.offline) throw Error("本轮执行已离线。");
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
      if (method === "route_chat") {
        const sent = JSON.parse(sessionStorage.getItem("chat-sends") || "[]");
        sent.push([args.roomId, args.requestId]);
        sessionStorage.setItem("chat-sends", JSON.stringify(sent));
      }
      const plan = method === "flow_plan", request = plan ? args.origin : args;
      const { message, messageId, sentAt, retryOf } = request || {};
      const runId = plan ? request?.runId : args.id;
      const { projectId, roomId } = plan ? args.spec : args;
      const images = [];
      const index = q.calls.push({ method, requestId: args.requestId, runId, projectId, roomId, message, messageId, sentAt, retryOf, images, messages: args.messages }) - 1;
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
        if (method === "route_chat") return "合成单聊回复";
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

const chat = p => p.getByLabel("输入消息", { exact: true });
const reload = p => p.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
async function projectDrafts(p) {
  const input = composer(p);
  const text = "  项目追加第一行\n第二行  ";
  await input.fill(text);
  await button(p, "新任务 队列样本").click();
  const goal = p.getByLabel("项目目标");
  assert.equal(await goal.inputValue(), "");
  await goal.fill("新任务独立目标");
  await choose(p, roomId);
  assert.equal(await input.inputValue(), text);
  await button(p, "新建项目任务").click();
  assert.equal(await goal.inputValue(), "");
  await choose(p, roomId);
  assert.equal(await input.inputValue(), text);
  await button(p, "带入原目标").click();
  assert.equal(await goal.inputValue(), "合成原任务");
  await choose(p, roomId);
  assert.equal(await input.inputValue(), text);
  await button(p, "草稿 · 新任务独立目标").click();
  assert.equal(await goal.inputValue(), "新任务独立目标");
  await choose(p, "completed");
  assert.equal(await input.inputValue(), "");
  await input.fill("同项目另一条");
  await choose(p, roomId);
  assert.equal(await input.inputValue(), text);
  assert.deepEqual(await calls(p), []);
  await reload(p);
  assert.equal(await input.inputValue(), text);
  await input.fill("");
  await choose(p, "completed");
  assert.equal(await input.inputValue(), "同项目另一条");
  await reload(p);
  await choose(p, roomId);
  assert.equal(await input.inputValue(), "");
  assert.deepEqual(await pending(p), []);
  assert.deepEqual(await calls(p), []);
}

async function runningDraft(p) {
  const input = composer(p);
  await input.fill("执行中未发送");
  await choose(p, "completed");
  assert.equal(await input.inputValue(), "");
  await choose(p, roomId);
  assert.equal(await input.inputValue(), "执行中未发送");
  await choose(p, "completed");
  await p.evaluate(() => window.queueIPC.complete());
  await p.waitForFunction(id => JSON.parse(localStorage.getItem("agentschat.rooms.2"))
    .find(r => r.id === id).job.view.status === "done", roomId);
  await choose(p, roomId);
  assert.equal(await input.inputValue(), "执行中未发送");
  assert.deepEqual(await calls(p), []);
  await reload(p);
  assert.equal(await input.inputValue(), "执行中未发送");
  assert.deepEqual(await calls(p), []);
  assert.deepEqual(await pending(p), []);
}

async function chatDrafts(p) {
  const input = chat(p);
  const example = button(p, "试试示例任务");
  const setupLabel = p.locator('[data-room="setup"] .project-room > span:last-child');
  const soloLabel = p.locator('[data-room="solo"] .project-room > span:last-child');
  await choose(p, "solo");
  await input.fill("第一行");
  await input.press("Shift+Enter");
  await input.pressSequentially("abc");
  await p.waitForFunction(() => document.querySelector('[data-room="solo"] .project-room > span:last-child')?.textContent === "单聊历史 · 草稿");
  assert.equal(await soloLabel.innerText(), "单聊历史 · 草稿");
  await choose(p, "setup");
  assert.equal(await input.inputValue(), "");
  assert.equal(await setupLabel.innerText(), "新会话");
  await example.click();
  assert.match(await input.inputValue(), /待办清单/);
  await input.fill("");
  await pasteOrDrop(input, await sampleImage(p));
  await checkCompactTray(p);
  assert.ok(await example.isDisabled());
  assert.equal(await setupLabel.innerText(), "草稿 · 1 张图片");
  await input.fill("图片说明\n第二行");
  assert.equal(await setupLabel.innerText(), "草稿 · 1 张图片 · 图片说明");
  await button(p, "移除图片 1").click();
  assert.equal(await input.inputValue(), "图片说明\n第二行");
  assert.equal(await setupLabel.innerText(), "草稿 · 图片说明");
  assert.ok(await example.isDisabled());
  assert.match(await example.getAttribute("title"), /已有草稿/);
  await input.fill("");
  assert.ok(await example.isEnabled());
  await input.fill("双模型首条草稿");
  await choose(p, "completed");
  await composer(p).fill("独立项目草稿");
  await choose(p, "solo");
  assert.equal(await input.inputValue(), "第一行\nabc");
  assert.deepEqual(await calls(p), []);
  await reload(p);
  assert.equal(await input.inputValue(), "第一行\nabc");
  await choose(p, "setup");
  assert.equal(await input.inputValue(), "双模型首条草稿");
  assert.equal(await setupLabel.innerText(), "草稿 · 双模型首条草稿");
  assert.ok(await example.isDisabled());
  await choose(p, "solo");
  await button(p, "发送").click();
  await waitForCall(p, 0);
  assert.equal(await input.inputValue(), "");
  assert.equal(await soloLabel.innerText(), "单聊历史");
  await input.fill("回复生成中输入");
  await choose(p, "completed");
  assert.equal(await composer(p).inputValue(), "独立项目草稿");
  await choose(p, "solo");
  assert.equal(await input.inputValue(), "回复生成中输入");
  await choose(p, "completed");
  await finish(p, 0);
  await p.waitForFunction(() => JSON.parse(localStorage.getItem("agentschat.rooms.2"))
    .find(r => r.id === "solo").rows.at(-1).kind === "reply");
  await choose(p, "solo");
  assert.equal(await input.inputValue(), "回复生成中输入");
  assert.deepEqual((await calls(p)).map(c => c.messages.at(-1).content), ["第一行\nabc"]);
  await reload(p);
  assert.equal(await input.inputValue(), "回复生成中输入");
  assert.deepEqual(await calls(p), []);
  await button(p, "删除会话").click();
  await button(p.getByRole("dialog"), "取消").click();
  assert.equal(await input.inputValue(), "回复生成中输入");
  await button(p, "删除会话").click();
  await button(p, "确定删除").click();
  await p.waitForFunction(() => !localStorage.getItem("agentschat.rooms.2").includes("回复生成中输入"));
  await reload(p);
  await choose(p, "setup");
  assert.equal(await input.inputValue(), "双模型首条草稿");
  assert.equal(await p.locator('[data-room="solo"]').count(), 0);
  assert.deepEqual(await calls(p), []);
}

async function interruptChat(p, live = false) {
  await choose(p, "solo");
  await chat(p).fill("中断前的原消息");
  await button(p, "发送").click();
  await waitForCall(p, 0);
  const request = (await calls(p))[0];
  const draft = "未发送的合成草稿\n保留第二行";
  await chat(p).fill(draft);
  await choose(p, "completed");
  await composer(p).fill("其他房间");
  await choose(p, "solo");
  await button(p, "停止生成").waitFor();
  assert.equal((await calls(p)).length, 1);
  const read = () => p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.rooms.2")).find(t => t.id === "solo"));
  const before = await read();
  assert.ok(request.requestId);
  assert.equal(before.rows.at(-1).requestId, request.requestId);
  assert.equal(before.rows.at(-1).phaseStatus, "running");
  if (live) await p.evaluate(id => sessionStorage.setItem("live-chat", id), request.requestId);
  else await saveExcerpts(p, ["", "solo", request.requestId], [
    { slot: 0, text: "第一行\n合成中断片段 <img src=x> 🌿", summary: "公开进度", clipped: true },
  ]);
  await reload(p);
  await p.waitForFunction(() => window.queueIPC.probes.length);
  const icon = p.locator('[data-room="solo"]');
  const interrupted = p.locator(".runtime-row.phase-interrupted");
  if (live) {
    await button(p, "停止生成").waitFor();
    await icon.locator(".agent-activity-spinner").waitFor();
    assert.equal(await interrupted.count(), 0);
    assert.deepEqual(await p.evaluate(() => window.queueIPC.outputReads), []);
    assert.equal(await chat(p).inputValue(), draft);
    await chat(p).fill("核对期间的新输入");
    await choose(p, "completed");
    await p.evaluate(() => sessionStorage.removeItem("live-chat"));
  }
  await icon.getByRole("status", { name: "已中断" }).waitFor();
  assert.equal(await icon.locator(".project-room").getAttribute("aria-label"), "单聊历史 · 草稿");
  if (live) await choose(p, "solo");
  await interrupted.waitFor();
  assert.equal(await icon.locator(".agent-activity-spinner,.agent-completion-dot").count(), 0);
  assert.match(await interrupted.innerText(), /已中断.*未自动重发/);
  assert.equal(await p.locator(".runtime-row.phase-running").count(), 0);
  assert.equal(await button(p, "停止生成").count(), 0);
  const expected = live ? "核对期间的新输入" : draft;
  assert.equal(await chat(p).inputValue(), expected);
  assert.deepEqual((await read()).rows.slice(0,-1), before.rows.slice(0,-1));
  assert.deepEqual(await calls(p), []);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.cancels), []);
  if (live) {
    assert.equal(await p.locator(".interrupted-outputs").count(), 0);
  } else {
    const excerpt = interrupted.locator(".interrupted-excerpt");
    await excerpt.waitFor();
    const feed = p.locator(".feed").filter({ has: p.locator(".interrupted-outputs") });
    assert.equal(await feed.evaluate(el => getComputedStyle(el).scrollbarGutter), "stable");
    assert.match(await excerpt.innerText(), /退出前的实时输出.*未完成.*仅保留节选/);
    assert.equal(await excerpt.locator(".interrupted-text").count(), 0);
    assert.deepEqual(await p.evaluate(() => window.queueIPC.outputReads.map(r => r.slot)), [undefined]);
    await excerpt.locator("summary").press("Enter");
    assert.equal(await feed.evaluate(el => getComputedStyle(el).scrollbarGutter), "stable");
    assert.equal(await excerpt.locator(".interrupted-text").textContent(), "第一行\n合成中断片段 <img src=x> 🌿");
    assert.match(await excerpt.innerText(), /公开进度/);
    assert.equal(await excerpt.locator("img").count(), 0);
    assert.equal(await chat(p).inputValue(), draft);
    assert.doesNotMatch(JSON.stringify(await read()), /合成中断片段|公开进度/);
    await choose(p, "completed");
    assert.equal(await p.locator(".interrupted-outputs").count(), 0);
    await choose(p, "solo");
    await excerpt.waitFor();
    assert.equal(await excerpt.locator(".interrupted-text").count(), 0);
  }
  assert.ok(await p.evaluate(id => window.queueIPC.probes.every(q => q.id === id && q.roomId === "solo"), request.requestId));
  await reload(p);
  await interrupted.waitFor();
  assert.equal(await chat(p).inputValue(), expected);
  if (!live) await interrupted.locator(".interrupted-excerpt").waitFor();
  assert.deepEqual(await calls(p), []);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.probes), []);
  await button(p, "发送").click();
  await waitForCall(p, 0);
  assert.deepEqual((await calls(p))[0].messages.map(m => m.content), ["单聊历史", expected]);
  await finish(p, 0);
  await p.locator(".runtime-row.phase-completed").waitFor();
  const completedStatus = await p.locator('.runtime-row.phase-completed > [role="status"]').innerText();
  assert.equal(completedStatus.match(/已完成/g)?.length, 1);
  assert.ok(completedStatus.includes(await p.locator("main > header > strong").innerText()));
  assert.equal(await icon.locator(".project-room").getAttribute("aria-label"), "单聊历史");
  assert.equal(await icon.locator(".interrupted-label").count(), 0);
  assert.equal(await interrupted.count(), 1);
  await p.waitForFunction(() => window.queueIPC.acks.length);
  const explicit = (await calls(p))[0];
  assert.equal(explicit.roomId, "solo");
  assert.deepEqual(await p.evaluate(() => window.queueIPC.acks), [{ roomId: "solo", id: explicit.requestId, persisted: 1 }]);
  if (!live) {
    await button(p, "删除会话").click();
    await button(p, "确定删除").click();
    await p.waitForFunction(() => window.queueIPC.outputDeletes.length);
    assert.deepEqual(await p.evaluate(() => window.queueIPC.outputDeletes), [[["", "solo"]]]);
  }
}

async function coldChatRestart(p) { await interruptChat(p); }
async function liveChatRefresh(p) { await interruptChat(p, true); }

const readSolo = (p, id) => p.evaluate(id =>
  JSON.parse(localStorage.getItem("agentschat.rooms.2")).find(r => r.id === id), id);
const sentChats = p => p.evaluate(() => JSON.parse(sessionStorage.getItem("chat-sends") || "[]"));
const setResult = (p, request, result) => p.evaluate(({ request, result }) => {
  sessionStorage.setItem("receipt:" + request.roomId + ":" + request.id, JSON.stringify(result));
}, { request, result });

async function startSolo(p, id, draft) {
  await choose(p, id);
  await chat(p).fill("合成提问 " + id);
  const index = (await calls(p)).length;
  await button(p, "发送").click();
  await waitForCall(p, index);
  await chat(p).fill(draft);
  const call = (await calls(p))[index];
  assert.equal(call.roomId, id);
  assert.equal(call.requestId, (await readSolo(p, id)).rows.at(-1).requestId);
  return { roomId: id, id: call.requestId };
}

async function delayedDeletion(p) {
  const waitForRemoval = () => p.waitForFunction(() => window.queueIPC.removals?.length);
  const release = () => p.evaluate(() => {
    const removal = window.queueIPC.removals.shift();
    removal.resolve();
    return removal.args;
  });
  const confirmRoom = async () => {
    await button(p, "删除会话").click();
    await button(p, "确定删除").click();
    await waitForRemoval();
  };
  const active = () => p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.active-room.1")));
  const folderMenu = async name => {
    await button(p, "展开或收起 队列样本").click({ button: "right" });
    await p.getByRole("menuitem", { name, exact: true }).click();
  };
  // The original UI would restore its pre-await list, wiping an acknowledged
  // reply, the new draft and the new selection all at once.
  await choose(p, "completed");
  await confirmRoom();
  const draft = "清理另一会话时输入\n  不发送 🌿";
  const request = await startSolo(p, "solo", draft);
  await finish(p, 0);
  await p.waitForFunction(() => window.queueIPC.acks.length === 1);
  const chatAfter = await readSolo(p, "solo");
  assert.equal(chatAfter.rows.at(-1).kind, "reply");
  assert.equal(chatAfter.chatDraft, draft);
  assert.deepEqual(await release(), { projectId, roomId: "completed" });
  await p.waitForFunction(() => window.queueIPC.outputDeletes.length === 1);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.outputDeletes), [[[projectId, "completed"]]]);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.noteDeletes), [{ projectId, roomId: "completed", remaining: 0 }]);
  assert.equal(await readSolo(p, "completed"), undefined);
  for (const restart of [false, true]) {
    if (restart) await reload(p);
    assert.equal(await chat(p).inputValue(), draft);
    assert.equal(await active(), "solo");
    assert.deepEqual(await readSolo(p, "solo"), chatAfter);
    assert.deepEqual(await sentChats(p), [["solo", request.id]]);
  }
  // Editing the very target while its cleanup is pending cancels deletion.
  await choose(p, roomId);
  await confirmRoom();
  await composer(p).fill("刚更新的项目草稿");
  await release();
  const notice = p.locator(".room-removal-notice");
  await notice.waitFor();
  assert.match(await notice.innerText(), /已保留会话和草稿/);
  assert.equal((await readSolo(p, roomId)).followupDraft, "刚更新的项目草稿");
  assert.deepEqual(await p.evaluate(() => window.queueIPC.noteDeletes), []);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.outputDeletes), []);
  await button(p, "关闭会话操作提示").click();
  // Removing a whole project must not swallow a room created since confirmation.
  await folderMenu("移除项目");
  await button(p, "确定移除").click();
  await waitForRemoval();
  await button(p, "新任务 队列样本").click();
  const newRoom = await active();
  assert.notEqual(newRoom, roomId);
  await release();
  await notice.waitFor();
  assert.ok(await readSolo(p, newRoom));
  assert.equal(await active(), newRoom);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.noteDeletes), []);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.outputDeletes), []);
  // A confirmed bulk clear removes only the listed rooms, preserving the
  // unrelated chat's latest edit while the native call is in flight.
  await folderMenu("清除所有会话");
  await button(p, "确定清除").click();
  await waitForRemoval();
  await choose(p, "solo");
  await chat(p).fill("项目清除期间的追加草稿");
  await release();
  await p.waitForFunction(() => window.queueIPC.outputDeletes.length === 1);
  assert.equal(await readSolo(p, roomId), undefined);
  assert.equal(await readSolo(p, "other"), undefined);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.noteDeletes), [{ projectId, remaining: 0 }]);
  await reload(p);
  assert.equal(await chat(p).inputValue(), "项目清除期间的追加草稿");
  assert.deepEqual((await readSolo(p, "solo")).rows, chatAfter.rows);
  assert.deepEqual(await sentChats(p), [["solo", request.id]]);
  assert.deepEqual(await calls(p), []);
}

async function simultaneousDeletion(p) {
  await p.evaluate(() => {
    const key = "agentschat.rooms.2";
    localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key))
      .filter(r => r.id === "completed" || r.id === "queue-room")));
  });
  await reload(p);
  for (const id of [roomId, "completed"]) {
    await choose(p, id);
    await button(p, "删除会话").click();
    await button(p, "确定删除").click();
  }
  await p.waitForFunction(() => window.queueIPC.removals?.length === 2);
  await p.evaluate(() => window.queueIPC.removals.forEach(r => r.resolve()));
  await chat(p).waitFor();
  await chat(p).fill("剩下的是全新会话");
  const removed = await p.evaluate(() => window.queueIPC.outputDeletes.flat());
  assert.deepEqual(removed.map(t => t[1]).sort(), ["completed", roomId].sort());
  await reload(p);
  assert.equal(await chat(p).inputValue(), "剩下的是全新会话");
  assert.equal(await readSolo(p, roomId), undefined);
  assert.equal(await readSolo(p, "completed"), undefined);
  assert.deepEqual(await sentChats(p), []);
}

async function recoverConcurrentReplies(p) {
  await p.evaluate(() => {
    const key = "agentschat.rooms.2";
    const rooms = JSON.parse(localStorage.getItem(key));
    const solo = rooms.find(t => t.id === "solo");
    rooms.push({ ...solo, id: "second", title: "另一单聊" });
    localStorage.setItem(key, JSON.stringify(rooms));
  });
  await reload(p);
  const a = await startSolo(p, "solo", "A 的未发送输入");
  const b = await startSolo(p, "second", "B 的未发送输入");
  const sends = [[a.roomId, a.id], [b.roomId, b.id]];
  await setResult(p, a, { status: "running" });
  await setResult(p, b, { status: "running" });
  await p.evaluate(id => sessionStorage.setItem("live-chat", id), b.id);
  for (let i = 0; i < 2; i++) {
    await reload(p);
    await button(p, "停止生成").waitFor();
    await p.waitForFunction(() => window.queueIPC.probes.length >= 2);
    assert.equal(await chat(p).inputValue(), "B 的未发送输入");
    assert.equal(await p.locator(".agent-reply").count(), 0);
    assert.deepEqual(await sentChats(p), sends);
  }
  const reply = text => ({ status: "completed", text, time: Date.now(), elapsed: 3650 });
  const long = reply("开头\n" + "不可省略🙂".repeat(4000) + "\n结尾\n");
  await chat(p).fill("B 刷新后\n继续编辑");
  await choose(p, "completed");
  await composer(p).fill("项目自己的未发送输入");
  await setResult(p, b, long);
  await p.waitForFunction(() => window.queueIPC.acks.length === 1);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.acks), [{ ...b, persisted: 1 }]);
  assert.equal((await readSolo(p, "solo")).rows.at(-1).phaseStatus, "running");
  assert.equal(await composer(p).inputValue(), "项目自己的未发送输入");
  await choose(p, "second");
  assert.equal(await chat(p).inputValue(), "B 刷新后\n继续编辑");
  assert.equal(await p.locator(".agent-reply").count(), 1);
  assert.equal((await readSolo(p, "second")).rows.at(-1).text, long.text);

  // The other result is ready before the next page even starts watching.
  const first = reply("第一间的完整答复");
  await p.evaluate(({ a, result }) => {
    sessionStorage.setItem("ready-on-load", JSON.stringify({ key: "receipt:" + a.roomId + ":" + a.id, result }));
  }, { a, result: first });
  await reload(p);
  await p.waitForFunction(() => window.queueIPC.acks.length === 1);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.acks), [{ ...a, persisted: 1 }]);
  await reload(p);
  for (const [request, text, draft] of [[a, first.text, "A 的未发送输入"], [b, long.text, "B 刷新后\n继续编辑"]]) {
    await choose(p, request.roomId);
    const t = await readSolo(p, request.roomId);
    assert.deepEqual(t.rows.filter(r => r.kind === "reply").map(r => r.text), [text]);
    assert.deepEqual(t.rows.filter(r => r.kind === "user").map(r => r.text), ["单聊历史", "合成提问 " + request.roomId]);
    assert.equal(t.rows.at(-2).phaseStatus, "completed");
    assert.equal(t.rows.at(-1).runKey, t.rows.at(-2).runKey);
    assert.equal(await chat(p).inputValue(), draft);
  }
  assert.deepEqual(await sentChats(p), sends);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.probes), []);
}

async function recoverAfterStorageFailure(p) {
  const request = await startSolo(p, "solo", "不能丢失的草稿");
  await setResult(p, request, { status: "running" });
  await reload(p);
  await button(p, "停止生成").waitFor();
  await p.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "agentschat.rooms.2" && value.includes("合成待确认回复"))
        throw new DOMException("合成配额不足", "QuotaExceededError");
      return write.call(this, key, value);
    };
  });
  const text = "合成待确认回复";
  await setResult(p, request, { status: "completed", text, time: Date.now(), elapsed: 300 });
  await p.getByRole("alert").filter({ hasText: "本地存储已满" }).waitFor();
  assert.equal(await p.locator(".agent-reply").count(), 1);
  assert.equal((await readSolo(p, "solo")).rows.at(-1).phaseStatus, "running");
  assert.deepEqual(await p.evaluate(() => window.queueIPC.acks), []);
  await reload(p);
  await p.waitForFunction(() => window.queueIPC.acks.length === 1);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.acks), [{ ...request, persisted: 1 }]);
  assert.equal(await chat(p).inputValue(), "不能丢失的草稿");
  assert.equal((await readSolo(p, "solo")).rows.at(-1).text, text);
  assert.deepEqual(await sentChats(p), [[request.roomId, request.id]]);
}

async function chatProbeFailure(p) {
  await choose(p, "solo");
  await chat(p).fill("等待原生请求");
  await button(p, "发送").click();
  await waitForCall(p, 0);
  const id = (await calls(p))[0].requestId;
  await chat(p).fill("核对状态时也要保留");
  await p.evaluate(id => {
    sessionStorage.setItem("live-chat", id);
    sessionStorage.setItem("probe-error", "1");
  }, id);
  await reload(p);
  await p.getByRole("alert").filter({ hasText: "暂时无法核对原请求" }).waitFor();
  assert.equal(await button(p, "发送").isDisabled(), true);
  assert.equal(await p.locator(".runtime-row.phase-interrupted").count(), 0);
  assert.deepEqual(await calls(p), []);
  await p.evaluate(() => sessionStorage.removeItem("probe-error"));
  await button(p, "停止生成").waitFor({ timeout: 12000 });
  assert.equal(await p.getByRole("alert").count(), 0);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.cancels), []);
  await button(p, "停止生成").click();
  await p.locator(".runtime-row.phase-stopped").waitFor();
  const stoppedStatus = await p.locator('.runtime-row.phase-stopped > [role="status"]').innerText();
  assert.equal(stoppedStatus.match(/已停止/g)?.length, 1);
  assert.deepEqual(await p.evaluate(() => window.queueIPC.cancels), [id]);
  assert.equal(await chat(p).inputValue(), "核对状态时也要保留");
  assert.deepEqual(await calls(p), []);
}

async function chatFailureDraft(p) {
  await choose(p, "solo");
  await chat(p).fill("合成失败消息");
  await button(p, "发送").click();
  await waitForCall(p, 0);
  await chat(p).fill("较新未发送输入");
  await choose(p, "completed");
  await finish(p, 0, "unknown");
  await choose(p, "solo");
  const retry = button(p, "重试上一条");
  await retry.waitFor();
  assert.equal(await chat(p).inputValue(), "较新未发送输入");
  await retry.click();
  await waitForCall(p, 1);
  await finish(p, 1);
  await button(p, "发送").waitFor();
  assert.equal(await chat(p).inputValue(), "较新未发送输入");
  assert.deepEqual((await calls(p)).map(c => c.messages.at(-1).content), ["合成失败消息", "合成失败消息"]);
  await button(p, "发送").click();
  await waitForCall(p, 2);
  await choose(p, "completed");
  await finish(p, 2, "unknown");
  await choose(p, "solo");
  await retry.waitFor();
  assert.equal(await chat(p).inputValue(), "较新未发送输入");
  await chat(p).fill("");
  await choose(p, "completed");
  await choose(p, "solo");
  assert.equal(await chat(p).inputValue(), "", "删除失败草稿后切回不应再次自动填入");
}

// Hold only the decoder. The picker, image store and room persistence stay real.
async function holdPictureDecodes(p) {
  await p.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    window.pictureDecodes = [];
    window.createImageBitmap = async (...args) => {
      await new Promise(resolve => window.pictureDecodes.push(resolve));
      return decode(...args);
    };
  });
}

async function pasteFirstPicture(p, index) {
  const image = await sampleImage(p, index);
  await p.locator(".solo-start:not(:has(.unavailable))").first().click();
  const id = await p.locator(".standalone-entry.active").getAttribute("data-room");
  assert.ok(id);
  assert.equal(await chat(p).inputValue(), "");
  assert.equal(await p.locator(".photo-tray").count(), 0);
  await pasteOrDrop(chat(p), image);
  await p.waitForFunction(i => !!window.pictureDecodes[i], index);
  assert.ok(await button(p, "试试示例任务").isDisabled());
  return { id, index, name: image.name, digest: createHash("sha256").update(image.buffer).digest("hex") };
}

async function finishFirstPicture(p, { id, index, digest }) {
  await p.evaluate(i => window.pictureDecodes[i](), index);
  await p.waitForFunction(({ id, digest }) => JSON.parse(localStorage.getItem("agentschat.rooms.2"))
    .some(room => room.id === id && room.pictureDraft?.ids.includes(digest)), { id, digest });
}

async function verifyFirstPictures(p, drafts) {
  for (const restart of [false, true]) {
    if (restart) await reload(p);
    for (const { id, name, digest } of drafts) {
      await choose(p, id);
      const saved = await readSolo(p, id);
      assert.deepEqual(saved.rows, []);
      assert.deepEqual(saved.pictureDraft, { ids: [digest], caption: "" });
      assert.equal(await chat(p).inputValue(), "");
      const thumbnail = p.locator(".photo-tray .photo-thumb:enabled img");
      await thumbnail.waitFor();
      assert.equal(await thumbnail.getAttribute("alt"), name);
      assert.equal(await p.locator(".photo-tray .photo-thumb").count(), 1);
    }
    assert.deepEqual(await calls(p), []);
    assert.deepEqual(await sentChats(p), []);
  }
}

async function firstPictureDuringCreation(p) {
  await holdPictureDecodes(p);
  const drafts = [];
  for (const [index, action] of ["新建协作", "新任务 队列样本"].entries()) {
    const draft = await pasteFirstPicture(p, index);
    drafts.push(draft);
    await button(p, action).click();
    const destination = index ? p.getByLabel("项目目标", { exact: true }) : chat(p);
    assert.equal(await destination.inputValue(), "");
    await finishFirstPicture(p, draft);
    assert.equal(await destination.inputValue(), "");
    assert.equal(await p.locator(".photo-tray").count(), 0);
  }
  await verifyFirstPictures(p, drafts);
}

async function concurrentFirstPictures(p) {
  await holdPictureDecodes(p);
  const first = await pasteFirstPicture(p, 0);
  const second = await pasteFirstPicture(p, 1);
  assert.notEqual(first.id, second.id);
  await choose(p, first.id);
  await finishFirstPicture(p, second);
  assert.ok(await button(p, "添加图片").isDisabled());
  assert.match(await p.locator(".photo-tray").innerText(), /正在准备图片/);
  assert.equal(await p.locator(".photo-tray .photo-thumb").count(), 0);
  await choose(p, second.id);
  await finishFirstPicture(p, first);
  assert.equal(await p.locator(".standalone-entry.active").getAttribute("data-room"), second.id);
  await verifyFirstPictures(p, [first, second]);
}

async function delayedPicture(p) {
  const input = composer(p);
  const image = await sampleImage(p);
  await holdPictureDecodes(p);
  await input.fill("选图前的说明");
  await pasteOrDrop(input, image);
  await p.waitForFunction(() => !!window.pictureDecodes[0]);
  await choose(p, "completed");
  assert.equal(await input.inputValue(), "");
  await choose(p, roomId);
  await input.fill("加载期间更新的说明");
  await p.evaluate(() => window.pictureDecodes[0]());
  await p.locator(".photo-tray .photo-thumb:enabled").waitFor();
  assert.equal(await input.inputValue(), "加载期间更新的说明");
  await reload(p);
  await p.locator(".photo-tray .photo-thumb:enabled").waitFor();
  assert.equal(await input.inputValue(), "加载期间更新的说明");
  await button(p, "移除图片 1").click();
  assert.equal(await input.inputValue(), "加载期间更新的说明");
  assert.deepEqual(await calls(p), []);
}

async function markdown(p) {
  await choose(p, "solo");
  await verifyMarkdownReplies(p);
  assert.deepEqual(await calls(p), []);
}

async function planDisplay(p) {
  const entry = p.locator("details.caption");
  const heading = entry.locator("summary");
  assert.equal(await heading.innerText(), "本机识别的页面入口 index.html · 关联样式 style.css");
  await heading.click();
  assert.match(await entry.innerText(), /关联样式 · style.css/);
  assert.match(await entry.innerText(), /关联脚本与组件 · src\/main.tsx/);
  const task = p.locator(".task-card");
  const open = p.locator(".plan-task-toggle[aria-expanded=true]");
  const toggle = task.nth(1).locator(".plan-task-toggle");
  const details = task.nth(1).locator(".plan-task-details");
  const approve = button(p, "批准并执行 5 项任务");
  const model = p.getByLabel("任务模型 2", { exact: true });
  const access = p.getByLabel("任务权限 2", { exact: true });
  const writer = p.getByLabel("本轮执行任务 2", { exact: true });
  assert.equal(await open.count(), 0);
  assert.equal(await task.count(), 5);
  assert.equal(await p.locator(".task-assignment-controls:visible").count(), 5);
  assert.ok(await approve.isEnabled());
  assert.equal(await details.getAttribute("id"), await toggle.getAttribute("aria-controls"));
  assert.equal(await details.isVisible(), false);
  assert.match(await task.nth(1).innerText(), /读取 index.html.*写入 index.html/);
  assert.match(await task.nth(3).innerText(), /审查/);
  assert.ok(await p.getByLabel("任务模型 5", { exact: true }).isDisabled());
  assert.ok(await p.getByLabel("本轮执行任务 5", { exact: true }).isDisabled());
  assert.ok(await p.getByLabel("任务权限 5", { exact: true }).isDisabled());
  assert.ok(await access.locator('option[value="full"]').evaluate(option => option.disabled));
  assert.equal(await access.inputValue(), "write");
  await captureReview(p, "plan-compact", p.locator(".project-main"));
  await model.selectOption("2");
  await access.selectOption("read");
  assert.equal(await open.count(), 0);
  assert.ok(await approve.isDisabled());
  assert.match(await task.nth(1).innerText(), /有写入路径，当前权限为只读/);
  await writer.uncheck();
  assert.ok(await model.isDisabled() && await access.isDisabled());
  assert.ok(await button(p, "批准并执行 4 项任务").isDisabled());
  assert.equal(await open.count(), 0);
  await toggle.press("Enter");
  assert.equal(await open.count(), 1);
  assert.equal(await details.isVisible(), true);
  assert.equal(await model.inputValue(), "2");
  assert.equal(await access.inputValue(), "read");
  await writer.check();
  await model.selectOption("1");
  await access.selectOption("write");
  assert.equal(await open.count(), 1);
  assert.ok(await approve.isEnabled());
  const editor = details.locator(".acceptance-editor");
  await editor.locator(":scope > summary").click();
  const standard = editor.getByRole("textbox", { name: "验收标准" });
  assert.match(await standard.getAttribute("placeholder"), /补充/);
  assert.ok(await standard.evaluate(el => {
    const s = getComputedStyle(el);
    return el.value.length > 0 && parseFloat(s.borderLeftWidth) >= 1 &&
      s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.resize === "vertical";
  }), "The prefilled acceptance field is visible before focusing");
  await standard.fill("缺少可选项时仍然能查看详情");
  await standard.blur();
  assert.equal(await standard.inputValue(), "缺少可选项时仍然能查看详情");
  assert.ok(!await button(editor, "添加反例").isVisible());
  await editor.locator(".acceptance-options summary").click();
  await button(editor, "添加反例").click();
  const checks = editor.getByRole("checkbox");
  assert.equal(await checks.count(), 2);
  assert.ok(await checks.evaluateAll(items => items.every(el => {
    const box = el.getBoundingClientRect(), label = el.closest("label").getBoundingClientRect();
    return box.width >= 13 && box.width <= 20 && box.left - label.left < 5;
  })), "Independent review and counterexample checkboxes stay next to their labels");
  await button(editor, "移除反例").click();
  await editor.locator(":scope > summary").click();
  await task.nth(1).locator(".scope-editor summary").click();
  const goal = p.getByLabel("执行要求 2", { exact: true });
  await goal.fill("保留手动编辑的执行要求");
  await toggle.press("Space");
  assert.equal(await goal.isVisible(), false);
  assert.equal(await model.inputValue(), "1");
  assert.equal(await access.inputValue(), "write");
  await button(p, "展开全部详情").click();
  assert.equal(await open.count(), 5);
  assert.equal(await goal.inputValue(), "保留手动编辑的执行要求");
  await button(p, "收起全部详情").click();
  assert.equal(await open.count(), 0);
  assert.equal(await writer.isChecked(), true);
  assert.ok(await approve.isEnabled());
  await model.selectOption("2");
  await toggle.click();
  assert.deepEqual(await calls(p), []);
  await reload(p);
  await toggle.waitFor();
  assert.equal(await open.count(), 0);
  assert.equal(await model.inputValue(), "2");
  assert.equal(await access.inputValue(), "write");
  assert.equal(await goal.inputValue(), "保留手动编辑的执行要求");
  assert.deepEqual(await calls(p), []);
}

async function leadAcceptance(p) {
  const prepare = button(p, "让主控补齐验收"), approve = button(p, "批准并执行 5 项任务");
  assert.equal(await approve.count(), 0);
  assert.equal(await p.locator(".plan-task-toggle[aria-expanded=true]").count(), 0);
  await button(p, "查看任务 2 验收要求").click();
  const standard = p.getByRole("textbox", { name: "验收标准" });
  await standard.fill("");
  await standard.blur();
  assert.equal(await standard.inputValue(), "核对文字");
  await standard.fill("旧记录缺少字段时显示空态");
  await composer(p).fill("未发送的需求草稿");
  await p.setViewportSize({ width: 820, height: 720 });
  const checkNotice = async () => {
    assert.ok(await p.locator(".continuation-info").evaluate(el =>
      el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1),
      "The charge notice, test setting and file summary fit without scrolling");
  };
  await checkNotice();
  assert.ok(await prepare.evaluate(b => {
    const r = b.getBoundingClientRect();
    return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }), "The primary repair action is on screen at the minimum window size");
  assert.deepEqual(await calls(p), []);
  await prepare.evaluate(b => { b.click(); b.click(); });
  await approve.waitFor();
  assert.ok(await approve.isEnabled());
  assert.equal(await standard.inputValue(), "旧记录缺少字段时显示空态");
  assert.match(await p.locator(".case-options").innerText(), /acceptance-2.test.mjs/);
  await checkNotice();
  const files = p.locator(".case-files");
  await files.locator("summary").click();
  assert.match(await files.innerText(), /#2 · missing/);
  await files.locator("summary").click();
  await button(p, "恢复静态检查").click();
  await button(p, "确认本轮测试方式").waitFor();
  await checkNotice();
  await button(p, "确认本轮测试方式").click();
  await approve.waitFor();
  assert.equal(await composer(p).inputValue(), "未发送的需求草稿");
  const sent = await calls(p);
  assert.deepEqual(sent.map(c => [c.method, c.test, c.supplement]), [
    ["flow_acceptance","node",true], ["flow_acceptance","static",false], ["flow_acceptance","node",false],
  ]);
  assert.ok(!JSON.stringify(sent).includes("未发送的需求草稿"));
}

async function testCoverage(p) {
  const proof=p.locator(".proof");
  await proof.waitFor();
  assert.equal(await proof.locator(".state.unverified").innerText(), "必测 1/2");
  assert.match(await proof.innerText(), /命令执行成功，仍有必测用例缺少通过记录/);
  assert.match(await proof.innerText(), /必测未验 · missing-label/);
  assert.doesNotMatch(await proof.innerText(), /disabled-case/);
  await p.setViewportSize({width:820, height:710});
  assert.ok(await proof.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await captureReview(p, "missing-case", proof);
  assert.deepEqual(await calls(p), []);
}

async function failedTestCoverage(p) {
  await p.setViewportSize({width:820,height:710});
  const proof = p.locator(".proof").filter({has:p.locator("summary .state.failed")});
  await proof.waitFor();
  assert.match(await proof.innerText(), /必测失败 · missing-label · tests\/badge.test.mjs/);
  assert.match(await proof.innerText(), /必测未验 · trim-label/);
  assert.doesNotMatch(await proof.innerText(), /必测未验 · missing-label|disabled-case|已核验用例/);
  assert.ok(await proof.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await p.getByRole("button",{name:"查看待处理",exact:true}).click();
  await p.getByRole("button",{name:"请原作者修订",exact:true}).click();
  const writer = p.locator(".resolution-writer input");
  assert.ok(await writer.isChecked() && await writer.isDisabled());
  assert.ok(await p.getByRole("button",{name:"确认请原作者修订",exact:true}).isEnabled());
  assert.deepEqual(await calls(p), []);
}

async function planLayout(p) {
  const card = p.locator('.task-card[data-task="0"]');
  const toggle = card.getByRole("button", { name: /任务 1 详情/ });
  const model = card.getByLabel("任务模型 1", { exact: true });
  const permission = card.getByLabel("任务权限 1", { exact: true });
  const kept = p.locator('.task-card[data-task="3"]');
  assert.match(await kept.innerText(), /复核已有成果/);
  assert.equal(await kept.locator(".task-assignment-controls").count(), 0);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.match(await card.innerText(), /外部文件 14 项/);
  assert.match(await card.innerText(), /高风险.*独立审查.*1 条本机命令待确认/);
  assert.doesNotMatch(await card.innerText(), /合成资料-13/);
  assert.ok(await model.locator('option[value="2"]').evaluate(o => o.disabled));
  const refresh = p.getByRole("checkbox", { name: /允许按原分工重跑/ });
  assert.equal(await refresh.isChecked(), false);
  await button(p, "批准并执行 4 项任务").waitFor();
  await refresh.press("Space");
  await button(p, "批准并执行最多 5 项任务").waitFor();
  await permission.selectOption("read");
  assert.equal(await refresh.isChecked(), false);
  await button(p, "批准并执行 4 项任务").waitFor();
  assert.match(await card.innerText(), /需要完全权限/);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await permission.selectOption("full");
  for (const width of [1920, 1360, 820]) {
    await p.setViewportSize({ width, height: 800 });
    await button(p, "查看重跑原因 · 任务 2").press("Enter");
    const downstream = p.locator('.task-card[data-task="1"]');
    await downstream.locator(".plan-task-toggle:focus").waitFor();
    assert.match(await downstream.locator(".rerun-reason").innerText(), /引用的任务 #1/);
    assert.ok(await p.locator(".rerun-notice").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await p.locator(".rerun-option input").evaluate(el => {
      const r = el.getBoundingClientRect();
      const text = el.nextElementSibling.getBoundingClientRect();
      return r.width >= 12 && r.width <= 18 && r.right <= text.left && text.left - r.right <= 12;
    }));
    const rects = () => card.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return [...el.querySelectorAll(".plan-task-toggle, .task-enable, select")].slice(0, 4).map(control => {
        const box = control.getBoundingClientRect();
        return [box.left - rect.left, box.top - rect.top, box.width, box.height].map(Math.round);
      });
    });
    const before = await rects();
    assert.equal(before.length, 4);
    assert.ok(before.every(([x, y, w, h]) => x >= 0 && y >= 0 && w > 0 && h > 0));
    if (width === 1920) {
      const [title, enabled, model, permission] = before;
      assert.ok(title[0] + title[2] <= enabled[0]);
      assert.equal(model[1], permission[1]);
      assert.ok(model[1] < title[1] + title[3]);
    }
    await toggle.press("Enter");
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    assert.match(await card.innerText(), /合成资料-13/);
    assert.deepEqual(await rects(), before, "展开详情不移动顶部控件");
    assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await toggle.press("Space");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  assert.deepEqual(await calls(p), []);
}

async function recoveredChecks(p) {
  const panel = p.getByRole("region", { name: "关键前置检查" });
  const toggle = panel.getByRole("button", { name: /关键前置检查/ });
  const action = toggle.locator(".precondition-action");
  const rows = panel.locator("li:visible");
  assert.match(await p.locator(".phase-msg").innerText(), /原轮仍有待处理问题/);
  assert.equal(await toggle.getAttribute("aria-controls"), await panel.locator("ul").getAttribute("id"));
  for (const width of [1360, 820]) {
    await p.setViewportSize({ width, height: 700 });
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.match(await toggle.innerText(), /通过 10\/10[\s\S]*最近核对/);
    assert.equal(await action.innerText(), "展开");
    assert.equal(await rows.count(), 0);
    await captureReview(p, "checks-closed-" + width, panel);
    await action.click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    assert.equal(await action.innerText(), "收起");
    assert.equal(await rows.count(), 10);
    assert.match(await rows.last().innerText(), /section-9\.css[\s\S]*读取基线已核对/);
    assert.ok(await toggle.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await captureReview(p, "checks-open-" + width, panel);
    await toggle.locator("strong").click();
    assert.equal(await rows.count(), 0);
    await toggle.press("Enter");
    assert.equal(await rows.count(), 10);
    await toggle.press("Space");
    assert.equal(await rows.count(), 0);
  }
  assert.deepEqual(await calls(p), []);
}

async function conflictDisplay(p) {
  await p.setViewportSize({ width: 820, height: 540 });
  const panel = p.locator(".precondition-panel");
  const toggle = panel.locator(".precondition-toggle");
  assert.match(await toggle.innerText(), /1 个文件 · 通过 5\/6 · 未通过 1/);
  assert.equal(await toggle.locator(".precondition-action").innerText(), "收起");
  const file = panel.locator("li");
  assert.equal(await file.count(), 1);
  assert.equal(await file.getAttribute("data-status"), "failed");
  assert.match(await file.innerText(), /磁盘文件已变更/);
  assert.match(await file.innerText(), /读取 5 项 · 写入 1 项/);
  await file.locator("summary").press("Enter");
  assert.equal(await file.locator("details > small:visible").count(), 6);
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await captureReview(p, "conflict-820", panel);
  await toggle.press("Space");
  assert.equal(await file.isVisible(), false);
  assert.equal(await toggle.locator(".precondition-action").innerText(), "展开");
  assert.match(await toggle.innerText(), /未通过 1/);
  assert.match(await panel.innerText(), /不含当前磁盘内容.*带入原目标/s);
  await p.locator(".file-line").click();
  assert.match(await p.locator(".diff-meta").innerText(), /原始快照与候选 · 不含当前磁盘内容/);
  assert.equal(await p.locator(".diff-view .deleted").innerText(), "− 原始文字");
  assert.equal(await p.locator(".diff-view .added").innerText(), "+ 候选文字");
  assert.deepEqual(await calls(p), []);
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
  assert.ok(await button(p, "新建项目任务").isDisabled());
  await send(p, "新轮补图", true, image);
  await send(p, "新轮补充", true);
  await composer(p).fill("后继计划生成期间保留");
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
  assert.equal(await composer(p).inputValue(), "后继计划生成期间保留");
  await reload(p);
  assert.equal(await composer(p).inputValue(), "后继计划生成期间保留");
  assert.deepEqual(await calls(p), []);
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
  await send(p, "仍在排队的另一条", true);
  await composer(p).fill("输入框里的新草稿");
  const waiting = (await pending(p))[1];
  assert.equal(waiting.status, "queued");
  const [sent] = await calls(p);
  await checkLostReply(p, sent);
  const held = p.locator(".conversation-queue-item").filter({hasText:waiting.text});
  await button(held, "放回输入框").waitFor();
  assert.equal(await button(held, "放回输入框").isDisabled(), true);
  assert.deepEqual((await pending(p)).map(m => [m.id, m.text, m.status]),
    [[sent.messageId, sent.message, "unknown"], [waiting.id, waiting.text, "unsent"]]);
  assert.equal(await composer(p).inputValue(), "输入框里的新草稿");
  await composer(p).fill("");
  await button(held, "放回输入框").click();
  assert.equal(await composer(p).inputValue(), waiting.text);
  await reload(p);
  assert.equal(await composer(p).inputValue(), waiting.text);
  assert.deepEqual(await calls(p), []);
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

export async function verifyQueue(browser, origin, selected = []) {
  const failures = [];
  const scenarios = [[projectDrafts, "done"], [runningDraft, "working"], [chatDrafts, "done"],
    [delayedDeletion, "done"], [simultaneousDeletion, "done"],
    [verifyReceipts, "done"], [verifyInterruptedProject, "working"],
    [coldChatRestart, "done"], [liveChatRefresh, "done"], [chatProbeFailure, "done"],
    [recoverConcurrentReplies, "done"], [recoverAfterStorageFailure, "done"],
    [chatFailureDraft, "done"], [delayedPicture, "working"],
    [firstPictureDuringCreation, "done"], [concurrentFirstPictures, "done"],
    [markdown, "done"], [planDisplay, "plan"], [planLayout, "plan"],
    [leadAcceptance, "plan"], [testCoverage, "needsAction"], [failedTestCoverage, "needsAction"],
    [recoveredChecks, "interrupted"], [conflictDisplay, "preview"],
    [activeRound, "working"], [backgroundQueue, "plan"], [quotaFailure,"working"],
    [settingsScope, "working"], [nextRound, "done"], [noReplay, "working"], [retryConfirmedFailure, "working"],
    [reloadInFlight, "working"], [passiveTerminal, "cancelled"], [lostPlan, "done"], [failedRevision, "plan"]];
  for (const name of selected) assert.ok(scenarios.some(([fn]) => fn.name === name), "未知回归场景 " + name);
  for (const [scenario, status] of scenarios) {
    if (selected.length && !selected.includes(scenario.name)) continue;
    const p = await browser.newPage({ viewport: { width: 1360, height: 840 } });
    const errors = [];
    p.setDefaultTimeout(8000);
    p.on("pageerror", e => errors.push(e.message));
    await p.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    try {
      await setup(p, status, scenario);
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
    try { await verifyQueue(browser, "http://127.0.0.1:" + server.httpServer.address().port, process.argv.slice(3)); }
    finally { await browser.close(); }
  } finally { await server.close(); }
}
