// Production UI with an isolated Tauri fixture. No live credentials or inference.
import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { models } from "../src/agents/workbuddy.ts";
import {
  clientIds,
  fromClient,
  fromMagpie,
  portraitFamily,
} from "../src/agents/engines.ts";
import { initialConfig } from "../src/agents/projects/schema.ts";
import { discoveryKey, matchesRemoval } from "../src/agents/pool.ts";
import recipes from "../src/agents/installers.json" with { type: "json" };

import { direct } from "./sample-pool.mjs";
const defaults = Object.fromEntries(direct.map((r) => [r.model, r]));
const work = fromClient("workbuddy", "@default", "native-workbuddy");
const codex = fromClient("codex", "@default", "native-codex");
const wbFlash = fromMagpie("workbuddy", models[0], "quick-workbuddy-deepseek");
const wbGlm = fromMagpie("workbuddy", models[1], "quick-workbuddy-glm");
const base = "http://127.0.0.1:3425/v1";
const extra = [
  "kongge/deepseek-v4.1-flash-1214",
  "kongge/MiniMax-M4",
  "kongge/kimi-k3.1-pro",
  "kongge/glm-5.4",
  "kongge/qwen4-max",
];
const additional = extra.map((model, i) =>
  fromMagpie("workbuddy", model, "wb-" + i, base),
);
const credential = {
  id: "third-test",
  provider: "自定义接口",
  base: "https://chat.example.invalid/v1",
  model: models[0],
  auth: "bearer",
  engine: "direct",
};
const otherProvider = {
  ...credential,
  id: "other-supplier",
  provider: "备用接口",
  base: "https://other.example.invalid/v1",
};
const linked = "gemini-2/gemini-4-hydrogen";
const savedLink = fromMagpie("antigravity", linked, "linked-saved", base);
const project = initialConfig([work, wbGlm, credential], "software");
project.bindings = { "software.1": work.id, "software.2": wbGlm.id };
const project2 = initialConfig([work], "software");
const seed = {
  "agentschat.theme.1": { mode: "light", tone: "claude", special: "#d97757" },
  "agentschat.routes": [
    ...additional,
    credential,
    otherProvider,
    ...direct,
    wbFlash,
    wbGlm,
    savedLink,
  ],
  "agentschat.names": {
    "third-test": { displayName: "独立密钥测试" },
    "other-supplier": { displayName: "第二供应商" },
  },
  "agentschat.solo.1": [work, wbFlash, codex, credential],
  "agentschat.projects.1": [
    { id: "p1", name: "示例工程", path: "C:\\Demo", config: project },
    { id: "p2", name: "文档", path: "C:\\Notes", config: project2 },
  ],
  "agentschat.rooms.2": [
    {
      id: "now",
      mode: "team",
      lead: models[0],
      slots: defaults,
      rows: [],
      extra: [wbFlash],
    },
    {
      id: "past",
      mode: models[0],
      lead: models[0],
      slots: { ...defaults, [models[0]]: work },
      rows: [{ text: "历史内容保留" }],
    },
  ],
};
assert.deepEqual(Object.keys(recipes).sort(), [...clientIds].sort());
assert.equal(
  discoveryKey(wbFlash),
  discoveryKey({ ...wbFlash, base: "http://127.0.0.1:3535/v1" }),
);
assert.equal(matchesRemoval(credential, otherProvider), false);
assert.equal(matchesRemoval(wbFlash, defaults[models[0]]), false);
assert.equal(matchesRemoval({ ...wbFlash, id: "new" }, wbFlash), true);
for (const route of [
  { ...work, family: undefined },
  { model: "@default", id: "native-workbuddy" },
  { model: "workbuddy/auto" },
  { model: "opaque", engine: "workbuddy" },
  { model: "other", provider: "Magpie / WorkBuddy", engine: "direct" },
  { model: "other", provider: "CodeBuddy", engine: "direct" },
])
  assert.equal(portraitFamily(route), "hunyuan");
