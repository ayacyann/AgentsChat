// node tests/project-modules-ui.mjs [build-directory | --dev]
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer, preview } from "vite";
import { direct, seedProfile } from "./sample-pool.mjs";
import { clientIds } from "../src/agents/engines.ts";
import { models } from "../src/agents/workbuddy.ts";
import { getSpec, initialConfig, presets } from "../src/agents/projects/schema.ts";
import { assignModule } from "../src/agents/projects/modules.ts";

async function setup(page) {
  const workflow = presets.find(f => f.id === "develop");
  const config = { ...initialConfig(direct, workflow.id), moduleMode: true, permission: "write" };
  const project = { id: "p", name: "模块样本", path: "C:/synthetic/modules", config };
  const room = { id: "room", mode: "team", projectId: project.id, workflow, slots: {}, rows: [] };
  const spec = getSpec(project, workflow, "导出两份清单并核对索引", {}, room.id);
  const tasks = ["export/a.txt", "export/b.txt", "index.json", "", "", ""].map((path, i) => ({
    taskId: "task-" + i, title: path || ["检查", "独立审查", "验收"][i - 3], stage: Math.max(1, i - 1),
    model: i === 4 ? 2 : 1, enabled: true, state: "pending", goal: "核对", why: "合成测试",
    accept: "路径一致", reads: [], writes: path ? [path] : [], after: [], note: "", output: "", attempt: 0,
  }));
  const cells = ["导出", "导出", "索引"].reduce((t, name, i) => assignModule(t, i, name), tasks);
  cells[4].integration = { criterion: "核对所有条目", index: { path: "index.json", exportModule: "导出" } };
  const view = {
    id: "test-run", roomId: room.id, projectId: project.id, status: "plan", version: 1, round: 1,
    started: Date.now(), ended: 0, calls: 1, peak: 1, stage: 0, fileCount: 0, message: "", summary: "",
    cells, changes: [], events: [], tests: [], conversation: [], pausedModules: [], pausedTasks: [],
  };
  await seedProfile(page, {
    "agentschat.routes": direct, "agentschat.projects.1": [project], "agentschat.active-room.1": room.id,
    "agentschat.rooms.2": [{ ...room, job: { spec, view } }],
  });
  await page.addInitScript(({ ids, models, view }) => {
    window.isTauri = true;
    window.moduleTest = { view, requests: [] };
    window.__TAURI_INTERNALS__ = { async invoke(method, args) {
      if (method === "available_agents") return Object.fromEntries(ids.map(k => [k, true]));
      if (method === "inspect_agent") return { status: "authorized", version: "1" };
      if (method === "inspect_magpie") return { status: "online", bindings: {}, models };
      if (method === "credential_status") return {};
      if (method === "flow_live") return [];
      if (method === "flow_status") return structuredClone(view);
      if (/^flow_|^route_chat$/.test(method)) window.moduleTest.requests.push([method, args]);
      if (method === "flow_scope") {
        const field = args.kind === "module" ? "pausedModules" : "pausedTasks";
        view[field] = args.paused ? [args.key] : [];
        view.version++;
        return structuredClone(view);
      }
      throw Error("unavailable " + method);
    } };
  }, { ids: clientIds, models, view });
}

