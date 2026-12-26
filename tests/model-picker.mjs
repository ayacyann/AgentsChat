// Rehearse the selector, chat isolation, pointer sorting and authorization caps
// against the production bundle. All discovery and inference here are local fixtures.
import { checkBreaks } from "./composer-keys.mjs";
import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { models } from "../src/agents/workbuddy.ts";
import { clientIds } from "../src/agents/engines.ts";
import {
  moveInList,
  promoteMember,
  restoreProject,
  getSpec,
  presets,
  reorderMembers,
  limitedAccess,
} from "../src/agents/projects/schema.ts";

import { supplied, direct } from "./sample-pool.mjs";
const names = ["DeepSeek V4.1 Flash", "GLM 5.3 Flash"];
const shotDir = ".dev/agent-lab/picker-ui";
await mkdir(shotDir, { recursive: true });
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
const browser = await chromium.launch({
  channel: process.platform === "win32" ? "msedge" : undefined,
});
const address = "http://127.0.0.1:" + server.httpServer.address().port;
let page;
const errors = [];
function ensureHelpers() {
  const list = [1, 2, 3, 4];
  assert.deepEqual(moveInList(list, 2, 0), [3, 1, 2, 4]);
  assert.deepEqual(moveInList(list, 0, 3), [2, 3, 4, 1]);
  assert.equal(moveInList(list, -1, 0), list);
  const c = {
    members: list.map((i) => ({ route: { id: "id" + i }, skill: "test" + i, responseLimit: 5000 })),
    main: 3,
    bindings: { "demo.3": "id2" },
  };
  const locked = restoreProject({ config: c }).config;
  assert.equal(locked.main, 1);
  assert.equal(restoreProject({ config: locked }).config, locked);
  for (const main of [0, 10, undefined]) {
    const repaired = restoreProject({ config: { ...c, main } }).config;
    assert.equal(repaired.main, 1);
    assert.equal(repaired.members, c.members);
  }
  assert.deepEqual(
    locked.members.map((m) => m.route.id),
    ["id3", "id1", "id2", "id4"],
  );
  assert.equal(reorderMembers(locked, 0, 3), locked);
  assert.equal(reorderMembers(locked, 2, 0), locked);
  assert.deepEqual(
    reorderMembers(locked, 2, 1).members.map((m) => m.route.id),
    ["id3", "id2", "id1", "id4"],
  );
  const promoted = promoteMember(c, 3);
  assert.deepEqual(
    promoted.members.map((m) => m.route.id),
    ["id4", "id1", "id2", "id3"],
  );
  assert.equal(promoted.main, 1);
  assert.equal(promoteMember(promoted, 0), promoted);
  assert.equal(promoteMember(c, -1), c);
  assert.equal(promoteMember(c, 9), c);
  assert.equal(promoteMember(c, 0).main, 1);
  assert.equal(promoteMember(c, 2).members[0].route.id, "id3");
  assert.equal(c.main, 3);
  assert.equal(c.members[0].route.id, "id1");
  const spec = getSpec(
    {
      path: "scratch",
      config: { ...promoted, bindings: { "develop.1": "id2" } },
    },
    presets[0],
    "example",
  );
  assert.equal(spec.stages[1].pinned, 3);
  assert.equal(spec.stages.at(-1).pinned, 1);
  assert.equal(limitedAccess("write", "full"), "write");
  assert.equal(limitedAccess("full", "read"), "read");
}
async function drag(parent, from, to, cancel = false) {
  const handles = page.locator(parent + " .order-grip");
  if (parent === ".member-stack")
    await handles
      .first()
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
  if (parent === ".seat-stack")
    await handles
      .first()
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const a = await handles.nth(from).boundingBox(),
    b = await handles.nth(to).boundingBox();
  assert(a && b);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 9 });
  await page.locator(parent + " .dragged").waitFor({ timeout: 1400 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.locator(".sorting").waitFor({ state: "detached" });
}
const order = (parent) =>
  page
    .locator(parent + " > [data-order-item]")
    .evaluateAll((nodes) => nodes.map((n) => n.dataset.orderItem));
const ids = () =>
  page
    .locator(".solo-row")
    .evaluateAll((nodes) => nodes.map((n) => n.dataset.route));
const config = () =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("agentschat.projects.1"))[0].config,
  );
