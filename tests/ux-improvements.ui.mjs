// End-to-end UI verification for all UX, layout, performance and shortcut improvements.
// Run after npm run build: node tests/ux-improvements.ui.mjs
import assert from "node:assert/strict";
import { preview } from "vite";
import { chromium } from "playwright";
import { seedProfile, direct } from "./sample-pool.mjs";
import { getSpec, initialConfig, presets } from "../src/agents/projects/schema.ts";
import { models } from "../src/agents/workbuddy.ts";

const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = "http://127.0.0.1:" + server.httpServer.address().port;
let browser;

function makeProjectFixture() {
  const workflow = presets.find((f) => f.id === "develop");
  const project = {
    id: "ux-proj",
    name: "体验验证项目",
    path: "C:/synthetic/ux-proj",
    config: initialConfig(direct, workflow.id),
  };
  const spec = getSpec(project, workflow, "验证行级 Diff 与分栏布局", {}, "ux-proj-room");
  const now = Date.now() - 10_000;
  const view = {
    id: "ux-run-1",
    projectId: project.id,
    roomId: "ux-proj-room",
    status: "preview",
    version: 2,
    round: 1,
    stage: 1,
    snapshotId: "snap-ux-1",
    changes: [
      { path: "src/alpha.ts", author: 1, bytes: 320, nature: "modify" },
      { path: "src/beta.ts", author: 1, bytes: 120, nature: "add" },
    ],
    tests: [],
    events: [{ time: now, text: "已生成候选改动" }],
    fileCount: 2,
    started: now,
    ended: 0,
    peak: 1,
    calls: 1,
    message: "待验收",
    summary: "已完成两个文件的候选修改。",
    cells: [
      {
        taskId: "t1",
        model: 1,
        stage: 1,
        state: "done",
        title: "更新 alpha 与 beta",
        access: "write",
        enabled: true,
        reads: [],
        writes: ["src/alpha.ts", "src/beta.ts"],
        after: [],
        started: now,
        ended: now + 1000,
        note: "",
        attempt: 1,
        output: "已更新",
        actual: "已更新",
        goal: "更新示例代码",
        accept: "检查差异",
        why: "测试",
        responses: [
          {
            kind: "reply",
            text: "已修改 `src/alpha.ts` 与 `src/beta.ts`，请验收。",
            time: now + 1000,
            attempt: 1,
            model: direct[0].model,
          },
        ],
      },
    ],
    conversation: [{ time: now, role: "user", text: "请优化两个文件" }],
  };
  return { project, spec, view };
}