assert.equal(portraitFamily({ ...work, family: "gpt" }), "gpt");
assert.equal(portraitFamily(wbFlash), "deepseek");
assert.equal(portraitFamily(wbGlm), "glm");
assert.equal(
  portraitFamily({ model: "unknown", provider: "independent" }),
  undefined,
);
const folder = ".dev/agent-lab/controls";
await mkdir(folder, { recursive: true });
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
const address = "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch({
  channel: process.platform === "win32" ? "msedge" : undefined,
});
let page;
const errors = [];
let accept = true;
const dialogs = [];
const button = (name) => page.getByRole("button", { name, exact: true });
const cli = (id) => page.locator('.cli-item[data-client="' + id + '"]');
const row = (id) =>
  page.locator('.channel-detail > .configured[data-route="' + id + '"]');
const remove = (id) => row(id).locator(".delete-route").click();
const option = (id) => page.locator('.model-option[data-route="' + id + '"]');
const read = (key) =>
  page.evaluate(
    (k) => JSON.parse(localStorage.getItem("agentschat." + k)),
    key,
  );
const inspect = async () => {
  await page.locator(".mini-check").click();
  await page.locator(".mini-check:enabled").waitFor();
};
const settings = async (engine) => {
  await button("配置供应商").click();
  await page.locator(".mini-check:enabled").waitFor();
  await cli(engine).click();
};
const close = () => button("保存并关闭").click();
const snap = async (name) => {
  const bad = await page
    .locator(
      ".agent-settings,.cli-install,.install-heading,.install-command,.channel-detail,.connection-grid,.configured,.rail-list,.cli-item,.agent-rail,.model-option,.rail-filters,.install-command pre,.picker-filters,.candidate-list,.sheet-content",
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
        .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
    );
  assert.deepEqual(bad, [], name);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map((i) => i.decode().catch(() => {})),
    );
  });
  await page.screenshot({
    path: folder + "/" + name + ".png",
    animations: "disabled",
  });
};
async function init(
  width = 1280,
  height = 900,
  light = true,
  settings = seed,
  present = ["codex", "antigravity", "dsh", "claude", "workbuddy"],
) {
  page = await browser.newPage({
    viewport: { width, height },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", async (d) => {
    dialogs.push(d.message());
    if (accept) await d.accept();
    else await d.dismiss();
  });
  await page.addInitScript(
    ({ settings, present, light, models, extra, linked }) => {
      if (!localStorage.getItem("seeded")) {
        for (const [k, v] of Object.entries(settings))
          localStorage.setItem(k, JSON.stringify(v));
        if (!light)
          localStorage.setItem(
            "agentschat.theme.1",
            JSON.stringify({
              mode: "dark",
              tone: "claude",
              special: "#d97757",
            }),
          );
        localStorage.setItem("seeded", "1");
      }
      if (settings.delayScan) {
        window.framesSeen = [];
        function recordPin() {
          const pin = document.querySelector(
            '.solo-row[data-route="native-workbuddy"]',
          );
          if (pin) {
            const face = pin.querySelector(
              ".portrait[data-family=hunyuan] img.face",
            );
            window.framesSeen.push(face?.src || "placeholder");
          }
          requestAnimationFrame(recordPin);
        }
        requestAnimationFrame(recordPin);
      }
      window.isTauri = true;
      window.probes = [];
      window.installs = [];
      window.vault = [];
      window.docs = [];
      window.gateway = 0;
      window.__TAURI_INTERNALS__ = {
        transformCallback() {
          return 1;
        },
        async invoke(method, args = {}) {
          const id = args.engine;
          if (method === "project_info")
            return { name: "Empty", path: args.path };
          if (method === "available_agents") {
            if (settings.delayScan)
              await new Promise((resolve) => {
                window.finishScan = resolve;
              });
            return Object.fromEntries(present.map((k) => [k, true]));
          }
          if (method === "inspect_agent") {
            window.probes.push(id);
            return {
              status: !present.includes(id)
                ? "missing"
                : id === "codex"
                  ? "authorized"
                  : id === "kimi"
                    ? "login"
                    : "detected",
              version: "1.2.3",
              path: "C:\\Tools\\" + id + ".exe",
              models:
                id === "codex"
                  ? [
                      { id: "gpt-6.3-astra", name: "GPT-6.3-Astra" },
                      { id: "gpt-6.1-sol", name: "GPT-6.1-Sol" },
                    ]
                  : [],
            };
          }
          if (method === "inspect_magpie") {
            window.gateway++;
            return {
              status: settings.gatewayStatus || "online",
              base:
                "http://127.0.0.1:" +
                (localStorage.getItem("port") || 3425) +
                "/v1",
              models: settings.gatewayModels || [
                ...models,
                ...extra,
                linked,
                ...(settings.delayScan
                  ? ["opaque-workflow", "workbuddy/auto"]
                  : []),
              ],
              bindings: settings.gatewayBindings || {
                workbuddy: { state: "catalog" },
                antigravity: {
                  state: "active",
                  selected: linked,
                  resolved: linked,
                  automatic: false,
                },
              },
            };
          }
          if (method === "credential_status")
            return Object.fromEntries(args.routes.map((r) => [r.id, true]));
          if (method === "route_secret") {
            window.vault.push([args.route.id, args.secret]);
            if (window.deny) throw "凭据库拒绝删除";
            return true;
          }
          if (method === "agent_install_docs") {
            window.docs.push(id);
            return;
          }
          if (method === "cancel_agent_install") {
            window.cancel();
            return;
          }
          if (method === "install_agent") {
            window.installs.push([id, Object.keys(args).sort()]);
            args.progress.onmessage("正在下载 " + id + " · 3 / 12 MB");
            if (window.setup === "fail") throw "未通过版本检查";
            if (window.setup === "wait")
              await new Promise((_, reject) => {
                window.cancel = () => reject("安装已取消。");
              });
            if (window.setup !== "missing") present.push(id);
            return true;
          }
          throw new Error("unexpected " + method);
        },
      };
    },
    { settings, present, light, models, extra, linked },
  );
  await page.goto(address);
  await button("配置供应商").waitFor();
}