const button = (name) => page.getByRole("button", { name, exact: true });
const click = async (name) => button(name).click();
const option = (id) => page.locator('.model-option[data-route="' + id + '"]');
const filter = (k) => page.locator('[data-filter="' + k + '"]').click();
async function checkFits(name) {
  const bad = await page
    .locator(
      "body,nav,main,.solo-list,.seat-stack,.sheet-content,.participant,.model-picker,.picker-filters,.candidate-list,.member-details,.project-seat,.pin-row",
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 2)
        .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
    );
  assert.deepEqual(bad, [], name + " overflow: " + JSON.stringify(bad));
}
async function chooseProject(path) {
  await click("打开项目");
  await page.getByLabel("项目路径").fill(path);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "打开项目", exact: true })
    .click();
  await page.locator(".project-main").waitFor();
  if (!(await page.locator(".project-aside").isVisible()))
    await click("切换模型池");
}
async function exercise(width, height) {
  page = await browser.newPage({ viewport: { width, height } });
  const snap = async (name) => {
    await checkFits(name);
    await page.screenshot({
      animations: "disabled",
      path: shotDir + "/" + width + "-" + name + ".png",
    });
  };
  page.setDefaultTimeout(6700);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.addInitScript(
    ({ models, ids, supplied, direct }) => {
      window.isTauri = true;
      window.sent = [];
      const routes = [
        ...supplied,
        {
          id: "third-claude",
          model: "claude-opus-5-5",
          displayName: "Claude Opus 5.5",
          provider: "琥珀接口",
          engine: "claude",
          base: "https://api.example.invalid",
          auth: "key",
        },
        {
          id: "third-chat",
          model: "deepseek-flash",
          displayName: "自选模型",
          provider: "测试接口",
          engine: "direct",
          base: "https://chat.example.invalid/v1",
          auth: "bearer",
        },
      ];
      if (!localStorage.getItem("agentschat.routes")) {
        localStorage.setItem("agentschat.routes", JSON.stringify(routes));
        localStorage.setItem("agentschat.solo.1", JSON.stringify(direct));
      }
      window.__TAURI_INTERNALS__ = {
        async invoke(method, args) {
          if (method === "available_agents")
            return Object.fromEntries(ids.map((id) => [id, true]));
          if (method === "inspect_agent")
            return {
              status: args.engine === "trae" ? "login" : "authorized",
              version: "1.1",
              models:
                args.engine === "codex"
                  ? [
                      { id: "gpt-6.3-astra", name: "GPT-6.3-Astra" },
                      { id: "gpt-6.1-sol", name: "GPT-6.1-Sol" },
                    ]
                  : [],
            };
          if (method === "inspect_magpie")
            return {
              status: "online",
              models: [
                ...models,
                "gemini/gemini-4-hydrogen",
                "claude/claude-sonnet",
              ],
              base: "http://127.0.0.1:3425/v1",
              bindings: {
                antigravity: {
                  state: "active",
                  selected: "gemini/gemini-4-hydrogen",
                  resolved: "gemini/gemini-4-hydrogen",
                  automatic: false,
                },
              },
            };
          if (method === "credential_status")
            return { "third-claude": true, "third-chat": true };
          if (method === "route_chat") {
            window.sent.push(args);
            return "模拟回复 " + args.route.model;
          }
          if (method === "project_info")
            return { path: args.path, name: args.path.split("\\").pop() };
          throw Error(method);
        },
      };
    },
    { models, ids: clientIds, supplied, direct },
  );
  await page.goto(address);
  await page.locator(".solo-list").waitFor();
  assert.equal(
    await page.locator(".app-mark").evaluate(async (img) => {
      await img.decode();
      return img.naturalWidth;
    }),
    128,
  );
  assert.equal(await page.locator("link[rel=icon]").count(), 1);
  assert.deepEqual(await ids(), ["magpie-0", "magpie-1"]);
  await click("选择单聊模型");
  await filter("account");
  assert.equal(
    await page.locator(".model-option").count(),
    0,
    "Discovery alone should not subscribe to accounts",
  );
  await click("关闭窗口");
  await click("配置供应商");
  await page.locator(".cli-item[data-client=codex]").click();
  await click("本机配置");
  await page.getByLabel("选择 gpt-6.3-astra").check();
  await page.getByLabel("选择 gpt-6.1-sol").check();
  await click("保存并关闭");
  await click("选择单聊模型");
  await filter("native");
  const work = option("native-workbuddy");
  const avatar = work.locator(".portrait[data-family=hunyuan] img.face");
  assert(
    await avatar.evaluate(async (image) => {
      await image.decode();
      return image.naturalWidth > 0 && image.alt === "混元";
    }),
  );
  assert.equal(await work.locator(".brand-badge img").count(), 1);
  assert.equal(
    await option("native-trae").locator(".model-select").isDisabled(),
    true,
  );
  await page.getByLabel("仅看可用").check();
  assert.equal(await option("native-trae").count(), 0);
  await snap("native");
  await filter("account");
  assert.equal(await page.locator(".model-option").count(), 2);
  await page.locator('[data-model="gpt-6.3-astra"] .pin-choice').click();
  let pins = await ids();
  assert.match(pins[2], /^catalog-codex-/);
  await filter("direct");
  assert.equal(
    await page.locator(".model-option:not([data-engine=direct])").count(),
    0,
  );
  await page.getByLabel("筛选客户端或供应商").selectOption("测试接口");
  assert.equal(await page.locator(".model-option").count(), 1);
  assert.equal(await option("third-chat").count(), 1);
  await page.getByLabel("搜索单聊模型").fill("GLM");
  assert.equal(await page.locator(".model-option").count(), 0);
  assert.equal(
    await page.getByLabel("筛选客户端或供应商").inputValue(),
    "测试接口",
  );
  await page.getByLabel("搜索单聊模型").fill("");
  assert.equal(await option("third-chat").count(), 1);
  await filter("cli");
  assert.equal(await option("third-claude").count(), 1);
  assert.equal(await option("quick-workbuddy-deepseek").count(), 1);
  await page.getByLabel("搜索单聊模型").fill("Claude 琥珀");
  assert.equal(await page.locator(".model-option").count(), 1);
  await page.getByLabel("搜索单聊模型").fill("");
  await snap("solo");
  await option("third-claude").locator(".model-select").click();
  await page
    .locator("main > header strong")
    .getByText("Claude Opus 5.5")
    .waitFor();
  const soloBox = page.getByLabel("输入消息");
  await checkBreaks(soloBox);
  await soloBox.fill("测试单聊隔离第二行");
  await soloBox.evaluate((el) => el.setSelectionRange(6, 6));
  await soloBox.press("Control+Enter");
  await soloBox.press("Enter");
  await page.getByText("模拟回复 claude-opus-5-5", { exact: true }).waitFor();
  const sent = await page.evaluate(() => window.sent);
  assert.equal(sent[0].messages[0].content, "测试单聊隔离\n第二行");
  assert.deepEqual(
    sent.map((s) => [s.route.engine, s.route.id, s.messages.length]),
    [["claude", "third-claude", 1]],
  );
  assert.deepEqual(await ids(), pins);
  await page.locator(".solo-replace").first().click();
  await filter("native");
  await work.locator(".model-select").click();
  assert.equal((await ids())[0], "native-workbuddy");
  assert.equal(
    await page.locator("main > header strong").innerText(),
    "Claude Opus 5.5",
  );
  await page.locator(".solo-start").first().click();
  assert.equal(
    await page.locator("main > header strong").innerText(),
    "WorkBuddy 默认",
  );
  await page
    .locator("nav section button")
    .filter({ hasText: "测试单聊隔离" })
    .click();
  assert.equal(
    await page.locator("main > header strong").innerText(),
    "Claude Opus 5.5",
  );
  await click("选择单聊模型");
  await drag(".quick-pins", 0, 1);
  await page
    .locator(".pin-row")
    .nth(1)
    .getByRole("button", { name: /移除常用/ })
    .click();
  assert.deepEqual(await ids(), ["magpie-1", pins[2]]);
  await click("完成");
  await page.reload();
  await page.locator(".solo-list").waitFor();
  assert.deepEqual(await ids(), ["magpie-1", pins[2]]);
  await click("新建协作");
  assert.equal(await page.locator(".shell").getAttribute("data-mode"), "light");
  await chooseProject("D:\\Projects\\海风小站");
  const seats = ".seat-stack",
    members = ".member-stack";
  assert.deepEqual(await order(seats), ["magpie-0", "magpie-1"]);
  await page.getByLabel("项目权限", { exact: true }).selectOption("full");
  await page.getByLabel("快速权限 " + names[1]).selectOption("read");
  assert.equal((await config()).members[1].access, "read");
  await click("添加成员");
  await page.locator("[data-picker=project]").waitFor();
  await filter("cli");
  await snap("channels");
  await page.getByLabel("筛选客户端或供应商").selectOption("WorkBuddy");
  assert.equal(await page.locator(".model-option").count(), 2);
  await filter("account");
  await page.getByLabel("搜索项目模型").fill("Astra");
  assert.equal(await page.locator(".model-option").count(), 1);
  await page.locator(".candidate-list .model-select").click();
  await page.getByLabel("搜索项目模型").fill("");
  await filter("cli");
  await option("third-claude").locator(".model-select").click();
  await click("阶段与调度");
  await page.getByLabel("固定模型 运行检查").selectOption("magpie-0");
  await page.getByLabel("成员执行顺序").selectOption("serial");
  await page.getByLabel("成员执行顺序").selectOption("specialty");
  await click("模型池与主控");
  await page.getByLabel("顺序组 " + names[0]).fill("开发");
  await page.getByLabel("顺序组 " + names[1]).fill("开发");
  await page.locator(".sheet-content").evaluate((el) => (el.scrollTop = 0));
  const sorted = ["magpie-0", "magpie-1", pins[2], "third-claude"];
  const confirmLock = async (parent, expected) => {
    assert.deepEqual(await order(parent), expected);
    const row = page.locator(parent + " > [data-order-item]").first();
    assert.equal(await row.locator(".order-grip, .nudge").count(), 0);
    assert.equal(await row.locator(".lead-lock").count(), 1);
    const grips = page.locator(parent + " .order-grip");
    assert.equal(await grips.count(), expected.length - 1);
    assert.equal(await grips.first().getAttribute("data-position"), "2");
  };
  await confirmLock(members, sorted);
  assert(await button("上移 " + names[1]).isDisabled());
  await drag(members, 0, 1, true);
  await confirmLock(members, sorted);
  await drag(members, 0, 1);
  await confirmLock(members, [sorted[0], sorted[2], sorted[1], sorted[3]]);
  await page.locator(".member-stack .order-grip").nth(1).press("Home");
  await page.locator(".member-stack .order-grip").first().press("ArrowUp");
  await confirmLock(members, sorted);
  await page.locator(".sheet-content").evaluate((el) => (el.scrollTop = 0));
  await snap("members");
  await click("保存设置");
  await confirmLock(seats, sorted);
  assert.equal((await config()).main, 1);
  await page.locator("aside").evaluate((el) => (el.scrollTop = 0));
  await drag(seats, 1, 0);
  await confirmLock(seats, [sorted[0], sorted[2], sorted[1], sorted[3]]);
  const seatGrips = page.locator(".seat-stack .order-grip");
  // Moving onto the lead itself must stop at the first movable member.
  await seatGrips
    .first()
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const handle = await seatGrips.nth(1).boundingBox();
  const locked = await page.locator(".seat-stack .lead-lock").boundingBox();
  await page.mouse.move(handle.x + 4, handle.y + 4);
  await page.mouse.down();
  await page.mouse.move(locked.x + 4, locked.y + 4, { steps: 10 });
  await page.locator(".seat-stack .dragged").waitFor();
  assert.equal(
    await page
      .locator(".seat-stack .dragged .order-grip")
      .getAttribute("data-position"),
    "2",
  );
  await page.mouse.up();
  await seatGrips.first().press("Home");
  await seatGrips.first().press("ArrowUp");
  await confirmLock(seats, sorted);
  assert.equal((await config()).bindings["develop.1"], "magpie-0");
  assert.equal((await config()).members[1].group, "开发");
  await page.locator("aside").evaluate((el) => (el.scrollTop = 0));
  await page.locator(".aside-controls b").click();
  assert(
    await page
      .locator(".group-tag")
      .first()
      .evaluate(
        (el) =>
          el.getBoundingClientRect().width > el.getBoundingClientRect().height,
      ),
  );
  await snap("sorted");
  const promoteLast = () =>
    page.locator(".member-stack .pick-lead").last().click();
  const promoted = [sorted[3], ...sorted.slice(0, 3)];
  await click("管理");
  await button("下移 " + names[1]).click();
  await click("取消");
  await confirmLock(seats, sorted);
  await click("管理");
  await promoteLast();
  await confirmLock(members, promoted);
  await confirmLock(seats, promoted);
  assert.deepEqual(
    (await config()).members.map((m) => m.route.id),
    sorted,
  );
  await click("取消");
  await confirmLock(seats, sorted);
  await click("管理");
  await promoteLast();
  assert.equal(
    await page.locator(".pick-lead").first().getAttribute("aria-pressed"),
    "true",
  );
  await click("保存设置");
  await confirmLock(seats, promoted);
  assert.equal((await config()).main, 1);
  await page.reload();
  await page.locator(".project-main").waitFor();
  if (!(await page.locator(".project-aside").isVisible()))
    await click("切换模型池");
  await confirmLock(seats, promoted);
  assert.equal(await page.locator(".seat-tag").first().innerText(), "主控");
  assert.equal((await config()).bindings["develop.1"], "magpie-0");
  assert.equal((await config()).members[2].group, "开发");
  assert.equal((await config()).members[2].access, "read");
  await snap("promoted");
  const quickLead = (i) =>
    page.locator(".project-seat").nth(i).locator("button.seat-tag").click();
  await quickLead(2);
  const second = [sorted[1], sorted[3], sorted[0], sorted[2]];
  await confirmLock(seats, second);
  assert.equal((await config()).members[0].access, "read");
  await click("管理");
  await confirmLock(members, second);
  await page
    .locator(".member-stack > [data-order-item]")
    .first()
    .locator('button[title^="移除 "]')
    .click();
  await confirmLock(members, second.slice(1));
  await confirmLock(seats, second.slice(1));
  assert.equal((await config()).members[0].route.id, second[0]);
  await click("取消");
  await confirmLock(seats, second);
  await seatGrips.first().press("End");
  await quickLead(1);
  await confirmLock(seats, sorted);
  assert.equal((await config()).main, 1);
  // Simulate an older profile whose third row is the lead.
  await page.evaluate(() => {
    const projects = JSON.parse(localStorage.getItem("agentschat.projects.1"));
    const c = projects[0].config;
    c.members.splice(2, 0, ...c.members.splice(0, 1));
    c.main = 3;
    localStorage.setItem("agentschat.projects.1", JSON.stringify(projects));
  });
  await page.reload();
  await page.locator(".project-main").waitFor();
  if (!(await page.locator(".project-aside").isVisible()))
    await click("切换模型池");
  await confirmLock(seats, sorted);
  assert.equal((await config()).main, 1);
  assert.equal((await config()).bindings["develop.1"], "magpie-0");
  await page.getByLabel("项目权限", { exact: true }).selectOption("write");
  assert.equal(
    await page.locator(".seat-access small").first().innerText(),
    "当前读写",
  );
  await page.getByLabel("项目权限", { exact: true }).selectOption("full");
  if (width < 1080) await click("关闭");
  await page.reload();
  await page.locator(".project-main").waitFor();
  if (!(await page.locator(".project-aside").isVisible()))
    await click("切换模型池");
  assert.deepEqual(await order(seats), sorted);
  assert.equal(
    await page.getByLabel("快速权限 " + names[1]).inputValue(),
    "read",
  );
  assert.deepEqual(await ids(), ["magpie-1", pins[2]]);
  if (width < 1080) await click("关闭");
  await chooseProject("D:\\Projects\\第二份项目");
  assert.deepEqual(await order(seats), ["magpie-0", "magpie-1"]);
  assert.equal(
    await page.getByLabel("项目权限", { exact: true }).inputValue(),
    "read",
  );
  if (width < 1080) await click("关闭");
  await click("新任务 海风小站");
  if (!(await page.locator(".project-aside").isVisible()))
    await click("切换模型池");
  assert.deepEqual(await order(seats), sorted);
  assert.equal(
    await page.getByLabel("项目权限", { exact: true }).inputValue(),
    "full",
  );
  if (width < 1080) await click("关闭");
  // Picking a shortcut that's already pinned swaps positions without duplicates.
  await page.locator(".solo-replace").first().click();
  await filter("account");
  await option(pins[2]).locator(".model-select").click();
  assert.deepEqual(await ids(), [pins[2], "magpie-1"]);
  await click("选择单聊模型");
  for (let n = 0; n < 2; n++) {
    await page
      .locator(".pin-row")
      .first()
      .getByRole("button", { name: /移除常用/ })
      .click();
  }
  await click("完成");
  await page.reload();
  await button("添加常用模型").waitFor();
  assert.deepEqual(await ids(), []);
  await click("添加常用模型");
  await filter("direct");
  await option("third-chat").locator(".pin-choice").click();
  await click("完成");
  assert.deepEqual(await ids(), ["third-chat"]);
  // A removed custom route can't fall through to a similarly named provider.
  await page.evaluate(() => {
    localStorage.setItem(
      "agentschat.routes",
      JSON.stringify(
        JSON.parse(localStorage.getItem("agentschat.routes")).filter(
          (r) => r.id !== "third-chat",
        ),
      ),
    );
  });
  await page.reload();
  await page.locator(".solo-row .unavailable").waitFor();
  await page.locator(".solo-start").first().click();
  await page.locator('[data-picker="replace"]').waitFor();
  await click("取消");
  assert.deepEqual(await page.evaluate(() => window.sent), []);
  console.log(
    "PASS",
    width,
    "native, account, direct, CLI, WorkBuddy Hunyuan avatar, pin, locked lead, stable promotion, drag, keyboard, cancel, migration, reload, chat and folder isolation, caps and stage binding",
  );
  await page.close();
}
try {
  ensureHelpers();
  for (const [w, h] of [
    [1440, 940],
    [820, 560],
    [1100, 720],
  ])
    await exercise(w, h);
  assert.deepEqual(errors, []);
} catch (e) {
  if (page && !page.isClosed())
    await page.screenshot({ path: shotDir + "/failed.png" });
  console.error(errors);
  throw e;
} finally {
  await browser.close();
  server.httpServer.close();
}