try {
  browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : undefined,
  });

  const { project, spec, view } = makeProjectFixture();
  const soloRoom = {
    id: "ux-solo-1",
    mode: "primary",
    lead: "primary",
    title: "代码高亮验证",
    slots: { primary: direct[0] },
    rows: [
      { kind: "user", text: "给我一段 TS 代码和链接" },
      {
        kind: "reply",
        model: "primary",
        text: '请参考 [文档地址](https://example.com/docs)\n\n```ts\n// comment\nconst count = 42;\nconst ok = "yes";\n```',
      },
    ],
  };
  const secondSolo = {
    id: "ux-solo-2",
    mode: "primary",
    lead: "primary",
    title: "第二条会话置顶测试",
    slots: { primary: direct[1] },
    rows: [{ kind: "user", text: "你好" }],
  };
  const projectRoom = {
    id: "ux-proj-room",
    projectId: project.id,
    mode: "team",
    lead: "primary",
    slots: {},
    rows: [],
    job: { spec, view },
  };

  const beforeAlpha = Array.from({ length: 24 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n");
  const afterAlphaLines = beforeAlpha.split("\n");
  afterAlphaLines[1] = "const line2 = 200; // updated";
  afterAlphaLines[21] = "const line22 = 2200; // updated";
  const afterAlpha = afterAlphaLines.join("\n");

  const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
  page.setDefaultTimeout(8000);
  await page.addInitScript(({ models, beforeAlpha, afterAlpha }) => {
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      async invoke(method, args) {
        if (method === "available_agents") return { codex: false };
        if (method === "inspect_magpie") {
          return { base: "http://127.0.0.1:3425/v1", status: "online", models, bindings: {} };
        }
        if (method === "credential_status") return {};
        if (method === "rooms_store_load") return null;
        if (method === "rooms_store_save") return null;
        if (method === "flow_status") return null;
        if (method === "flow_live") return [];
        if (method === "flow_diff") {
          if (args.path === "src/alpha.ts") {
            return { path: "src/alpha.ts", before: beforeAlpha, after: afterAlpha };
          }
          return { path: "src/beta.ts", before: "", after: "export const beta = true;\n" };
        }
        throw new Error("Unexpected IPC: " + method);
      },
    };
  }, { models, beforeAlpha, afterAlpha });

  await seedProfile(page, {
    "agentschat.routes": direct,
    "agentschat.projects.1": [project],
    "agentschat.rooms.2": [soloRoom, secondSolo, projectRoom],
    "agentschat.active-room.1": "ux-solo-1",
    "agentschat.inventory-cache.1": {
      reports: {},
      proxy: { base: "http://127.0.0.1:3425/v1", status: "online", models, bindings: {} },
      checkedAt: "08:00:00",
      savedAt: Date.now(),
    },
  });

  await page.goto(origin);
  await page.locator(".shell").waitFor();

  // 1. Verify compressed WebP portraits load properly.
  const webpOk = await page.locator(".portrait img.face").evaluateAll(async (imgs) => {
    return Promise.all(
      imgs.map(async (img) => {
        await img.decode();
        return img.src.includes(".webp") && img.naturalWidth === 256;
      }),
    );
  });
  assert.ok(webpOk.length > 0 && webpOk.every(Boolean), "All portraits should be 256px WebP");

  // 2. Verify code syntax highlighting and safe link rendering.
  assert.ok(await page.locator(".markdown-code-block .tok-keyword").count() >= 1, "Missing syntax highlight keywords");
  assert.ok(await page.locator(".markdown-code-block .tok-comment").count() >= 1, "Missing syntax highlight comments");
  assert.ok(await page.locator(".markdown-safe-link").count() === 1, "Missing safe link button");

  // 3. Verify conditional context menu (blocked on blank shell, allowed on textarea).
  const blankAllowed = await page.evaluate(() =>
    document.querySelector(".shell").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })),
  );
  const textareaAllowed = await page.evaluate(() =>
    document.querySelector("textarea").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })),
  );
  assert.equal(blankAllowed, false);
  assert.equal(textareaAllowed, true);

  // 4. Verify solo edit-resend & export button.
  await page.locator(".mine-wrap").hover();
  await page.locator(".mine-wrap").getByRole("button", { name: "编辑重发" }).click();
  assert.equal(await page.getByLabel("输入消息").inputValue(), "给我一段 TS 代码和链接");
  assert.ok(await page.getByRole("button", { name: "导出对话" }).isVisible());

  // 5. Verify sidebar search, status filter pills, inline rename & RoomMenu light palette inheritance.
  await page.getByLabel("搜索会话或项目").fill("第二条");
  assert.equal(await page.locator(".standalone-entry").count(), 1);
  await page.getByLabel("搜索会话或项目").fill("");
  assert.equal(await page.locator(".standalone-entry").count(), 2);

  await page.locator('.standalone-entry[data-room="ux-solo-2"] button.project-room').click({ button: "right" });
  const menu = page.getByRole("menu", { name: "会话操作" });
  await menu.waitFor({ state: "visible" });
  const menuScheme = await menu.evaluate((el) => el.style.colorScheme);
  assert.equal(menuScheme, "light", "RoomMenu must inherit light colorScheme");
  await menu.getByRole("menuitem", { name: "置顶会话" }).click();
  assert.equal(await page.locator(".standalone-entry").first().getAttribute("data-room"), "ux-solo-2");

  // Double-click inline rename.
  await page.locator('.standalone-entry[data-room="ux-solo-2"] button.project-room').dblclick();
  const renameInput = page.locator(".room-rename-input");
  await renameInput.fill("已行内重命名");
  await renameInput.press("Enter");
  await page.locator('.standalone-entry[data-room="ux-solo-2"]').getByText("已行内重命名").waitFor();

  // 6. Verify Ctrl+K command palette & Ctrl+B pool toggle.
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "快速跳转与命令" });
  await palette.waitFor({ state: "visible" });
  await palette.getByRole("textbox").fill("体验验证项目");
  await palette.getByRole("option").filter({ hasText: "验证行级 Diff" }).first().click();
  await page.locator(".run-tabs").waitFor();

  // 7. Verify sticky tabs, Chat tab, Split view & line-level DiffPanel navigation.
  const tabPos = await page.locator(".run-tabs").evaluate((el) => getComputedStyle(el).position);
  assert.equal(tabPos, "sticky");
  await page.locator(".run-tabs button").filter({ hasText: "实时对话" }).click();
  assert.equal(await page.locator(".run-tab-content").isVisible(), false);
  await page.locator(".run-tabs button").filter({ hasText: "分栏" }).click();
  await page.locator(".run-tabs button").filter({ hasText: "改动与测试" }).click();
  assert.equal(await page.locator(".board").getAttribute("data-split"), "true");

  await page.locator(".file-line").first().click();
  await page.locator(".diff-view").waitFor();
  assert.ok(await page.locator(".diff-gutter").count() >= 2, "Unified diff must render line-number gutters");
  assert.ok(await page.locator(".diff-gap-toggle").count() >= 1, "Unchanged middle lines must collapse into a gap");
  await page.getByRole("button", { name: "并排对比" }).click();
  assert.ok(await page.locator(".diff-split-grid").first().isVisible());
  await page.getByRole("button", { name: "下一个文件" }).click();
  await page.getByRole("dialog", { name: "src/beta.ts" }).waitFor();
  await page.getByRole("button", { name: "返回" }).click();

  await page.keyboard.press("Control+b");
  assert.equal(await page.locator(".project-aside").count(), 0);
  await page.keyboard.press("Control+b");
  assert.equal(await page.locator(".project-aside").count(), 1);

  console.log("PASS ux-improvements.ui.mjs (WebP, highlight, context menu, inline rename, pin, search, Ctrl+K/B, sticky tabs, split view, line diff)");
} finally {
  await browser?.close();
  server.close();
}
