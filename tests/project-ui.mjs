import { checkBreaks } from "./composer-keys.mjs";
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";
import { models } from "../src/agents/workbuddy.ts";
import { clientIds, fromMagpie } from "../src/agents/engines.ts";
import { configured, seedProfile } from "./sample-pool.mjs";
import {
  presets,
  getSpec,
  initialConfig,
  member,
  restoreProject,
  DEFAULT_AGENT_RESPONSE_LIMIT,
  MIN_AGENT_RESPONSE_LIMIT,
  MAX_AGENT_RESPONSE_LIMIT,
  normalizeAgentResponseLimit,
  workflowCatalog,
  workflowForRoom,
  restoreWorkflow,
} from "../src/agents/projects/schema.ts";
const titles = [
  "程序开发",
  "程序测试",
  "游戏开发",
  "游戏测试",
  "HTML 网页制作",
  "HTML 游戏制作",
  "HTML 视频制作",
  "论文编写",
  "PPT 制作",
  "通用协作",
];
const mainSource = readFileSync("src/agents/main.tsx", "utf8");
const appSource = readFileSync("src/App.tsx", "utf8");
const workspaceSource = readFileSync("src/agents/projects/Workspace.tsx", "utf8");
const runPanelSource = readFileSync("src/agents/projects/RunPanel.tsx", "utf8");
const editorSource = readFileSync("src/agents/projects/Editors.tsx", "utf8");
const themeSource = readFileSync("src/agents/projects/Theme.tsx", "utf8");
const projectCssSource = readFileSync("src/agents/projects/project.css", "utf8");
const portraitSource = readFileSync("src/agents/Portrait.tsx", "utf8");
const schemaSource = readFileSync("src/agents/projects/schema.ts", "utf8");
const roundtablePickerSource = readFileSync("src/components/RoundtableModelPicker.tsx", "utf8");
const collaborationTypesSource = readFileSync("src-tauri/src/collaboration/types.rs", "utf8");
const collaborationDispatchSource = readFileSync("src-tauri/src/collaboration/dispatch.rs", "utf8");
const collaborationWorkerSource = readFileSync("src-tauri/src/collaboration/worker.rs", "utf8");
assert.match(mainSource, /useState<Record<string, ThreadRuntime>>/);
assert.match(mainSource, /abortByThread/);
assert.match(mainSource, /abortByThread\.current\.set\(threadId, control\)/);
assert.doesNotMatch(mainSource, /const abort = useRef/);
assert.doesNotMatch(mainSource, /const \[status, setStatus\]/);
assert.match(mainSource, /FolderList[\s\S]*disabled=\{false\}/);
assert.match(mainSource, /change\(update: \(t: Thread\) => Thread, id = thread\.id\)/);
// A first message starts immediately. Safety confirmations remain available
// for destructive actions, but the initial chat/project send has no gate.
assert.doesNotMatch(mainSource, /sendConfirm/);
assert.doesNotMatch(workspaceSource, /确认本轮模型与资料范围/);
assert.match(workspaceSource, /onClick=\{\(\) => void begin\(\)\}/);
// Reply expansion is persisted per room and stable message id, so collapsing
// one conversation cannot change another conversation's state.
assert.match(mainSource, /expandedReplies\[thread\.id\]/);
assert.match(mainSource, /agentschat\.reply-expansion\.1/);
// Failed provider or scheduler requests retain the original text and expose a
// retry path instead of silently clearing the composer.
assert.match(mainSource, /retryText/);
assert.match(mainSource, /重试上一条/);
// Project append records carry an id and an explicit terminal state.
assert.match(runPanelSource, /messageId\?: string/);
assert.match(runPanelSource, /appendMessages/);
assert.match(runPanelSource, /已停止，可重试/);
assert.match(runPanelSource, /flow_status/);
assert.doesNotMatch(runPanelSource, /if \(!record \|\| record\.status === "applied"/);
assert.match(mainSource, /mergeAppendMessages\(current\.view\.appendMessages, updated\.appendMessages, nextView\.appendMessages\)/);
assert.match(mainSource, /mergeAppendMessages\(t\.job\.view\.appendMessages, view\.appendMessages\)/);
assert.match(editorSource, /答复上限（字符）/);
assert.match(editorSource, /Unicode 字符/);
assert.match(editorSource, /10_000/);
assert.match(editorSource, /type="text"/);
assert.match(editorSource, /onBlur=/);
assert.match(schemaSource, /parseAgentResponseLimitDraft/);
assert.match(schemaSource, /responseLimit/);
assert.match(editorSource, /答复上限（字符）/);
assert.match(collaborationTypesSource, /default_agent_response_limit/);
assert.match(collaborationDispatchSource, /未截断或摘要替代/);
assert.match(collaborationWorkerSource, /Unicode 字符/);
assert.match(mainSource, /agentschat\.completion-unread\.1/);
assert.match(mainSource, /agent-activity-spinner/);
assert.match(mainSource, /markCompletionRead\(id\)/);
assert.match(roundtablePickerSource, /reasoningLocked/);
assert.match(roundtablePickerSource, /当前模型来源已锁定推理等级/);
assert.match(themeSource, /aria-label="用户名称"/);
assert.match(themeSource, /DEFAULT_USER_NAME/);
assert.match(themeSource, /user-avatar-actions/);
assert.match(themeSource, /对话中显示在右侧[\s\S]*默认使用 AgentsChat 应用图标/);
assert.match(projectCssSource, /\.user-name-hint/);
assert.match(projectCssSource, /\.user-avatar-setting[\s\S]*min-height: 163px/);
assert.match(portraitSource, /label = "用户"/);
assert.match(mainSource, /agentschat\.user-name\.1/);
assert.match(runPanelSource, /userName \|\| "用户"/);
assert.match(mainSource, /className=\{[\s\S]*?"shell"[\s\S]*?onContextMenu=\{\(event\) => event\.preventDefault\(\)\}/);
assert.match(appSource, /className=\{`app-shell session-desk-shell[\s\S]*onContextMenu=\{\(event\) => event\.preventDefault\(\)\}/);
const responseRoute = fromMagpie("direct", models[0], "response-limit-test");
const responseMember = member(responseRoute);
assert.equal(responseMember.responseLimit, DEFAULT_AGENT_RESPONSE_LIMIT);
assert.equal(normalizeAgentResponseLimit(10_000), 10_000);
assert.equal(normalizeAgentResponseLimit(MIN_AGENT_RESPONSE_LIMIT - 1), DEFAULT_AGENT_RESPONSE_LIMIT);
assert.equal(normalizeAgentResponseLimit(MAX_AGENT_RESPONSE_LIMIT + 1), DEFAULT_AGENT_RESPONSE_LIMIT);
const legacyResponseProject = {
  id: "legacy-response-limit",
  name: "旧项目",
  path: "D:/legacy",
  config: { ...initialConfig([responseRoute], "game"), members: [{ ...responseMember, responseLimit: undefined }] },
};
assert.equal(restoreProject(legacyResponseProject).config.members[0].responseLimit, DEFAULT_AGENT_RESPONSE_LIMIT);
assert.deepEqual(
  presets.map((f) => f.title),
  titles,
);
assert.deepEqual(
  workflowCatalog([], ["game", "game", "removed"]).map((f) => f.id),
  ["game", ...presets.filter((f) => f.id !== "game").map((f) => f.id)],
);
const oldOrder = Object.freeze([
  "game",
  "develop",
  "html-game",
  "html-video",
  "paper",
]);
const upgraded = workflowCatalog([], oldOrder).map((f) => f.id);
assert.deepEqual(upgraded.slice(0, 6), [
  "game",
  "develop",
  "html-page",
  "html-game",
  "html-video",
  "paper",
]);
assert.equal(upgraded.length, presets.length);
const manualOrder = [...oldOrder, "html-page"];
assert.deepEqual(
  workflowCatalog([], manualOrder)
    .slice(0, manualOrder.length)
    .map((f) => f.id),
  manualOrder,
);
const retired = { config: initialConfig([], "inspect"), path: "D:/older" };
assert.deepEqual(
  workflowCatalog([], ["inspect", ...oldOrder]).map((flow) => flow.id),
  upgraded,
);
const legacyDraft = restoreWorkflow(retired, presets, { id: "historic" });
assert.equal(legacyDraft.id, "saved-historic");
assert.deepEqual(
  legacyDraft.stages.map((s) => s.kind),
  ["analysis", "analysis", "summary"],
);
assert.equal(
  legacyDraft.stages.every((s) => s.access === "read"),
  true,
);
const prior = structuredClone(presets[1]);
const project = { config: initialConfig([], "game"), path: "D:/old" };
assert.equal(restoreWorkflow(project, presets, { id: "draft" }).id, "game");
assert.equal(
  restoreWorkflow(project, presets, {
    id: "old",
    job: { spec: getSpec(project, prior, "example") },
  }).id,
  prior.id,
);
prior.stages[0].title = "以往用例";
assert.equal(workflowForRoom(prior, presets, "old").id, "saved-old");
assert.equal(workflowForRoom(prior, [], "old").stages[0].title, "以往用例");
for (const flow of presets) {
  const spec = getSpec(
    { config: initialConfig([], flow.id), path: "D:/sample" },
    flow,
    "目标",
  );
  assert.equal(spec.title, flow.title);
  assert.equal(spec.permission, "read");
  assert.equal(spec.test, "static");
  if (["program-test", "game-test"].includes(flow.id)) {
    assert.equal(spec.reportOnFailure, true);
    assert.equal(spec.repair, false);
    assert.deepEqual(
      spec.stages.map((s) => s.kind),
      ["analysis", "test", "analysis", "summary"],
    );
    assert(
      !getSpec(
        { config: initialConfig([], flow.id), path: "D:/sample" },
        { ...flow, stages: [...presets[0].stages] },
        "",
      ).reportOnFailure,
    );
  } else assert(!spec.reportOnFailure);
}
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
    const contextMenuAllowed = await p.evaluate(() => {
      const target = document.querySelector(".shell") ?? document.body;
      return target.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }),
      );
    });
    assert.equal(contextMenuAllowed, false, "Blank workspace must suppress the native context menu");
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
    const checkWorkflows = async (extras = [], checkVisible = false) => {
      assert.deepEqual(
        await p.locator(".flow-choice strong").allTextContents(),
        [...titles, ...extras],
      );
      const layout = await p.locator(".flow-choice").evaluateAll((nodes) =>
        nodes.map((n) => {
          const { top, bottom, width, height } = n.getBoundingClientRect();
          const label = n.querySelector("strong");
          const panel = n
            .closest(".feed,.project-scroll")
            .getBoundingClientRect();
          return {
            top,
            width,
            height,
            clipped: label.scrollWidth > label.clientWidth + 1,
            visible: top >= panel.top - 1 && bottom <= panel.bottom + 1,
          };
        }),
      );
      if (checkVisible)
        assert(
          layout.slice(0, titles.length).every((r) => r.visible),
          width + " " + JSON.stringify(layout),
        );
      assert(
        layout.every(
          (item) =>
            Math.abs(item.width - layout[0].width) < 1 &&
            Math.abs(item.height - layout[0].height) < 1,
        ),
        "Every workflow card has equal dimensions at " +
          width +
          ": " +
          JSON.stringify(layout),
      );
      assert(
        layout.slice(0, titles.length).every((item) => !item.clipped),
        "A built-in title was truncated at " +
          width +
          ": " +
          JSON.stringify(layout),
      );
      for (const first of [0, 2, 4, 6, 8])
        assert.equal(
          layout[first].top,
          layout[first + 1].top,
          "Related choices should share a row",
        );
    };
    await checkWorkflows([], true);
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
    await checkWorkflows([], true);
    await grab("overview");
    await fits("overview");
    for (const f of presets) {
      await p.locator(".flow-choice." + f.id).click();
      if (f.id.includes("-")) {
        const goal = p.getByLabel("项目目标");
        await p.getByTitle("填入示例任务").click();
        assert.match(
          await goal.inputValue(),
          f.id.startsWith("html-") ? /index\.html/ : /检查|核对/,
        );
        if (f.id === "html-page") {
          assert.match(await goal.inputValue(), /海风书屋/);
          assert.deepEqual(
            await p.locator(".flow-path span").allTextContents(),
            [
              "主控规划",
              "规划页面",
              "实现网页",
              "运行检查",
              "交互审查",
              "交付网页",
            ],
          );
          const pathBox = await p.locator(".flow-path").boundingBox();
          const inputBox = await p.getByLabel("项目目标").boundingBox();
          assert(
            pathBox.y + pathBox.height + 12 < inputBox.y,
            "Workflow stages should stay above the input at " + width,
          );
          await grab("web");
        }
        await goal.fill("");
        if (f.reportOnFailure)
          assert.match(
            await p.locator(".compose-project footer").innerText(),
            /静态检查/,
          );
      }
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
    const goalBox = p.getByLabel("项目目标");
    await checkBreaks(goalBox);
    await goalBox.fill("请处理本次实验");
    await goalBox.press("Enter");
    // Project submission starts immediately. The native planning command is
    // intentionally not mocked in this browser-only harness, so assert that
    // the error remains visible instead of expecting the removed confirmation
    // sheet.
    await p.locator(".project-error[role=alert]").waitFor();
    await click("展开或收起 海风小站");
    const projectFolder = p
      .locator(".project-folder")
      .filter({
        has: p.getByRole("button", { name: "展开或收起 海风小站" }),
      });
    assert.equal(await projectFolder.locator(".project-room").count(), 0);
    await click("展开或收起 海风小站");
    await click("新任务 海风小站");
    await checkWorkflows(["实验笔记"]);
    const current = () =>
      p.locator(".flow-choice[aria-pressed=true] strong").innerText();
    const projectFlows = () =>
      p.evaluate(
        () =>
          JSON.parse(localStorage.getItem("agentschat.projects.1"))[0].config
            .flowId,
      );
    assert.equal(await current(), "程序开发");
    const sidebar = p.getByLabel("会话工作流 海风小站");
    await sidebar.selectOption("html-page");
    assert.equal(await current(), "HTML 网页制作");
    await p.reload();
    await p.locator(".start-page").waitFor();
    assert.equal(await current(), "HTML 网页制作");
    assert.equal(await projectFlows(), "develop");
    await sidebar.selectOption("program-test");
    assert.equal(await current(), "程序测试");
    if (!(await p.locator(".project-aside").isVisible()))
      await click("切换模型池");
    const activeFlow = p.getByLabel("当前任务工作流");
    assert.equal(await activeFlow.inputValue(), "program-test");
    await activeFlow.selectOption("game-test");
    assert.equal(await current(), "游戏测试");
    assert.equal(await sidebar.inputValue(), "game-test");
    if (width < 1080) await p.locator(".project-aside .close").click();
    await click("文件夹选项 海风小站");
    const folderDefault = p.getByLabel("默认工作流 海风小站");
    assert.equal(await folderDefault.inputValue(), "develop");
    await folderDefault.selectOption("html-game");
    assert.equal(await current(), "游戏测试");
    await grab("room-flow");
    await click("文件夹选项 海风小站");
    assert.equal(await p.getByLabel("项目目标").inputValue(), "");
    assert.equal(await projectFlows(), "html-game");
    await click("草稿 · 请处理本次实验");
    assert.equal(await current(), "实验笔记");
    assert.equal(await p.getByLabel("项目目标").inputValue(), "请处理本次实验");
    await p.reload();
    await p.locator(".shell[data-mode=light] .start-page").waitFor();
    assert.equal(await p.getByLabel("项目目标").inputValue(), "请处理本次实验");
    assert.equal(await current(), "实验笔记");
    await p.getByTitle("新项目任务 · 游戏测试", { exact: true }).click();
    assert.equal(await p.getByLabel("项目目标").inputValue(), "");
    assert.equal(await current(), "游戏测试");
    await click("新任务 海风小站");
    assert.equal(await current(), "HTML 游戏制作");
    assert.equal(await projectFolder.locator(".project-room").count(), 3);
    await click("草稿 · 请处理本次实验");
    assert.equal(await current(), "实验笔记");
    assert.equal(await p.getByLabel("项目目标").inputValue(), "请处理本次实验");
    await click("新建协作");
    await p.locator(".intro").waitFor();
    await checkWorkflows(["实验笔记"]);
    await grab("chat-light");
    for (const title of [
      "程序测试",
      "游戏测试",
      "HTML 网页制作",
      "HTML 游戏制作",
      "HTML 视频制作",
      "实验笔记",
    ]) {
      await p
        .locator(".start-project .flow-choice")
        .filter({ hasText: title })
        .click();
      await p
        .getByRole("dialog")
        .getByText("为「" + title + "」选择项目", { exact: true })
        .waitFor();
      await p.locator(".path-choice").first().click();
      await p.locator(".start-page").waitFor();
      assert.equal(
        await p.locator(".flow-choice[aria-pressed=true] strong").textContent(),
        title,
      );
      assert.equal(await projectFlows(), "html-game");
      await click("新建协作");
    }
    await click("工作流排序");
    const order = p.locator(".workflow-order .order-grip");
    await order.first().dragTo(order.nth(2));
    const sorted = () =>
      p.locator(".workflow-order .order-row b").allTextContents();
    assert.deepEqual((await sorted()).slice(0, 3), [
      "程序测试",
      "游戏开发",
      "程序开发",
    ]);
    await order.last().press("Home");
    await click("取消");
    await checkWorkflows(["实验笔记"]);
    await click("工作流排序");
    await order.last().press("Home");
    await grab("order");
    await click("保存排序");
    const firstTitle = () =>
      p.locator(".flow-choice strong").first().innerText();
    assert.equal(await firstTitle(), "实验笔记");
    await click("新任务 海风小站");
    assert.equal(await firstTitle(), "实验笔记");
    assert.equal(await current(), "HTML 游戏制作");
    await p.reload();
    await p.locator(".start-page").waitFor();
    assert.equal(await firstTitle(), "实验笔记");
    await click("工作流排序");
    await click("恢复默认顺序");
    await click("保存排序");
    await checkWorkflows(["实验笔记"]);
    await click("草稿 · 请处理本次实验");
    assert.equal(await current(), "实验笔记");
    const original = await sidebar.inputValue();
    // Update the shared template in a second task. The first uses its saved revision.
    await click("新任务 海风小站");
    await sidebar.selectOption(original);
    await p.getByLabel("项目目标").fill("模板新版草稿");
    await click("编辑工作流");
    await p.getByLabel("阶段名称 5").fill("新成果复核");
    await click("保存工作流");
    const tail = () => p.locator(".flow-path span").last().innerText();
    assert.equal(await tail(), "新成果复核");
    await click("草稿 · 请处理本次实验");
    assert.equal(await tail(), "验收说明");
    assert.match(await sidebar.inputValue(), /^saved-/);
    assert.equal(
      await p.locator(".flow-choice[aria-pressed=true] small").textContent(),
      "会话版本",
    );
    await grab("saved-flow");
    await click("草稿 · 模板新版草稿");
    assert.equal(await sidebar.inputValue(), original);
    await click("编辑工作流");
    await click("删除");
    assert.match(await sidebar.inputValue(), /^saved-/);
    assert.equal(await tail(), "新成果复核");
    assert.equal(await projectFlows(), "html-game");
    await p.reload();
    await p.locator(".start-page").waitFor();
    assert.equal(await current(), "实验笔记");
    assert.equal(await tail(), "新成果复核");
    await click("草稿 · 请处理本次实验");
    assert.equal(await tail(), "验收说明");
    await click("新建协作");
    await checkWorkflows();
    // Emulate an upgrade with a retired default and long user-defined titles.
    const added = Array.from({ length: 5 }, (_, index) => ({
      ...presets[0],
      id: "custom-extra-" + index,
      title: "自定义长标题 " + index + " · 从产品开发到发布后的回访与数据整理",
    }));
    await p.evaluate(
      ({ templates, order }) => {
        const projects = JSON.parse(
          localStorage.getItem("agentschat.projects.1"),
        );
        const rooms = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
        projects[0].config.flowId = "inspect";
        const oldDraft = rooms.find(
          (t) => t.projectId === projects[0].id && !t.job,
        );
        delete oldDraft.workflow;
        localStorage.setItem("agentschat.rooms.2", JSON.stringify(rooms));
        localStorage.setItem("agentschat.projects.1", JSON.stringify(projects));
        localStorage.setItem(
          "agentschat.workflows.1",
          JSON.stringify(templates),
        );
        localStorage.setItem(
          "agentschat.workflow-order.1",
          JSON.stringify(order),
        );
      },
      {
        templates: added,
        order: [
          "inspect",
          ...presets.map((f) => f.id).filter((id) => id !== "html-page"),
        ],
      },
    );
    await p.reload();
    await p.locator(".intro").waitFor();
    const extraTitles = added.map((item) => item.title);
    await checkWorkflows(extraTitles);
    assert.match(
      await p.locator(".flow-choice").last().getAttribute("title"),
      /自定义长标题 4/,
    );
    await p
      .getByTitle(/ · 项目走查$/)
      .first()
      .click();
    assert.equal(await current(), "项目走查");
    assert.equal(await tail(), "主控验收");
    await click("新任务 海风小站");
    assert.equal(await current(), "程序开发");
    await checkWorkflows(extraTitles);
    await p.locator(".flow-choice").last().click();
    assert.equal(await current(), extraTitles.at(-1));
    await click("新建协作");
    await click("配置供应商");
    await p.getByRole("dialog").waitFor();
    await grab("models-light");
    await p.close();
    console.log(
      "PASS",
      width,
      "folders, all ten ordered workflows on both screens, independent saved drafts, sidebar defaults, reorder, custom editor, per-member/module permissions, scheduling, 40 theme choices, persistence, overflow",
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
