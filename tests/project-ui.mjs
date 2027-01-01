import { checkBreaks } from "./composer-keys.mjs";
import { verifyProjectPreferences } from "./project-preferences-ui.mjs";
import { verifyQueue } from "./project-queue-ui.mjs";
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";
import { models } from "../src/agents/workbuddy.ts";
import { clientIds, fromClient, fromMagpie } from "../src/agents/engines.ts";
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
  MIN_PROJECT_CONCURRENCY,
  MAX_PROJECT_CONCURRENCY,
  workflowCatalog,
  workflowForRoom,
  restoreWorkflow,
  DEFAULT_PROJECT_REASONING,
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
const mainSource = [
  readFileSync("src/agents/main.tsx", "utf8"),
  readFileSync("src/agents/SoloChatRow.tsx", "utf8"),
].join("\n");
const sessionsSource = readFileSync("src/agents/sessions.ts", "utf8");
const foldersSource = readFileSync("src/agents/projects/Folders.tsx", "utf8");
const appSource = readFileSync("src/App.tsx", "utf8");
const workspaceSource = readFileSync("src/agents/projects/Workspace.tsx", "utf8");
const runPanelSource = [
  readFileSync("src/agents/projects/RunPanel.tsx", "utf8"),
  readFileSync("src/agents/projects/DiffPanel.tsx", "utf8"),
  readFileSync("src/agents/projects/LiveCollaboration.tsx", "utf8"),
].join("\n");
const editorSource = readFileSync("src/agents/projects/Editors.tsx", "utf8");
const briefSource = readFileSync("src/agents/projects/BriefSheet.tsx", "utf8");
const reasoningSource = readFileSync("src/agents/projects/reasoning.ts", "utf8");
const themeSource = readFileSync("src/agents/projects/Theme.tsx", "utf8");
const projectCssSource = readFileSync("src/agents/projects/project.css", "utf8");
const roomCssSource = readFileSync("src/agents/room.css", "utf8");
const markdownBodySource = readFileSync("src/components/MarkdownBody.tsx", "utf8");
const portraitSource = readFileSync("src/agents/Portrait.tsx", "utf8");
const schemaSource = readFileSync("src/agents/projects/schema.ts", "utf8");
const roundtablePickerSource = readFileSync("src/components/RoundtableModelPicker.tsx", "utf8");
const providerRoutesSource = readFileSync("src/agents/Routes.tsx", "utf8");
const collaborationTypesSource = readFileSync("src-tauri/src/collaboration/types.rs", "utf8");
const collaborationDispatchSource = readFileSync("src-tauri/src/collaboration/dispatch.rs", "utf8");
const collaborationWorkerSource = readFileSync("src-tauri/src/collaboration/worker.rs", "utf8");
const collaborationCoreSource = readFileSync("src-tauri/src/collaboration/mod.rs", "utf8");
const agentCoreSource = readFileSync("src-tauri/src/agents/mod.rs", "utf8");
const appEntrySource = readFileSync("src-tauri/src/workbuddy.rs", "utf8");
assert.match(mainSource, /useState<Record<string, ThreadRuntime>>/);
assert.match(mainSource, /abortByThread/);
assert.match(mainSource, /abortByThread\.current\.set\(threadId, control\)/);
assert.doesNotMatch(mainSource, /const abort = useRef/);
assert.doesNotMatch(mainSource, /const \[status, setStatus\]/);
assert.match(mainSource, /FolderList[\s\S]*disabled=\{false\}/);
assert.match(foldersSource, /onClearDefaultRooms/);
assert.match(foldersSource, /清除全部默认项目会话/);
assert.match(foldersSource, /onClearProjectRooms/);
assert.match(foldersSource, /清除所有会话/);
assert.match(foldersSource, /project-show-more/);
assert.match(foldersSource, /function positionProjectMenu/);
assert.match(foldersSource, /createPortal\([\s\S]*role="menu"/);
assert.match(foldersSource, /aria-label=\{mode === "context" \? `项目操作/);
assert.match(mainSource, /requestClearDefaultRooms/);
assert.match(mainSource, /固定项目会话不会受影响/);
assert.match(mainSource, /requestClearProjectRooms/);
assert.match(mainSource, /change\(update: \(t: Thread\) => Thread, id = thread\.id\)/);
// A first message starts immediately. Safety confirmations remain available
// for destructive actions, but the initial chat/project send has no gate.
assert.doesNotMatch(mainSource, /sendConfirm/);
assert.doesNotMatch(workspaceSource, /确认本轮模型与资料范围/);
assert.match(workspaceSource, /onClick=\{\(\) => void begin\(\)\}/);
assert.match(mainSource, /draftProjectId/);
assert.match(mainSource, /commitProjectDraft/);
assert.match(mainSource, /retainProjectThreads\(threads, active\)/);
assert.match(workspaceSource, /onSubmit\?\./);
assert.match(workspaceSource, /starting\.current/);
assert.match(sessionsSource, /export function threadHasProjectContent/);
assert.match(sessionsSource, /export function commitProjectDraft/);
// Reply expansion is persisted per room and stable message id, so collapsing
// one conversation cannot change another conversation's state.
assert.match(mainSource, /expandedReplies\[thread\.id\]/);
assert.match(mainSource, /agentschat\.reply-expansion\.1/);
assert.match(mainSource, /const requestId = crypto\.randomUUID\(\)/);
assert.match(mainSource, /through\(r, messages, requestId, signal, uploads, solo\?\.roomId\)/);
assert.match(readFileSync("src/agents/Routes.tsx", "utf8"), /route_chat", \{\s*route, messages, requestId, roomId,/);
// Failed provider or scheduler requests retain the original text and expose a
// retry path instead of silently clearing the composer.
assert.match(mainSource, /retryText/);
assert.match(mainSource, /重试上一条/);
// verifyQueue exercises IPC ids, terminal states and retry controls in the
// running app. The queue survives panel unmounts and is now owned by App.
assert.match(runPanelSource, /appendMessages/);
assert.match(runPanelSource, /statusPoll\(v\.id\)/);
assert.match(readFileSync("src/agents/projects/statusPoll.ts", "utf8"), /flow_status/);
assert.doesNotMatch(runPanelSource, /if \(!record \|\| record\.status === "applied"/);
// Completed candidates keep a real snapshot-backed diff entry. The UI labels
// candidate versus applied state and refuses to fabricate a history diff when
// the snapshot identity is absent.
assert.match(runPanelSource, /flow_diff/);
assert.match(runPanelSource, /历史候选快照不可用/);
assert.match(runPanelSource, /diff-meta/);
assert.match(runPanelSource, /c\.nature === "delete"/);
assert.match(runPanelSource, /disabled=\{!v\.snapshotId\}/);
assert.match(schemaSource, /"delete"/);
assert.match(mainSource, /mergeAppendMessages\(current\.view\.appendMessages, updated\.appendMessages, nextView\.appendMessages(?:, syntheticAppend)?\)/);
assert.match(mainSource, /updateView\(t\.job, view\)/);
assert.match(readFileSync("src/agents/projects/recovery.ts", "utf8"),
  /mergeAppendMessages\(job\.view\.appendMessages, view\.appendMessages\)/);
assert.match(editorSource, /答复上限（字符）/);
assert.match(editorSource, /Unicode 字符/);
assert.match(editorSource, /10_000/);
assert.match(editorSource, /type="text"/);
assert.match(editorSource, /onBlur=/);
assert.match(editorSource, /思考等级/);
assert.match(editorSource, /removeConfirmation/);
assert.match(briefSource, /revokeConfirmation/);
assert.match(reasoningSource, /cli_session_model_options/);
assert.match(agentCoreSource, /pub async fn cli_session_model_options/);
assert.match(agentCoreSource, /antigravity_reasoning_choices/);
assert.match(appEntrySource, /crate::agents::cli_session_model_options/);
assert.match(workspaceSource, /思考等级/);
assert.match(workspaceSource, /\.locked === true/);
assert.match(editorSource, /className="member-reasoning"/);
assert.match(workspaceSource, /className="seat-reasoning"/);
assert.match(mainSource, /className="solo-reasoning"/);
assert.match(mainSource, /aria-label="单聊思考等级"/);
assert.match(mainSource, /soloReasoningMeta/);
assert.match(reasoningSource, /跟随模型默认/);
assert.match(reasoningSource, /当前模型不支持/);
assert.match(editorSource, /reasoningHint\(meta, m\.route\)/);
assert.match(workspaceSource, /reasoningHint\(meta, m\.route\)/);
assert.doesNotMatch(providerRoutesSource, /推理等级/);
assert.doesNotMatch(editorSource, /顺序组/);
assert.match(editorSource, /MAX_PROJECT_CONCURRENCY/);
assert.match(editorSource, /type="number"/);
assert.match(schemaSource, /parseAgentResponseLimitDraft/);
assert.match(schemaSource, /responseLimit/);
assert.match(editorSource, /答复上限（字符）/);
assert.match(collaborationTypesSource, /default_agent_response_limit/);
assert.match(editorSource, /仅提示模型，超出仍完整接收/);
assert.match(collaborationDispatchSource, /必要时可超出建议值/);
assert.doesNotMatch(collaborationDispatchSource, /chars\(\)\.count\(\) > response_limit/);
assert.match(collaborationDispatchSource, /建议最多 \{response_limit\} 个 Unicode 字符/);
assert.doesNotMatch(collaborationWorkerSource, /summary\.chars\(\)\.count\(\) > response_limit/);
assert.match(collaborationWorkerSource, /宿主内存中的上游候选全文/);
assert.match(collaborationCoreSource, /测试工作流需要在读取清单/);
assert.match(collaborationCoreSource, /local_delivery_failure/);
assert.match(readFileSync("src-tauri/src/collaboration/plan.rs", "utf8"), /forbids_file_io/);
assert.match(mainSource, /agentschat\.completion-unread\.1/);
assert.match(mainSource, /agent-activity-spinner/);
assert.match(mainSource, /threadActivity/);
assert.match(mainSource, /runtimeStates={runtimes}/);
assert.match(mainSource, /markCompletionRead\(id\)/);
assert.match(sessionsSource, /export function sortProjectThreads/);
assert.match(sessionsSource, /export function threadLatestMessageAt/);
assert.match(projectCssSource, /\.room-status-spinner/);
assert.match(projectCssSource, /\.folder-menu\.project-context-menu\s*\{[\s\S]*position: fixed/);
assert.match(projectCssSource, /\.sidebar-resize\s*\{[\s\S]*z-index: var\(--z-dock-max/);
assert.match(mainSource, /projectDeleteConfirmation/);
assert.match(mainSource, /title="移除项目"/);
assert.match(roomCssSource, /\.mine\.rendered-markdown \{ white-space: pre-wrap; \}/);
assert.match(markdownBodySource, /className=\{className\}/);
assert.match(roundtablePickerSource, /reasoningLocked/);
assert.match(roundtablePickerSource, /当前模型来源已锁定推理等级/);
assert.match(themeSource, /aria-label="用户名称"/);
assert.match(themeSource, /DEFAULT_USER_NAME/);
assert.match(themeSource, /user-avatar-actions/);
assert.match(themeSource, /对话中显示在右侧[\s\S]*默认使用 AgentsChat 应用图标/);
assert.match(projectCssSource, /\.user-name-hint/);
assert.match(projectCssSource, /\.user-avatar-setting[\s\S]*min-height: 163px/);
assert.match(projectCssSource, /\.run-actions[\s\S]*bottom: 0;[\s\S]*safe-area-inset-bottom/);
assert.doesNotMatch(projectCssSource, /\.run-actions[\s\S]*bottom: -13px/);
assert.match(portraitSource, /label = "用户"/);
assert.match(mainSource, /agentschat\.user-name\.1/);
assert.match(runPanelSource, /userName \|\| "用户"/);
assert.match(runPanelSource, /const showActivity = live && !ended\(v\)/);
assert.match(runPanelSource, /status:\s*showActivity &&/);
assert.match(runPanelSource, /summaryText && ended\(v\) && !bodyTexts\.has\(summaryText\)/);
assert.match(mainSource, /allowNativeContextMenu/);
assert.match(appSource, /className=\{`app-shell session-desk-shell[\s\S]*onContextMenu=\{\(event\) => event\.preventDefault\(\)\}/);
const responseRoute = fromMagpie("direct", models[0], "response-limit-test");
const responseMember = member(responseRoute);
assert.equal(responseMember.responseLimit, DEFAULT_AGENT_RESPONSE_LIMIT);
assert.equal(responseMember.reasoning, undefined);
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
const schedulingDefaults = initialConfig([responseRoute], "game");
assert.equal(schedulingDefaults.orderMode, "parallel");
assert.equal(schedulingDefaults.parallel, 2);
assert.equal(schedulingDefaults.accountLimit, 2);
assert.equal(MIN_PROJECT_CONCURRENCY, 1);
assert.equal(MAX_PROJECT_CONCURRENCY, 16);
const legacyConcurrency = restoreProject({
  ...legacyResponseProject,
  config: { ...schedulingDefaults, maxRollback: 2, parallel: undefined, accountLimit: undefined },
}).config;
assert.equal(legacyConcurrency.parallel, 2);
assert.equal(legacyConcurrency.accountLimit, 2);
const clampedConcurrency = restoreProject({
  ...legacyResponseProject,
  config: { ...schedulingDefaults, parallel: 0, accountLimit: 99 },
}).config;
assert.equal(clampedConcurrency.parallel, 1);
assert.equal(clampedConcurrency.accountLimit, 16);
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

const shots = process.env.AGENTSCHAT_TEST_SHOTS || ".dev/agent-lab/project-ui";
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
        window.agyModelQueries = [];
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
            if (method === "cli_session_model_options" && args.runtimeKind === "antigravity") {
              const model = String(args.model || "");
              window.agyModelQueries.push(model);
              const values = model.includes("claude-opus-5-5")
                ? ["low", "medium", "high"]
                : ["low", "medium", "high", "xhigh"];
              return {
                supported: true,
                observed: true,
                model: [],
                reasoning: values.map((value) => ({ value, label: value === "xhigh" ? "XHigh" : value[0].toUpperCase() + value.slice(1) })),
                reasoningEditable: true,
                reasoningLocked: false,
              };
            }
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
    const textareaMenuAllowed = await p.evaluate(() => {
      const target = document.querySelector("textarea");
      if (!target) return false;
      return target.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }),
      );
    });
    assert.equal(textareaMenuAllowed, true, "Editable textarea must allow native context menu");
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
    if (width === 1440) {
      const helium = fromClient("antigravity", "gemini-helium-high", "agy-helium-high");
      const opus = fromClient("antigravity", "claude-opus-5-5-high", "agy-opus-high");
      const legacy = {
        ...fromClient("antigravity", "@orchestrator", "legacy-orch"),
        model: "gemini-pro-orchestrator-neon", displayName: "Orchestrator (Neon)", reasoning: "high",
      };
      await p.evaluate(({ helium, opus, legacy }) => {
        const projects = JSON.parse(localStorage.getItem("agentschat.projects.1"));
        const routes = JSON.parse(localStorage.getItem("agentschat.routes"));
        const project = projects[0];
        for (const route of [helium, opus, legacy]) {
          if (!routes.some((item) => item.id === route.id)) routes.push(route);
          if (!project.config.members.some((item) => item.route.id === route.id)) {
            project.config.members.push({
              route,
              label: route.displayName || (route.model.startsWith("gemini") ? "Gemini Helium" : "Claude Opus 5.5"),
              access: "full",
              skill: "通用分析、实现与核对",
              priority: 3,
              responseLimit: 5000,
              reasoning: "high",
            });
          }
        }
        localStorage.setItem("agentschat.routes", JSON.stringify(routes));
        localStorage.setItem("agentschat.projects.1", JSON.stringify(projects));
      }, { helium, opus, legacy });
      await p.reload();
      await p.locator(".start-page").waitFor();
    }
    await click("项目设置");
    await grab("members");
    await fits("members");
    if (width === 1440) {
      const orchestration = p.locator(".participant").filter({ has: p.locator(".member-orchestrator") });
      assert.equal(await orchestration.count(), 1);
      assert.match(await orchestration.innerText(), /编排模式（Orchestrator）/);
      assert.match(await orchestration.locator(".member-orchestrator").innerText(), /主模型.*子模型.*思考等级.*客户端/);
      assert.equal(await orchestration.locator('select[aria-label^="思考等级"]').count(), 0);
      const heliumReasoning = p.locator('.member-reasoning select[aria-label="思考等级 Gemini Helium"]');
      const opusReasoning = p.locator('.member-reasoning select[aria-label="思考等级 Claude Opus 5.5"]');
      await p.waitForFunction(() => {
        const helium = document.querySelector('[aria-label="思考等级 Gemini Helium"]');
        const opus = document.querySelector('[aria-label="思考等级 Claude Opus 5.5"]');
        return helium?.options.length === 4 && opus?.options.length === 3;
      });
      assert.deepEqual(await heliumReasoning.locator("option").evaluateAll((options) => options.map((option) => option.value)), ["low", "medium", "high", "xhigh"]);
      assert.deepEqual(await opusReasoning.locator("option").evaluateAll((options) => options.map((option) => option.value)), ["low", "medium", "high"]);
      assert.match(await p.getByText(/当前模型不支持：XHigh/).last().innerText(), /Max/);
      await heliumReasoning.selectOption("xhigh");
      await click("保存设置");
      const persistedReasoning = await p.evaluate(() => {
        const project = JSON.parse(localStorage.getItem("agentschat.projects.1"))[0];
        return Object.fromEntries(project.config.members.filter((item) => item.route.engine === "antigravity").map((item) => [item.route.id, item.reasoning]));
      });
      assert.equal(persistedReasoning["agy-helium-high"], "xhigh");
      assert.equal(persistedReasoning["legacy-orch"], undefined);
      assert.equal(await p.evaluate(() => window.agyModelQueries.some((id) => id.includes("orchestrator"))), false);
      const seat = p.locator('[data-order-item="legacy-orch"].project-seat');
      assert.match(await seat.locator(".seat-reasoning").innerText(), /主模型.*子模型.*思考等级.*客户端/);
      assert.equal(await seat.locator(".seat-reasoning select").count(), 0);
      await click("项目设置");
      assert.equal(await p.locator('.member-reasoning select[aria-label="思考等级 Gemini Helium"]').inputValue(), "xhigh");
      assert.match(await p.getByText(/当前模型不支持：XHigh/).last().innerText(), /Max/);
    }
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
    const projectConcurrency = p.getByLabel("项目并发上限");
    const accountConcurrency = p.getByLabel("自定义账号并发上限");
    const contextTokens = p.getByLabel("输入上下文 Token 上限");
    assert.equal(await contextTokens.inputValue(), "");
    await contextTokens.fill("0");
    assert.equal(await p.getByRole("button", {name:"保存设置", exact:true}).isDisabled(), true);
    await contextTokens.fill("32768");
    assert.equal(await contextTokens.getAttribute("aria-invalid"), "false");
    await projectConcurrency.fill("");
    assert.equal(await projectConcurrency.inputValue(), "");
    await projectConcurrency.fill("3");
    await accountConcurrency.fill("");
    assert.equal(await accountConcurrency.inputValue(), "");
    await accountConcurrency.fill("4");
    await p.getByLabel("固定模型 运行检查").selectOption("magpie-0");
    await click("保存设置");
    await p.getByText("主控 · GLM 5.3 Flash").waitFor();
    const savedScheduling = await p.evaluate(
      () => JSON.parse(localStorage.getItem("agentschat.projects.1"))[0].config,
    );
    assert.equal(savedScheduling.parallel, 3);
    assert.equal(savedScheduling.accountLimit, 4);
    assert.equal(savedScheduling.contextTokenLimit, 32768);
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
    const projectTop = projectFolder.locator(".folder-top");
    const projectTopBox = await projectTop.boundingBox();
    assert(projectTopBox);
    const firstContextPoint = { x: Math.round(projectTopBox.x + 32), y: Math.round(projectTopBox.y + 14) };
    await p.mouse.click(firstContextPoint.x, firstContextPoint.y, { button: "right" });
    const projectContextMenu = p.getByRole("menu", { name: "项目操作 海风小站" });
    const firstContextBox = await projectContextMenu.boundingBox();
    assert(firstContextBox && Math.abs(firstContextBox.x - firstContextPoint.x) <= 2 && Math.abs(firstContextBox.y - firstContextPoint.y) <= 6, JSON.stringify({ firstContextPoint, firstContextBox }));
    await p.mouse.click(4, 4);
    await projectContextMenu.waitFor({ state: "hidden" });
    if (width >= 1080) {
      const resizeBox = await p.locator(".sidebar-resize.left").boundingBox();
      assert(resizeBox, "left sidebar resize handle is present on the wide layout");
      const overlapPoint = {
        x: Math.round(Math.max(projectTopBox.x + 8, resizeBox.x - 80)),
        y: Math.round(projectTopBox.y + 14),
      };
      await p.mouse.click(overlapPoint.x, overlapPoint.y, { button: "right" });
      await projectContextMenu.waitFor({ state: "visible" });
      const overlapBox = await projectContextMenu.boundingBox();
      assert(overlapBox && resizeBox.x + resizeBox.width / 2 >= overlapBox.x && resizeBox.x + resizeBox.width / 2 <= overlapBox.x + overlapBox.width, JSON.stringify({ resizeBox, overlapBox }));
      const hit = await p.evaluate(({ x, y }) => {
        const element = document.elementFromPoint(x, y);
        return {
          menu: Boolean(element?.closest(".folder-menu.project-context-menu")),
          resize: Boolean(element?.closest(".sidebar-resize")),
        };
      }, { x: Math.round(resizeBox.x + resizeBox.width / 2), y: Math.round(overlapBox.y + 20) });
      assert.deepEqual(hit, { menu: true, resize: false }, JSON.stringify({ resizeBox, overlapBox, hit }));
      await p.mouse.click(4, 4);
      await projectContextMenu.waitFor({ state: "hidden" });
    }
    const secondContextPoint = { x: Math.round(projectTopBox.x + 92), y: Math.round(projectTopBox.y + 20) };
    await p.mouse.click(secondContextPoint.x, secondContextPoint.y, { button: "right" });
    const secondContextBox = await projectContextMenu.boundingBox();
    assert(secondContextBox && Math.abs(secondContextBox.x - secondContextPoint.x) <= 2 && Math.abs(secondContextBox.y - secondContextPoint.y) <= 6, JSON.stringify({ secondContextPoint, secondContextBox }));
    // Keep the second right-click on the project row but outside the currently
    // open menu so the context-menu handler receives the new pointer location.
    const reopenedContextPoint = { x: Math.round(projectTopBox.x + 8), y: Math.round(projectTopBox.y + 26) };
    await p.mouse.click(reopenedContextPoint.x, reopenedContextPoint.y, { button: "right" });
    const reopenedContextBox = await projectContextMenu.boundingBox();
    assert(reopenedContextBox && Math.abs(reopenedContextBox.x - reopenedContextPoint.x) <= 2 && Math.abs(reopenedContextBox.y - reopenedContextPoint.y) <= 6, JSON.stringify({ reopenedContextPoint, reopenedContextBox }));
    await p.mouse.click(4, 4);
    await projectContextMenu.waitFor({ state: "hidden" });
    const firstFailedRoom = await p.evaluate(() => {
      const rooms = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
      return rooms.find((room) => room.projectId);
    });
    assert(firstFailedRoom?.projectId, "first real submission establishes one project task");
    assert.match(firstFailedRoom?.draftError || "", /unexpected|网关|invoke|Tauri/i);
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
    await click("新任务 海风小站");
    assert.equal(await p.getByLabel("项目目标").inputValue(), "");
    assert.equal(await current(), "HTML 游戏制作");
    await click("新任务 海风小站");
    assert.equal(await current(), "HTML 游戏制作");
    assert.equal(await projectFolder.locator(".project-room").count(), 2);
    const draftRooms = await p.evaluate((projectId) =>
      JSON.parse(localStorage.getItem("agentschat.rooms.2"))
        .filter((room) => room.draftProjectId === projectId),
      (await p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.projects.1"))))[0].id,
    );
    assert.equal(draftRooms.length, 1, "multiple unused new-task clicks retain one active draft");

    // Sidebar status and order use persisted task state, including after a reload.
    const statusRoomIds = await p.evaluate(() => {
      const projects = JSON.parse(localStorage.getItem("agentschat.projects.1"));
      const rooms = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
      const projectId = projects[0].id;
      const makeView = (id, status, time) => ({
        id: "view-" + id,
        status,
        message: status,
        cells: [],
        events: [{ time, text: status }],
        changes: [],
        tests: [],
        started: time,
        ended: status === "done" ? time : 0,
        stage: 1,
        peak: 0,
        calls: 0,
        version: 1,
        round: 1,
        fileCount: 0,
        summary: "",
      });
      const makeRoom = (id, status, time) => ({
        id,
        mode: "team",
        lead: "primary",
        slots: {},
        rows: [],
        projectId,
        job: {
          spec: { title: "状态测试", goal: id, members: [], stages: [] },
          view: makeView(id, status, time),
        },
      });
      const entries = [
        ["state-running", "working", 100],
        ["state-waiting", "plan", 200],
        ["state-failed", "failed", 300],
        ["state-stopped", "cancelled", 400],
        ["state-done", "done", 500],
        ["state-tie-a", "done", 600],
        ["state-tie-b", "done", 600],
      ];
      const added = entries.map(([id, status, time]) => makeRoom(id, status, time));
      localStorage.setItem("agentschat.rooms.2", JSON.stringify([...rooms, ...added]));
      return added.map((room) => room.id);
    });
    await p.reload();
    await p.locator(".project-folder").filter({ has: p.getByRole("button", { name: "展开或收起 海风小站" }) }).waitFor();
    const statusFolder = p.locator(".project-folder").filter({ has: p.getByRole("button", { name: "展开或收起 海风小站" }) });
    while (await statusFolder.getByRole("button", { name: /展开显示/ }).count())
      await statusFolder.getByRole("button", { name: /展开显示/ }).click();
    const runningIcon = statusFolder.locator('[data-room="state-running"] .room-status');
    await runningIcon.waitFor();
    assert.equal(await runningIcon.getAttribute("aria-label"), "执行中");
    assert.equal(await runningIcon.locator(".room-status-spinner").count(), 1);
    const angle1 = await runningIcon.locator(".room-status-spinner").evaluate((node) => getComputedStyle(node).transform);
    await new Promise((resolve) => setTimeout(resolve, 140));
    const angle2 = await runningIcon.locator(".room-status-spinner").evaluate((node) => getComputedStyle(node).transform);
    assert.notEqual(angle1, angle2, "running status spinner must advance between frames");
    for (const [id, label] of [["state-waiting", "核对计划"], ["state-failed", "未通过"], ["state-stopped", "已取消"], ["state-done", "已完成"]]) {
      const icon = statusFolder.locator(`[data-room="${id}"] .room-status`);
      assert.equal(await icon.getAttribute("aria-label"), label, id + " should expose readable status");
      assert.equal(await icon.locator(".room-status-spinner").count(), 0, id + " must not spin");
    }
    const statusOrder = await statusFolder.locator(".project-entry").evaluateAll((nodes) => nodes.map((node) => node.dataset.room).filter((id) => id?.startsWith("state-")));
    assert.deepEqual(statusOrder.slice(0, 7), ["state-tie-a", "state-tie-b", "state-done", "state-stopped", "state-failed", "state-waiting", "state-running"], "rooms sort newest first and keep equal timestamps stable");
    const longList = await p.evaluate(() => {
      const rooms = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
      const projectId = JSON.parse(localStorage.getItem("agentschat.projects.1"))[0].id;
      const added = Array.from({ length: 32 }, (_, index) => ({
        id: "state-long-" + index,
        mode: "team",
        lead: "primary",
        slots: {},
        rows: [{ kind: "user", text: "长列表 " + index, time: 700 + index }],
        projectId,
      }));
      localStorage.setItem("agentschat.rooms.2", JSON.stringify([...rooms, ...added]));
      return added.map((room) => room.id);
    });
    await p.reload();
    const longFolder = p.locator(".project-folder").filter({ has: p.getByRole("button", { name: "展开或收起 海风小站" }) });
    while (await longFolder.getByRole("button", { name: /展开显示/ }).count())
      await longFolder.getByRole("button", { name: /展开显示/ }).click();
    await longFolder.locator('[data-room="state-long-31"]').waitFor();
    assert.equal(await longFolder.locator(".project-entry").count() >= 39, true, "long project lists retain all conversations");
    await p.evaluate((ids) => {
      const rooms = JSON.parse(localStorage.getItem("agentschat.rooms.2"));
      localStorage.setItem("agentschat.rooms.2", JSON.stringify(rooms.filter((room) => !ids.includes(room.id))));
    }, [...statusRoomIds, ...longList]);
    await p.reload();
    await p.locator(".start-page").waitFor();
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
    await p.getByRole("dialog", { name: "删除工作流", exact: true }).getByRole("button", { name: "确定删除" }).click();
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
    if (!(await p.locator(".intro").isVisible().catch(() => false)))
      await click("新建协作");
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
  await verifyProjectPreferences(browser, origin, shots);
  await verifyQueue(browser, origin);
  assert.deepEqual(errors, []);
} catch (e) {
  if (p && !p.isClosed()) await p.screenshot({ path: shots + "/failed.png" });
  console.error(errors);
  throw e;
} finally {
  await browser.close();
  server.httpServer.close();
}