async function exercise(page) {
  const panel = page.getByRole("region", { name: "模块协作" });
  const toggle = panel.getByRole("button", { name: /模块交付/ });
  const body = panel.locator(".module-body");
  const criterion = panel.getByLabel("集成判据");
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await toggle.getAttribute("aria-controls"), await body.getAttribute("id"));
  assert.match(await toggle.innerText(), /2 组[\s\S]+3 项[\s\S]+集成审查 #5/);
  assert.equal(await body.isVisible(), false);
  const collapsed = (await panel.boundingBox()).height;
  await toggle.press("Enter");
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await panel.locator(".module-group:visible").count(), 2);
  assert.ok((await panel.boundingBox()).height > collapsed + 100);
  await panel.getByText("调整模块与集成范围").click();
  await criterion.fill("");
  await toggle.press("Space");
  assert.equal(await criterion.isVisible(), false);
  assert.match(await panel.getByRole("status").innerText(), /填写集成判据/);
  await toggle.click();
  await criterion.fill("修改后的判据");
  await toggle.click();
  await toggle.click();
  assert.equal(await criterion.inputValue(), "修改后的判据");
  assert.ok(await criterion.isVisible());
  assert.deepEqual(await page.evaluate(() => window.moduleTest.requests), []);
  await panel.getByRole("button", { name: "暂停子任务 1" }).click();
  await panel.getByRole("button", { name: "暂停模块 导出" }).click();
  await panel.getByRole("button", { name: "恢复模块 导出" }).waitFor();
  assert.ok(await panel.getByLabel("模块名 1").isDisabled());
  await toggle.click();
  assert.match(await toggle.innerText(), /已暂停 1 组、1 项/);
  await page.setViewportSize({ width: 820, height: 700 });
  const fits = () => panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1);
  assert.ok(await fits());
  await toggle.click();
  assert.ok(await fits());
  await page.getByRole("button", { name: /批准并执行/ }).click({ trial: true });
  await page.getByLabel("继续与主控对话", { exact: true }).click({ trial: true });
  await panel.getByRole("button", { name: "恢复模块 导出" }).click();
  await panel.getByRole("button", { name: "恢复子任务 1" }).click();
  await panel.getByRole("button", { name: "暂停子任务 1" }).waitFor();
  assert.ok(await panel.getByLabel("模块名 1").isEnabled());
  await panel.getByRole("button", { name: "恢复平级分工" }).click();
  assert.equal(await toggle.count(), 0);
  await panel.getByLabel("模块名 1").pressSequentially("new");
  assert.equal(await panel.getByLabel("模块名 1").inputValue(), "new");
  assert.ok(await panel.getByLabel("模块名 1").isVisible());
  await toggle.click();
  assert.match(await panel.getByRole("status").innerText(), /至少选择两项/);
  assert.deepEqual(await page.evaluate(() => window.moduleTest.requests.map(([method, args]) =>
    [method, args.kind, args.key, args.paused])), [
    ["flow_scope", "task", "task-0", true], ["flow_scope", "module", "导出", true],
    ["flow_scope", "module", "导出", false], ["flow_scope", "task", "task-0", false],
  ]);
  await page.evaluate(() => {
    const { view } = window.moduleTest;
    view.version++;
    view.status = "working";
    view.modules = [{ name: "导出", state: "blocked", completed: 1 }, { name: "索引", state: "delivered", completed: 1 }];
    view.cells[4].state = "failed";
  });
  await toggle.filter({ hasText: "1 组待处理" }).waitFor();
  assert.match(await toggle.innerText(), /已交付 2\/3 项[\s\S]+集成审查待处理/);
  assert.ok(await fits());
  assert.equal(await body.isVisible(), false);
  await page.evaluate(() => {
    const { view } = window.moduleTest;
    view.version++;
    view.status = "preview";
    view.modules.forEach(m => { m.state = "integrated"; });
    view.modules[0].completed = 2;
    view.cells.forEach(c => { c.state = "done"; });
  });
  await toggle.filter({ hasText: "集成审查已核验" }).waitFor();
  assert.match(await toggle.innerText(), /已交付 3\/3 项/);
  assert.equal(await body.isVisible(), false);
  await toggle.click();
  assert.equal(await panel.getByText(/集成已核验/).count(), 2);
  assert.equal(await panel.getByRole("button", { name: /暂停/ }).count(), 0);
}

const target = process.argv[2] || "--dev";
const local = { host: "127.0.0.1", port: 0 };
const server = target === "--dev"
  ? await (await createServer({ configFile: false, server: { ...local, hmr: false, watch: null } })).listen()
  : await preview({ configFile: false, build: { outDir: target }, preview: local });
try {
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  const browser = await chromium.launch({ channel: process.platform === "win32" ? "msedge" : undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 840 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await setup(page);
    await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 30000 });
    await exercise(page);
    assert.deepEqual(errors, []);
    console.log("PASS module disclosure, preserved editor, holds, warnings, review status and narrow layout");
  } finally { await browser.close(); }
} finally { await server.close(); }
