import { preview } from "vite";
import { chromium } from "playwright";
import { models } from "../src/agents/workbuddy.ts";
import { clientIds } from "../src/agents/engines.ts";
import { configured, seedProfile } from "./sample-pool.mjs";
import { presets } from "../src/agents/projects/schema.ts";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";

const shots = ".dev/agent-lab/project-ui";
await mkdir(shots, { recursive: true });
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
const browser = await chromium.launch({
  channel: process.platform === "win32" ? "msedge" : undefined,
});
const origin = "http://127.0.0.1:" + server.httpServer.address().port;
const errors = [];
let p;

// Test the actual resolved CSS colors in an Edge WebView-equivalent engine.
// Use canvas to resolve CSS Color 4, including translucent pressed backgrounds.
async function verifyThemes(p) {
  const result = await p.evaluate(async () => {
    const shell = document.querySelector(".shell");
    const swatches = [...document.querySelectorAll(".paint-item")];
    const [dark, light] = document.querySelectorAll(".segments button");
    const ctx = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });
    const results = [],
      mismatches = [];
    const probe = document.createElement("div");
    probe.hidden = true;
    shell.append(probe);
    function lum(...layers) {
      ctx.clearRect(0, 0, 1, 1);
      for (const layer of layers) {
        probe.style.backgroundColor = "var(--" + layer + ")";
        ctx.fillStyle = getComputedStyle(probe).backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
      }
      const c = ctx.getImageData(0, 0, 1, 1).data;
      const [r, g, b] = Array.from(c.slice(0, 3))
        .map((x) => x / 255)
        .map((v) =>
          v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4),
        );
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(resolve));
    async function verify(key, mode) {
      (mode === "dark" ? dark : light).click();
      await frame();
      if (
        shell.dataset.mode !== mode ||
        document.querySelector(".paint-item[aria-pressed=true]")?.dataset
          .swatch !== key
      )
        mismatches.push([key, mode]);
      const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const contrast = {};
      for (const [token, ...background] of [
        ["text", "paper"],
        ["hint", "raised"],
        ["accent", "panel"],
        ["accent", "raised", "tint"],
        ["accent", "control", "wash"],
        ["on", "accent"],
        ["on", "accent2"],
        ["danger", "panel"],
        ["ok", "raised"],
      ]) {
        contrast[[token, ...background].join("/")] = +ratio(
          lum(token),
          lum(...background),
        ).toFixed(2);
      }
      results.push({ key, mode, contrast });
    }
    for (const choice of swatches) {
      if (choice.dataset.swatch === "custom") continue;
      choice.click();
      await frame();
      for (const mode of ["dark", "light"])
        await verify(choice.dataset.swatch, mode);
    }
    const input = document.querySelector("input[type=color]");
    for (const color of [
      "#000000",
      "#ffffff",
      "#ff0000",
      "#00ff00",
      "#0000ff",
      "#d97757",
    ]) {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(input, color);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await frame();
      for (const mode of ["dark", "light"]) await verify("custom", mode);
    }
    probe.remove();
    return { results, mismatches };
  });
  assert.deepEqual(result.mismatches, []);
  assert.equal(result.results.length, 90);
  const fail = result.results.flatMap((r) =>
    Object.entries(r.contrast)
      .filter(([, v]) => v < 4.5)
      .map(([k, v]) => [r.key, r.mode, k, v]),
  );
  if (fail.length)
    console.log("contrast below 4.5", fail.length, fail.slice(0, 22));
  assert.equal(fail.length, 0);
  console.log(
    "PASS 40 choices × dark/light + custom extremes, minimum contrast",
    Math.min(...result.results.flatMap((row) => Object.values(row.contrast))),
  );
}