async function workbuddyPortrait() {
  await init(1280, 900, true, {
    delayScan: true,
    "agentschat.solo.1": [{ ...work, family: undefined }, wbFlash],
  });
  const preload = page.locator(
    'link[rel="preload"][as="image"][href*="hunyuan"]',
  );
  const url = await preload.evaluate((img) => img.href);
  const png = await page.request.get(url);
  assert.deepEqual(
    await png.body(),
    await readFile("src/assets/characters/hunyuan.png"),
  );
  const actual = async (locator) => {
    const src = await locator.evaluate(async (img) => {
      await img.decode();
      return img.naturalWidth && img.src;
    });
    assert.equal(src, url);
  };
  const pinned = page.locator(
    '.solo-row[data-route="native-workbuddy"] img.face',
  );
  await page.waitForFunction(
    () => window.finishScan && window.framesSeen.length >= 3,
  );
  await actual(pinned);
  await button("配置供应商").click();
  await actual(cli("workbuddy").locator(".cli-icon img"));
  await cli("workbuddy").click();
  await actual(page.locator(".channel-title .cli-icon img"));
  await page.evaluate(() => window.finishScan());
  await page.locator(".mini-check:enabled").waitFor();
  await actual(row(work.id).locator(".face"));
  await actual(pinned);
  await button("Magpie").click();
  for (const id of ["opaque-workflow", "workbuddy/auto"]) {
    await actual(
      page
        .locator(".choice-grid label")
        .filter({ has: page.getByLabel("选择 " + id, { exact: true }) })
        .locator(".face"),
    );
  }
  await inspect();
  await actual(pinned);
  await actual(row(work.id).locator(".face"));
  await page.locator(".channel-detail").evaluate((el) => {
    el.scrollTop = 0;
  });
  await snap("workbuddy-default");
  await close();
  await button("外观与配色").click();
  await actual(page.locator('[data-swatch="client:workbuddy"] img'));
  await actual(page.locator('[data-swatch="hunyuan"] .face'));
  const frames = await page.evaluate(() => [...new Set(window.framesSeen)]);
  assert.deepEqual(frames, [url]);
  console.log(
    "PASS Hunyuan source matches pinned WorkBuddy from first frame through delayed discovery and recheck, client icons, aliases and theme",
  );
  await page.close();
}
async function placeholder() {
  const unnamed = { ...credential, id: "no-art", model: "research-2026" };
  await init(1280, 900, true, {
    "agentschat.solo.1": [unnamed, work, wbGlm],
    "agentschat.routes": [unnamed],
  });
  const navIcon = await page.locator(".app-mark").evaluate((i) => i.src);
  const usesAppIcon = async (row) => {
    const target = row.locator('[data-placeholder="app"] img.face');
    assert.equal(
      await target.evaluate(async (img) => {
        await img.decode();
        return img.naturalWidth === 128 && img.src;
      }),
      navIcon,
    );
    assert.equal(await row.locator("svg.portrait").count(), 0);
  };
  await usesAppIcon(page.locator('.solo-row[data-route="no-art"]'));
  await button("选择单聊模型").click();
  await usesAppIcon(option("no-art"));
  await option("native-workbuddy").locator("img.face[alt='混元']").waitFor();
  await snap("app-placeholder");
  await button("关闭窗口").click();
  await settings("direct");
  await usesAppIcon(row("no-art"));
  await page.route("**/assets/llama-*.png", (req) => req.abort());
  await button("形象与名称").click();
  await usesAppIcon(page.locator('.gallery button[aria-label="Llama"]'));
  await page.getByLabel("头像 no-art", { exact: true }).selectOption("gemini");
  const preview = page
    .locator(".route-edit")
    .filter({ has: page.getByLabel("头像 no-art", { exact: true }) });
  assert.equal(await preview.locator('[data-family="gemini"]').count(), 1);
  await page.getByLabel("头像 no-art", { exact: true }).selectOption("");
  await usesAppIcon(preview);
  console.log(
    "PASS app icon fallback for unrecognized route and failed image, picker, settings, pin and manual override",
  );
  await page.close();
}
async function removals() {
  await init();
  await settings("workbuddy");
  assert.equal(await page.locator(".channel-detail > .configured").count(), 8);
  assert.equal(
    await row(work.id)
      .locator('.portrait[data-family="hunyuan"] img.face')
      .count(),
    1,
  );
  assert.equal(
    await row(wbFlash.id).locator('[data-family="deepseek"]').count(),
    1,
  );
  assert.equal(await row(wbGlm.id).locator('[data-family="glm"]').count(), 1);
  await page
    .locator(".channel-detail")
    .evaluate((n) => (n.scrollTop = n.scrollHeight));
  await snap("agent-remove");
  accept = false;
  await remove(work.id);
  accept = true;
  assert.match(dialogs.at(-1), /2 个项目/);
  assert.equal(await row(work.id).count(), 1);
  await remove(work.id);
  await row(work.id).waitFor({ state: "detached" });
  assert.equal(
    await page.locator('.solo-row[data-route="native-workbuddy"]').count(),
    0,
  );
  assert.equal(
    (await read("solo.1")).some((r) => r.id === work.id),
    false,
  );
  const [p1, p2] = await read("projects.1");
  assert.equal(p1.config.main, 1);
  assert.equal(p1.config.members[0].route.id, wbGlm.id);
  assert.deepEqual(p1.config.bindings, { "software.2": wbGlm.id });
  assert.equal(p2.config.members.length, 0);
  assert.equal((await read("rooms.2"))[1].rows[0].text, "历史内容保留");
  assert.equal((await read("rooms.2"))[1].slots.primary.id, work.id);
  await remove(wbFlash.id);
  await remove("wb-0");
  assert.equal((await read("rooms.2"))[0].extra.length, 0);
  assert.equal(
    (await read("routes")).some((r) => r.id === "wb-0"),
    false,
  );
  assert.equal(await row(wbGlm.id).count(), 1);
  await inspect();
  assert.equal(await row(work.id).count(), 0);
  assert.equal(await row(wbFlash.id).count(), 0);
  assert.equal((await page.evaluate(() => window.vault)).length, 0);
  await cli("antigravity").click();
  assert.equal(await button("用代理单聊").count(), 1);
  await remove(savedLink.id);
  assert.equal(await button("用代理单聊").count(), 0);
  await cli("codex").click();
  await page.locator(".pool-fold[data-restore=false] summary").click();
  const catalog = page
    .locator(".pool-fold[data-restore=false] .configured")
    .filter({ hasText: "gpt-6.3-astra" });
  const blocked = await catalog.getAttribute("data-route");
  await catalog.locator(".delete-route").click();
  await cli("direct").click();
  const before = await page.evaluate(() =>
    JSON.stringify(
      Object.fromEntries(
        Object.keys(localStorage)
          .sort()
          .map((k) => [k, localStorage[k]]),
      ),
    ),
  );
  await page.evaluate(() => (window.deny = true));
  await remove(credential.id);
  await page.getByText("凭据库拒绝删除", { exact: false }).waitFor();
  assert.equal(await row(credential.id).count(), 1);
  assert.equal(
    await page.evaluate(() =>
      JSON.stringify(
        Object.fromEntries(
          Object.keys(localStorage)
            .sort()
            .map((k) => [k, localStorage[k]]),
        ),
      ),
    ),
    before,
  );
  await page.evaluate(() => (window.deny = false));
  await remove(credential.id);
  await row(credential.id).waitFor({ state: "detached" });
  assert.equal(await row(otherProvider.id).count(), 1);
  assert.equal((await read("names"))[credential.id], undefined);
  assert.deepEqual(await page.evaluate(() => window.vault), [
    [credential.id, null],
    [credential.id, null],
  ]);
  assert.equal(await row("magpie-0").count(), 1);
  await remove("magpie-0");
  await close();
  assert.equal(
    await page.getByLabel("起草通道", { exact: true }).inputValue(),
    "",
  );
  await page.locator("textarea").fill("不允许隐式替换已删模型");
  assert(await page.getByLabel("发送", { exact: true }).isDisabled());
  await page.evaluate(() => localStorage.setItem("port", "3589"));
  await page.reload();
  await settings("workbuddy");
  assert.equal(await row(work.id).count(), 0);
  assert.equal(await row(wbFlash.id).count(), 0);
  assert.equal(await row("wb-0").count(), 0);
  await cli("antigravity").click();
  assert.equal(await button("用代理单聊").count(), 0);
  await close();
  await button("选择单聊模型").click();
  await page.locator("[data-picker=solo]").waitFor();
  for (const id of [
    work.id,
    wbFlash.id,
    "wb-0",
    credential.id,
    blocked,
    "magpie-0",
    savedLink.id,
  ])
    assert.equal(await option(id).count(), 0, id);
  assert.equal(
    await page
      .locator(
        '.model-option[data-engine="direct"][data-model="' + models[0] + '"]',
      )
      .count(),
    1,
  );
  assert.equal(await option(wbGlm.id).count(), 1);
  await page.locator('[data-filter="native"]').click();
  await option(codex.id).locator(".remove-choice").click();
  await option(codex.id).waitFor({ state: "detached" });
  assert.equal(
    await page.locator('.solo-row[data-route="native-codex"]').count(),
    0,
  );
  assert.equal(
    await page.locator("[data-filter=native]").getAttribute("aria-pressed"),
    "true",
  );
  await button("关闭窗口").click();
  await button("新任务 示例工程").click();
  await page.locator(".project-main").waitFor();
  if (!(await page.locator(".project-aside").isVisible()))
    await button("切换模型池").click();
  await button("添加成员").click();
  await page.locator("[data-picker=project]").waitFor();
  for (const id of [
    work.id,
    wbFlash.id,
    credential.id,
    blocked,
    "magpie-0",
    codex.id,
  ])
    assert.equal(await option(id).count(), 0, id);
  await button("取消").click();
  await button("新任务 文档").click();
  await page.getByText("选择项目成员", { exact: true }).waitFor();
  await button("添加成员").click();
  await page.locator("[data-picker=project]").waitFor();
  assert.equal(await option(work.id).count(), 0);
  await button("取消").click();
  await settings("workbuddy");
  await page.locator(".pool-fold[data-restore=true] summary").click();
  await page
    .locator(
      ".pool-fold[data-restore=true] [data-route=native-workbuddy] .restore-route",
    )
    .click();
  assert.equal(await row(work.id).count(), 1);
  const restored = await read("projects.1");
  assert.deepEqual(restored.find((p) => p.id === "p2").config.members, []);
  assert.deepEqual(
    restored.find((p) => p.id === "p1").config.members.map((m) => m.route.id),
    [wbGlm.id],
  );
  await page.getByLabel("选择 " + extra[0], { exact: true }).check();
  await page.locator(".channel-detail button.new").click();
  assert.equal(
    (await read("routes")).filter((r) => r.model === extra[0]).length,
    1,
  );
  assert.equal(
    (await read("excluded.1")).includes(discoveryKey(additional[0])),
    false,
  );
  await button("形象与名称").click();
  await page
    .locator(".route-edit")
    .filter({ has: page.getByLabel("显示名 native-workbuddy") })
    .locator(".delete-route")
    .click();
  await button("执行通道").click();
  assert.equal(await row(work.id).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.installs), []);
  await page.close();
  console.log(
    "PASS default, starter, catalog, proxy, saved credential rollback, project bindings, pins, history, changed port, reload, restore, re-add",
  );
}