try {
  for (const [width, height] of [
    [1440, 910],
    [820, 560],
    [1100, 720],
  ]) {
    p = await browser.newPage({ viewport: { width, height } });
    p.setDefaultTimeout(6000);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    await p.addInitScript(
      ({ models, ids }) => {
        window.isTauri = true;
        window.__TAURI_INTERNALS__ = {
          async invoke(method, args) {
            if (method === "available_agents")
              return Object.fromEntries(ids.map((n) => [n, true]));
            if (method === "inspect_agent")
              return { status: "authorized", version: "1.0" };
            if (method === "inspect_magpie")
              return {
                status: "online",
                models: [
                  ...models,
                  "claude/claude-sonnet",
                  "gemini/gemini-pro",
                ],
                base: "http://127.0.0.1:3425/v1",
                bindings: {},
              };
            if (method === "project_info")
              return { path: args.path, name: "海风小站" };
            if (method === "credential_status") return {};
            throw Error("unexpected " + method);
          },
        };
      },
      { models, ids: clientIds },
    );
    const click = async (name) =>
      p.getByRole("button", { name, exact: true }).click();
    const grab = async (name) =>
      p.screenshot({
        animations: "disabled",
        path: shots + "/" + width + "-" + name + ".png",
      });
    async function fits(name) {
      const overflow = await p.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            "body,nav,main,.project-scroll,aside,.sheet-content,.flow-grid,.run-actions,.sticky-tabs,.folder-top,.card,.compose-project,.member-details",
          ),
        )
          .filter((n) => n.scrollWidth > n.clientWidth + 2)
          .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
      );
      assert.deepEqual(
        overflow,
        [],
        name + " overflow " + JSON.stringify(overflow),
      );
    }
    await seedProfile(p, {
      ...configured,
      "agentschat.routes": [
        ...configured["agentschat.routes"],
        ...["claude/claude-sonnet", "gemini/gemini-pro"].map((model, i) => ({
          ...configured["agentschat.routes"][0],
          id: "other-" + i,
          model,
          provider: model.split("/")[0],
        })),
      ],
    });
    await p.emulateMedia({ colorScheme: "dark" });
    await p.goto(origin);
    await p.locator(".open-folder").waitFor();
    await p.evaluate(() => document.fonts.ready);
    assert.equal(
      await p.locator(".shell").getAttribute("data-palette"),
      "claude",
    );
    const swatch = await p.locator(".palette-link i").boundingBox();
    assert.equal(
      swatch.width,
      swatch.height,
      "The color swatch should stay round",
    );
    assert.equal(await p.locator(".shell").getAttribute("data-mode"), "light");
    await grab("home");
    await fits("home");
    await click("切换到深色");
    assert.equal(await p.locator(".shell").getAttribute("data-mode"), "dark");
    await p.reload();
    await p.locator(".shell[data-mode=dark][data-palette=claude]").waitFor();
    await click("切换到浅色");
    assert.equal(
      await p.locator(".shell").getAttribute("data-palette"),
      "claude",
    );
    assert.equal(await p.locator(".shell").getAttribute("data-mode"), "light");
    await click("打开项目");
    await p.getByLabel("项目路径").fill("D:\\Projects\\海风小站");
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "打开项目", exact: true })
      .click();
    await p.locator(".start-page").waitFor();
    assert.equal(await p.locator(".flow-choice").count(), presets.length);
    await grab("overview");
    await fits("overview");
    for (const f of presets) {
      await p.locator(".flow-choice." + f.id).click();
      assert.equal(
        await p.locator(".flow-path span").count(),
        f.stages.length + 1,
      );
    }
    await p.locator(".flow-choice.develop").click();
    await click("编辑工作流");
    await p.getByLabel("工作流名称").fill("实验笔记");
    await click("添加阶段");
    await p.getByLabel("阶段名称 5").fill("验收说明");
    await p.getByLabel("阶段说明 5").fill("汇总实验记录，列出后续问题。");
    await fits("editor");
    await grab("editor");
    await click("保存工作流");
    assert.equal(await p.locator(".flow-choice").count(), presets.length + 1);
    await click("项目设置");
    await grab("members");
    await fits("members");
    await p.getByLabel("设为主控 GLM 5.3 Flash").click();
    await click("权限与测试");
    await p.locator(".access-choices button").last().click();
    await p.getByLabel("权限上限 GLM 5.3 Flash").selectOption("read");
    await click("添加模块规则");
    await p.getByLabel("模块路径 1").fill("docs");
    await click("添加模块规则");
    await p.getByLabel("模块路径 2").fill("private");
    await p.getByLabel("模块权限 2").selectOption("deny");
    await p.getByLabel("测试方式").selectOption("node");
    await p.locator(".sheet-content").evaluate((n) => (n.scrollTop = 0));
    await grab("permissions");
    await fits("permissions");
    await click("阶段与调度");
    await p.getByLabel("同一账号并发").selectOption("2");
    await p.getByLabel("固定模型 运行检查").selectOption("magpie-0");
    await click("保存设置");
    await p.getByText("主控 · GLM 5.3 Flash").waitFor();
    await click("外观与配色");
    assert.equal(await p.locator(".paint-item").count(), 40);
    if (width === 1440) {
      await verifyThemes(p);
      await click("恢复默认");
      assert.equal(
        await p.locator(".shell").getAttribute("data-mode"),
        "light",
      );
      assert.equal(
        await p.locator(".shell").getAttribute("data-palette"),
        "claude",
      );
      await p.locator('[data-swatch="client:codex"]').click();
      await click("跟随系统");
      for (const scheme of ["dark", "light"]) {
        await p.emulateMedia({ colorScheme: scheme });
        await p
          .locator(
            '.shell[data-palette="client:codex"][data-mode="' + scheme + '"]',
          )
          .waitFor();
      }
      await click("保存主题");
      await p.reload();
      await p
        .locator('.shell[data-mode=light][data-palette="client:codex"]')
        .waitFor();
      await click("切换到深色");
      await p
        .locator('.shell[data-mode=dark][data-palette="client:codex"]')
        .waitFor();
      await click("外观与配色");
      await click("恢复默认");
      await click("取消");
      assert.equal(
        await p.locator(".shell").getAttribute("data-palette"),
        "client:codex",
      );
      await click("外观与配色");
      await click("恢复默认");
    }
    await click("浅色");
    await p
      .locator(".paint-item")
      .filter({ hasText: "Claude" })
      .first()
      .click();
    assert(
      await p
        .locator(".paint-item .portrait")
        .evaluateAll((rows) =>
          rows.every(
            (n) => n.clientWidth === n.clientHeight && n.clientWidth > 0,
          ),
        ),
    );
    await grab("theme");
    await fits("theme");
    await click("保存主题");
    await p.reload();
    await p.locator(".shell[data-mode=light] .start-page").waitFor();
    assert.equal(
      await p.locator(".flow-choice[aria-pressed=true] strong").textContent(),
      "实验笔记",
    );
    await p.getByText("主控 · GLM 5.3 Flash").waitFor();
    await fits("light");
    await grab("light");
    await p.getByLabel("项目目标").fill("请处理本次实验");
    await click("生成计划");
    await p.getByRole("button", { name: "授权并规划" }).waitFor();
    await click("取消");
    await click("展开或收起 海风小站");
    assert.equal(await p.locator(".project-room").count(), 0);
    await click("展开或收起 海风小站");
    await click("新任务 海风小站");
    assert.equal(await p.getByLabel("项目目标").inputValue(), "");
    await click("草稿 · 请处理本次实验");
    assert.equal(await p.getByLabel("项目目标").inputValue(), "请处理本次实验");
    await p.reload();
    await p.locator(".shell[data-mode=light] .start-page").waitFor();
    assert.equal(await p.getByLabel("项目目标").inputValue(), "");
    await click("草稿 · 请处理本次实验");
    assert.equal(await p.getByLabel("项目目标").inputValue(), "请处理本次实验");
    await click("新建协作");
    await p.locator(".intro").waitFor();
    await grab("chat-light");
    await click("配置供应商");
    await p.getByRole("dialog").waitFor();
    await grab("models-light");
    await p.close();
    console.log(
      "PASS",
      width,
      "folders, six templates, custom editor, per-member/module permissions, scheduling, 40 theme choices, persistence, overflow",
    );
  }
  assert.deepEqual(errors, []);
} catch (e) {
  if (p && !p.isClosed()) await p.screenshot({ path: shots + "/failed.png" });
  console.error(errors);
  throw e;
} finally {
  await browser.close();
  server.httpServer.close();
}