async function installs(width, height, light) {
  await init(
    width,
    height,
    light,
    { "agentschat.theme.1": seed["agentschat.theme.1"] },
    [],
  );
  await settings("kimi");
  await page.locator(".rail-filters button").last().click();
  assert.equal(await page.locator(".cli-item").count(), 21);
  for (const id of clientIds) {
    await cli(id).click();
    const command = await page.locator(".install-command code").innerText();
    assert(command.length > 18, id);
    assert(
      command.includes(recipes[id].package || "https://") ||
        command.includes("mistral-vibe"),
      id,
    );
    assert.equal(await button("自动安装").isEnabled(), true);
    if (["zcode", "cursor"].includes(id)) await snap(id + "-" + width);
  }
  await page.getByLabel("搜索 Agent").fill("月");
  assert(await page.locator(".rail-empty").isVisible());
  await page.getByLabel("搜索 Agent").fill("kimi");
  assert.equal(await page.locator(".cli-item").count(), 1);
  await cli("kimi").click();
  await page.getByLabel("搜索 Agent").fill("");
  await button("复制命令").click();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    "npm install -g @moonshot-ai/kimi-code@" + recipes.kimi.version,
  );
  await button("安装说明").click();
  assert.deepEqual(await page.evaluate(() => window.docs), ["kimi"]);
  await snap("missing-" + width);
  accept = false;
  await button("自动安装").click();
  accept = true;
  assert.match(dialogs.at(-1), /runtimes/);
  assert.deepEqual(await page.evaluate(() => window.installs), []);
  await page.evaluate(() => (window.setup = "fail"));
  await button("自动安装").click();
  await page.locator(".cli-install [role=alert]").waitFor();
  assert.match(
    await page.locator(".cli-install [role=alert]").innerText(),
    /版本检查/,
  );
  await page.evaluate(() => (window.setup = "wait"));
  await button("自动安装").click();
  await page.locator(".install-stage").waitFor();
  assert(await button("保存并关闭").isDisabled());
  assert(await cli("antigravity").isDisabled());
  assert(await button("形象与名称").isDisabled());
  assert.match(await page.locator(".install-stage").innerText(), /3 \/ 12 MB/);
  await button("取消安装").click();
  await page.locator(".install-auto").waitFor();
  assert.deepEqual(await page.evaluate(() => window.probes), []);
  await page.evaluate(() => (window.setup = "missing"));
  await button("自动安装").click();
  await page.locator(".dialog-feedback[role=alert]").waitFor();
  assert.match(
    await page.locator(".dialog-feedback").innerText(),
    /复检未通过/,
  );
  await page.evaluate(() => (window.setup = "ok"));
  await button("自动安装").click();
  await page.locator(".cli-install").waitFor({ state: "detached" });
  await page.locator(".audit-actions [data-status=login]").waitFor();
  assert.match(await page.locator(".dialog-feedback").innerText(), /需要登录/);
  assert.equal(await row("native-kimi").count(), 1);
  assert.deepEqual(await page.evaluate(() => window.probes), ["kimi", "kimi"]);
  assert.equal(await page.evaluate(() => window.gateway), 3);
  assert.deepEqual(
    await page.evaluate(() => window.installs),
    Array(4).fill(["kimi", ["engine", "progress"]]),
  );
  await close();
  await page.close();
  console.log(
    "PASS",
    width,
    "all 21 commands + filter, copy, docs, confirmation, failure, cancellation, recheck and login",
  );
}
async function emptyGateways() {
  for (const [status, catalog] of [
    ["offline", []],
    ["online", []],
    ["online", ["other/gpt-preview"]],
  ]) {
    await init(
      1280,
      900,
      true,
      { gatewayStatus: status, gatewayModels: catalog, gatewayBindings: {} },
      [],
    );
    await page.locator("aside .recheck:enabled").waitFor();
    assert.equal(await page.locator(".solo-row").count(), 0);
    assert.equal(
      await page
        .locator(".card select option")
        .filter({ hasText: /WorkBuddy|ZCode|DSH|DeepSeek|GLM|gpt-preview/ })
        .count(),
      0,
    );
    await button("添加模型").click();
    assert.equal(await page.locator(".model-choice").count(), catalog.length);
    assert.equal(
      await page.locator(".channel-detail > .configured").count(),
      0,
    );
    if (!catalog.length)
      assert.match(
        await page.locator(".channel-detail").innerText(),
        status === "offline" ? /启动本机 Magpie/ : /当前目录为空/,
      );
    await close();
    await button("选择单聊模型").click();
    assert.equal(await page.locator(".model-option").count(), 0);
    await button("关闭窗口").click();
    await button("打开项目").click();
    await page.getByLabel("项目路径").fill("C:\\Empty");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "打开项目", exact: true })
      .click();
    await page.locator(".start-page").waitFor();
    await button("添加成员").click();
    assert.equal(await page.locator(".model-option").count(), 0);
    await page.close();
  }
  console.log(
    "PASS offline, empty gateway, unrelated catalog and no CLI leave all pickers, projects and chat seats empty",
  );
}
async function cleanStart() {
  await init(1280, 900, true, {});
  await page.locator("aside .recheck:enabled").waitFor();
  await snap("empty-start");
  assert.equal(await page.locator(".solo-row").count(), 0);
  assert.deepEqual(
    await page
      .locator("aside .card select")
      .evaluateAll((list) => list.map((s) => s.value)),
    ["", ""],
  );
  assert.deepEqual((await read("rooms.2"))[0].slots, {});
  assert(!JSON.stringify(await read("rooms.2")).includes("workbuddy"));
  await settings("workbuddy");
  assert.equal(await page.locator(".channel-detail > .configured").count(), 1);
  assert.equal(
    await page.locator(".model-choice[data-inpool=true]").count(),
    0,
  );
  await cli("antigravity").click();
  assert.equal(await page.locator(".channel-detail > .configured").count(), 1);
  assert.equal(await button("用代理单聊").count(), 0);
  await button("选中代理模型").click();
  assert.equal(await page.locator(".model-choice input:checked").count(), 1);
  assert.equal(await read("routes"), null);
  await cli("workbuddy").click();
  await page.locator(".rail-filters button").last().click();
  assert.equal(await page.locator(".cli-item").count(), 16);
  assert.equal(await cli("zcode").getAttribute("aria-pressed"), "true");
  await cli("kimi").click();
  await snap("agent-install");
  await page.locator(".rail-filters button").first().click();
  await cli("direct").click();
  assert.equal(await page.locator(".channel-detail > .configured").count(), 0);
  for (const m of models)
    await page.getByLabel("选择 " + m, { exact: true }).check();
  await page.locator(".channel-detail button.new").click();
  const added = await read("routes");
  assert.deepEqual(
    added.map((r) => r.model),
    [...models],
  );
  await close();
  assert.equal(await page.locator(".solo-row").count(), 0);
  await page.locator("aside .card select").first().selectOption(added[0].id);
  await page.locator("aside .card select").last().selectOption(added[1].id);
  await page.reload();
  await page.getByText("模型池 · 2/2").waitFor();
  await settings("direct");
  for (const r of added) await remove(r.id);
  await close();
  assert.equal(await page.locator(".solo-row").count(), 0);
  await page.reload();
  await page.locator(".solo-empty").waitFor();
  await button("选择单聊模型").click();
  for (const r of added) assert.equal(await option(r.id).count(), 0);
  assert.equal(
    await page.locator('.model-option[data-engine="direct"]').count(),
    0,
  );
  await page.locator('[data-filter="native"]').click();
  await snap("solo-remove");
  await page.close();
  console.log(
    "PASS clean start with available catalog & bindings, manual selection, no automatic pins, persistence and removal",
  );
}
try {
  await workbuddyPortrait();
  await placeholder();
  await removals();
  await cleanStart();
  await emptyGateways();
  await installs(820, 660, false);
  await installs(1440, 960, true);
  assert.deepEqual(errors, []);
} catch (e) {
  if (page && !page.isClosed()) {
    console.error(errors);
    await page.screenshot({
      path: folder + "/failure.png",
      animations: "disabled",
    });
  }
  throw e;
} finally {
  await browser.close();
  server.httpServer.close();
}
