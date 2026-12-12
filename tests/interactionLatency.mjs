import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { preview } from "vite";
import { installWorkspace } from "./fixtures/interaction-latency.mjs";

// Run with npm run test:latency on an idle machine. Test a local production build,
// never an HMR server. Record input to a frame after the expected UI change.
// This estimates presentation, it does not measure the monitor's scanout.
const budget = 100;
const output = "output/playwright/interaction-latency";
const sections = [
  "generalSettings", "chatVoice", "git", "worktrees", "notifications",
  "appearance", "companionship", "agentManagement", "bots", "agentDiagnostics",
  "projectManagement", "automation", "quickCommands", "browserControl",
  "roundtableMcp", "skills", "feishuIm", "archivedSessions", "privacy",
];
const samples = [];
const errors = [];
const completions = [];

// Event Timing also sees presentation delays after the animation callbacks.
// Chrome reports durations in 8 ms steps and omits very short interactions.
function observeInput() {
  window.inputTimings = [];
  if (!PerformanceObserver.supportedEntryTypes.includes("event")) return;
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      if (entry.name === "click" || entry.name === "keydown") {
        window.inputTimings.push({ start: entry.startTime, ms: entry.duration, event: entry.name });
      }
    }
  });
  observer.observe({ type: "event", durationThreshold: 16, buffered: true });
}

function prepareMeasurement({ name, selector, absent, event }) {
  window.nextInteraction = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Missing response to " + name + " " + selector)), 6000);
    window.addEventListener(event, input => {
      const start = input.timeStamp;
      const visible = () => !!document.querySelector(selector)?.getClientRects().length;
      const measure = () => {
        if (visible() === absent) {
          requestAnimationFrame(measure);
          return;
        }
        const ready = performance.now() - start;
        requestAnimationFrame(() => {
          clearTimeout(timeout);
          if (visible() === absent) return reject(new Error("Transient response to " + name));
          resolve({ name, event, ready, frame: performance.now() - start, start });
        });
      };
      requestAnimationFrame(measure);
    }, { once: true, capture: true });
  });
}

async function scenario(name, task, data, path = data ? "/" : "/?ui-preview=1", initialSelector) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(name + ": " + error.message));
  await page.addInitScript(observeInput);
  const first = samples.length;
  if (data) await page.addInitScript(installWorkspace, data);
  const measure = async (action, control, selector, absent = false, key) => {
    const target = typeof control === "string" ? page.locator(control) : control;
    await page.evaluate(prepareMeasurement, {
      name: name + "/" + action, selector, absent, event: key ? "keydown" : "click",
    });
    if (key) await target.press(key);
    else await target.click();
    const sample = await page.evaluate(() => window.nextInteraction);
    samples.push(sample);
    return sample.start;
  };
  try {
    await page.goto(host + path);
    await page.locator(initialSelector ?? (data ? ".session-item" : ".unified-sidebar-settings-button")).first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await task(page, measure);
    if (data) assert.deepEqual(await page.evaluate(() => [...window.unknownCommands]), [], "Unknown fixture IPC");
  } catch (error) {
    errors.push(name + ": " + error.stack);
    await page.screenshot({ path: output + "/" + name + "-error.png" });
  } finally {
    const timings = await page.evaluate(async last => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      // Chrome may report presentation well after the final rAF. Keep the
      // page alive for the observer without adding delays between actions.
      if (last && !window.inputTimings.some(item => Math.abs(item.start - last) < 0.5)) {
        await new Promise(resolve => setTimeout(resolve, 350));
      }
      return window.inputTimings;
    }, samples.length > first ? samples.at(-1).start : undefined);
    for (const sample of samples.slice(first)) {
      sample.presentation = timings.find(item =>
        item.event === sample.event && Math.abs(item.start - sample.start) < 0.5)?.ms;
      sample.ms = Math.max(sample.frame, sample.presentation ?? 0);
    }
    await page.close();
  }
}

async function appearance(page, measure) {
  await measure("settings", ".unified-sidebar-settings-button", ".settings-dialog");
  const nav = page.locator(".settings-nav-item");
  await measure("appearance", nav.nth(5), ".appearance-theme-preview");
  const themes = [
    ["深色", "dark"], ["暖夜黑", "ocean"], ["石墨黑", "purple"],
    ["暖瓷白", "aurora"], ["暖沙", "sand"], ["浅色", "light"],
  ];
  for (const [name, id] of themes) {
    if (await page.locator("html").getAttribute("data-appearance-theme") !== id) {
      await measure("theme." + id, page.getByRole("button", { name, exact: true }),
        'html[data-appearance-theme="' + id + '"]');
    }
  }
  const transparency = page.getByRole("switch", { name: /全局透明模式/ }).locator("..");
  await measure("transparent", transparency, 'html[data-global-transparent="true"]');
  const opacity = page.locator('.appearance-terminal-opacity input[type="range"]');
  await measure("clear", opacity, 'html[style*="--terminal-pane-opacity: 0%"]', false, "Home");
  await measure("opaque", opacity, 'html[style*="--terminal-pane-opacity: 90%"]', false, "End");
  await measure("solid", transparency, 'html[data-global-transparent="false"]');
  await measure("creative", page.getByRole("button", { name: "一键全部创意", exact: true }),
    ".appearance-more-styles-actions button:first-child:disabled");
  await measure("projects", nav.nth(10), ".pm-vinyl-grid");
  await measure("vinyl.select", page.locator(".pm-vinyl-card").nth(1),
    '.pm-vinyl-card:nth-child(2)[aria-pressed=true]', false, "Space");
  await page.locator(".pm-turntable-title").getByText("仓库 1", { exact: true }).waitFor();
  const views = [
    ["精选画廊", "gallery", ".pm-gallery-grid"], ["相纸灵感墙", "pinboard", ".pm-corkboard"],
    ["亮灯工作室", "studio", ".pm-studio-grid"], ["经典列表", "classic", ".project-management-card"],
    ["黑胶唱片架", "vinyl", ".pm-vinyl-grid"],
  ];
  let checks = 0;
  for (const [name, id, selector] of views) {
    await measure("styles", ".pm-style-trigger", ".pm-style-popover");
    await measure("projects." + id, page.getByRole("menuitemradio", { name, exact: true }), selector);
    if (id === "gallery" || id === "pinboard") {
      const colors = await page.locator(".pm-glass-pill").first().evaluate(node => {
        const style = getComputedStyle(node);
        return [style.color, style.backgroundColor];
      });
      assert.equal(colors[0], "rgb(255, 255, 255)");
      assert.notEqual(colors[1], "rgba(0, 0, 0, 0)", "Keep project status readable over custom covers");
    }
    if (id === "gallery") {
      const details = page.getByRole("button", { name: "示例仓库 项目详情", exact: true });
      await measure("gallery.details", details, ".pm-gallery-sheet", false, "Enter");
      await measure("gallery.dismiss", ".pm-sheet-close", ".pm-gallery-sheet", true);
      assert.ok(await details.evaluate(node => node === document.activeElement), "Return focus to the selected project");
    }
    const label = id === "gallery" ? "打开" : id === "pinboard" ? "工作区" : "打开工作区";
    const open = page.locator(".project-management").getByRole("button", { name: label, exact: true }).first();
    await measure("open." + id, open, ".project-management button[aria-busy=true]:disabled");
    await measure("leave." + id, nav.nth(5), ".appearance-theme-preview");
    await page.waitForFunction(total => window.checkedProjects === total, ++checks);
    await measure("return." + id, nav.nth(10), selector);
    assert.equal(await page.locator(".workspace-tab").count(), 1);
  }
  const creativePages = [
    [0, ".general-coffee-layout"], [2, ".git-railway-card"], [3, ".wt-greenhouse-grid"],
    [4, ".noti-mixer-card"], [9, ".agent-sonar-chip"], [11, ".auto-sundial-stage"],
    [13, ".bc-patch-svg"], [14, ".mcp-cartridge"], [17, ".archived-tea-mode"], [18, ".privacy-vault-hero"],
  ];
  for (const [index, selector] of creativePages) {
    await measure("creative." + sections[index], nav.nth(index), selector);
    await settingsActions(page, measure, sections[index]);
  }
  await measure("back", nav.nth(5), ".appearance-theme-preview");
  await measure("reset", page.getByRole("button", { name: "全部恢复默认", exact: true }),
    ".appearance-more-styles-actions button:last-child:disabled");
  await measure("close", ".settings-window-header .dialog-close", ".settings-dialog", true);
}

async function settingsActions(page, measure, section) {
  const button = (name, scope = page) => scope.getByRole("button", { name, exact: true });
  switch (section) {
    case "generalSettings": {
      const sample = page.locator(".general-coffee-sample-tabs button");
      for (const index of [1, 2, 3, 0]) {
        await measure("font." + index, sample.nth(index),
          ".general-coffee-sample-tabs button:nth-child(" + (index + 1) + ")[aria-selected=true]");
      }
      const awake = page.locator(".general-coffee-cup-btn");
      if (await awake.isEnabled()) {
        await measure("sleep", awake, ".general-coffee-cup-btn[aria-pressed=false]");
        await measure("wake", awake, ".general-coffee-cup-btn[aria-pressed=true]");
      }
      break;
    }
    case "git": {
      const controls = page.locator(".git-railway-controls [role=radiogroup]");
      for (const index of [0, 1]) {
        const options = controls.nth(index).locator("button");
        const choice = await options.evaluateAll(nodes => nodes.findIndex(node => node.getAttribute("aria-checked") === "false"));
        assert.ok(choice >= 0);
        await measure("git.option." + index, options.nth(choice),
          ".git-railway-controls .git-railway-control:nth-child(" + (index + 2) + ") button:nth-child(" + (choice + 1) + ")[aria-checked=true]");
      }
      await measure("git.save", button("保存设置"), ".git-settings-saved-inline");
      break;
    }
    case "worktrees":
      await measure("worktree.copy", ".wt-pot-footer .worktree-path-copy", ".wt-pot-footer .worktree-path-copy.copied");
      assert.equal(await page.evaluate(() => window.fixtureCopy), "F:/example/worktrees/sample");
      await measure("worktree.confirm", button("修剪回收"), ".worktree-confirm");
      await measure("worktree.keep", button("取消", page.locator(".worktree-confirm")), ".worktree-confirm", true);
      break;
    case "notifications":
      await measure("notify.allow", ".noti-focus-pill", ".noti-focus-pill[aria-pressed=false]");
      await measure("notify.suppress", ".noti-focus-pill", ".noti-focus-pill[aria-pressed=true]");
      await measure("notifications.history", page.getByRole("tab", { name: "通知历史", exact: true }), ".notification-history-panel");
      break;
    case "agentDiagnostics":
      await measure("target", page.locator(".agent-sonar-chip").nth(1), '.agent-sonar-chip:nth-child(2)[aria-pressed=true]');
      break;
    case "browserControl":
      await measure("disconnect", '[aria-label="拔出 Agent 跳线关闭浏览器控制"]', '[aria-label="插入 Agent 跳线开启浏览器控制"]');
      await measure("connect", '[aria-label="插入 Agent 跳线开启浏览器控制"]', '[aria-label="拔出 Agent 跳线关闭浏览器控制"]', false, "Enter");
      break;
    case "roundtableMcp": {
      const service = page.locator(".mcp-cart-slot").first();
      await measure("mcp.expand", service.locator(".mcp-cart-id"), ".mcp-cart-slot:first-child.is-expanded");
      for (const enabled of [false, true]) {
        await measure("mcp.enabled." + enabled, service.locator(".mcp-cart-rocker"),
          ".mcp-cart-slot:first-child .mcp-cart-rocker[aria-pressed=" + enabled + "]");
      }
      await measure("mcp.test", button("测试连接", service), ".mcp-creative-probe");
      await page.locator(".mcp-creative-probe").getByText(/服务连接正常/).first().waitFor();
      await measure("mcp.menu", service.locator(".mcp-menu summary"), ".mcp-menu[open]");
      await measure("mcp.edit", button("编辑", service.locator(".mcp-menu[open]")), ".mcp-editor");
      await measure("mcp.close", button("取消", page.locator(".mcp-editor")), ".mcp-editor", true);
      await measure("mcp.menu", service.locator(".mcp-menu summary"), ".mcp-menu[open]");
      await measure("mcp.confirm", button("删除", service.locator(".mcp-menu[open]")), ".mcp-creative-delete");
      await measure("mcp.keep", button("取消", service), ".mcp-creative-delete", true);
      assert.equal(await page.locator(".mcp-cart-slot").count(), 6);
      break;
    }
    case "privacy":
      await measure("vault", page.locator(".privacy-vault-lock-btn").nth(1),
        ".privacy-vault-lock-btn:nth-child(2)[aria-selected=true]");
      for (const index of [0, 1]) {
        await measure("policy." + index, page.locator(".privacy-vault-policy-links button").nth(index), ".privacy-explanation");
        await measure("policy.dismiss", button("关闭隐私说明"), ".privacy-explanation", true);
      }
      await measure("data", page.locator(".privacy-vault-drawer button").first(), ".privacy-directory-path");
      await measure("data.dismiss", button("关闭数据目录"), ".privacy-dialog", true);
      break;
  }
}

async function skills(page, measure) {
  await measure("settings", ".unified-sidebar-settings-button", ".settings-dialog");
  await measure("library", page.locator(".settings-nav-item").nth(15), ".skill-library-card");
  await page.getByText("1000 个 Skills", { exact: true }).waitFor();
  const select = ".skill-library-select-all input";
  await measure("selectAll", select, select + ":checked");
  await measure("runtime", '.skill-runtime-tabs button[data-runtime="codex"]',
    '.skill-runtime-tabs button[data-runtime="codex"][aria-pressed=true]');
  await scroll(page, ".skill-distribution-body", true);
  const last = page.locator('.skill-library-card[aria-label="skill-999"]');
  await inViewport(last);
  assert.ok(await last.locator("input").isChecked(), "Select all must include offscreen assets");
  assert.equal(await last.locator(".skill-card-deployment.ok").count(), 2);
  await measure("uncheck", last.locator("input"), '.skill-library-card[aria-label="skill-999"]:not(.selected)');
  await measure("preview.pending", last.locator(".skill-card-title"), ".skill-preview-main h3");
  await inViewport(page.locator(".skill-asset-list button.active").filter({ hasText: "skill-999" }));
  await page.getByText("# skill-999", { exact: true }).waitFor();
  const file = page.locator(".skill-preview-columns aside button").filter({ hasText: "empty.ts" });
  await measure("readEmpty", file, ".skill-preview-columns aside button:nth-child(2).active");
  assert.equal(await page.locator(".skill-preview-code pre").textContent(), "", "An empty file must not display SKILL.md");
  assert.equal(await page.evaluate(() => window.skillReads), 1, "A preview cannot trigger a full distribution scan");
  await measure("return", page.getByRole("tab", { name: "我的", exact: true }), ".skill-library-card");
  await inViewport(last.locator(".skill-card-title"));
  await page.locator(".skill-selection-summary").getByText(/999 个 Skill/).waitFor();
  const input = page.getByRole("searchbox", { name: "搜索 Skill" });
  await input.fill("skill-993");
  await page.getByText("1 / 1000 个 Skills", { exact: true }).waitFor();
  assert.equal(await page.locator(".skill-library-card.selected").count(), 0);
  await measure("tools", ".skill-tools-menu summary", ".skill-tools-menu[open]");
  await measure("updates", page.getByRole("button", { name: "版本更新", exact: true }), ".skill-update-layout article");
  const list = page.locator(".skill-update-layout > aside");
  await list.evaluate(node => node.scrollIntoView({ block: "end" }));
  const update = list.getByText("skill-999", { exact: true });
  await update.scrollIntoViewIfNeeded();
  await inViewport(update);
  await measure("updates.return", page.getByRole("tab", { name: "我的", exact: true }), ".skill-library-grid");
  await measure("market", page.getByRole("tab", { name: "发现", exact: true }), ".skill-market-card");
  assert.ok(await page.getByLabel("更多 Skill 操作", { exact: true }).isVisible(),
    "The market must preserve access to the library tools");
  assert.doesNotMatch(await page.locator(".skill-market-card").first().innerText(), /NaN/);
  const results = page.locator(".skill-market-grid");
  await results.evaluate(node => { node.scrollTop = node.scrollHeight; node.scrollIntoView({ block: "end" }); });
  const lastMarket = results.locator(".skill-market-card").filter({ hasText: "market-599" });
  await lastMarket.scrollIntoViewIfNeeded();
  await inViewport(lastMarket);
  assert.equal(await lastMarket.getByRole("button", { name: "已安装" }).isEnabled(), false);
  const installed = page.getByRole("combobox", { name: "筛选安装状态" });
  assert.ok(await installed.isVisible(), "The installation filter must also be accessible in compact windows");
  await installed.selectOption("installed");
  await lastMarket.waitFor();
  assert.equal(await results.locator(".skill-market-card").count(), 1);
  await measure("market.return", page.getByRole("tab", { name: "我的", exact: true }), ".skill-library-grid");
  await measure("close", ".settings-window-header .dialog-close", ".settings-dialog", true);
}

async function activity(page, measure) {
  await measure("settings", ".unified-sidebar-settings-button", ".settings-dialog");
  const nav = page.locator(".settings-nav-item");
  const style = async (section, label, selector) => {
    await measure(section + ".menu", ".cv-style-trigger", ".cv-style-popover");
    await measure(section + ".style", page.getByRole("menuitemradio", { name: label, exact: true }), selector);
  };
  const visitEnd = async (list, item) => {
    // Some lists have a separate execution history or repository controls below them.
    await page.locator(list).evaluate(node => node.scrollIntoView({ block: "end" }));
    await item.scrollIntoViewIfNeeded();
    await inViewport(item);
    await scroll(page, ".settings-content", false);
  };
  await measure("automations", nav.nth(11), ".automation-card");
  const filters = page.locator(".automation-filters button");
  await measure("attention", filters.nth(4), ".automation-card.execution-unconfirmed");
  assert.equal(await page.locator(".automation-card").count(), 1);
  await measure("all", filters.first(), ".automation-card.execution-completed");
  await visitEnd(".automation-list", page.locator(".automation-card h3").getByText("例行检查 499", { exact: true }));
  await style("automations", "24 小时星盘", ".auto-sundial-mini-btn");
  await measure("focus", ".auto-sundial-mini-btn:nth-child(2)", ".auto-sundial-stage-pill.tone-unconfirmed");
  const review = page.getByRole("button", { name: "已核对原会话", exact: true });
  const confirm = '.automation-state-note[role="group"]';
  await measure("review", review, confirm);
  await measure("cancel", page.locator(confirm).getByText("取消"), confirm, true);
  assert.equal(await page.evaluate(() => window.reviewedRun), undefined);
  await measure("review", review, confirm);
  await measure("acknowledge", page.locator(confirm).getByRole("button", { name: "确认原任务不再执行", exact: true }),
    ".auto-sundial-stage-pill.tone-acknowledged");
  assert.equal(await page.evaluate(() => window.reviewedRun), "run-1-19");
  await visitEnd(".auto-sundial-mini-grid", page.locator(".auto-sundial-mini-btn").filter({ hasText: "例行检查 499" }));
  await measure("worktrees", nav.nth(3), ".worktree-entry");
  await visitEnd(".worktree-entries", page.locator(".worktree-entry-title").filter({ hasText: "独立工作树 299" }));
  await style("worktrees", "温室苗圃", ".wt-pot-card");
  await visitEnd(".wt-greenhouse-grid", page.locator(".wt-pot-card").filter({ hasText: "独立工作树 299" }));
  await measure("mcp", nav.nth(14), ".mcp-service-toggle");
  await visitEnd(".mcp-table", page.locator(".mcp-service-toggle").filter({ hasText: "本地服务 299" }));
  await measure("mcp.expand", page.locator(".mcp-service-toggle").first(), ".mcp-detail");
  await style("mcp", "卡匣工具坞", ".mcp-cart-id");
  await visitEnd(".mcp-cart-list", page.locator(".mcp-cart-id").filter({ hasText: "本地服务 299" }));
  await measure("notification", nav.nth(4), ".notification-unread-count");
  await measure("history", page.getByRole("tab", { name: /通知历史/ }), ".notification-history-list article");
  await visitEnd(".notification-history-list", page.getByText("通知内容 999", { exact: true }));
  await measure("category", page.locator(".notification-history-filters button").nth(1),
    ".notification-history-filters button:nth-child(2)[aria-pressed=true]");
  assert.equal(await page.locator('.notification-history-list article[data-category="task"]').count(), 0);
  await measure("read", page.getByRole("button", { name: "全部已读" }), ".notification-unread-count", true);
  await page.evaluate(() => {
    window.delayHistory = true;
    window.dispatchEvent(new CustomEvent("crewvela:notification-history", { detail: null }));
  });
  await page.waitForFunction(() => !!window.releaseHistory);
  await measure("clear.pending", page.getByRole("button", { name: "清空记录" }),
    ".notification-history-panel[aria-busy=true] header button:disabled");
  await page.locator(".notification-history-empty").waitFor();
  await page.evaluate(() => window.releaseHistory());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator(".notification-history-list article").count(), 0, "A late read cannot undo clear");
  await measure("close", ".settings-window-header .dialog-close", ".settings-dialog", true);
}

async function desktop(page, measure) {
  for (let run = 0; run < 5; ++run) {
    await measure("settings", ".unified-sidebar-settings-button", '[data-settings-section="generalSettings"]');
    const nav = page.locator(".settings-nav-item");
    assert.equal(await nav.count(), sections.length);
    for (let i = 1; i <= sections.length; ++i) {
      const index = i % sections.length;
      await measure("settings." + sections[index], nav.nth(index), '[data-settings-section="' + sections[index] + '"]');
    }
    await measure("settings.close", ".settings-window-header .dialog-close", ".settings-dialog", true);
    await measure("new", ".sidebar-new-session-button", ".unified-new-menu");
    await measure("new.cli", page.getByRole("menuitem", { name: "CLI", exact: true }), '[role="dialog"]');
    await page.keyboard.press("Escape");
    await measure("search", ".sidebar-search-trigger", ".sidebar-search-dialog");
    const tabs = page.locator(".ssm-tabs button");
    assert.equal(await tabs.count(), 7);
    for (const index of [1, 2, 3, 4, 5, 6, 0]) {
      await measure("search." + index, tabs.nth(index), ".ssm-tabs button:nth-child(" + (index + 1) + ")[aria-selected=true]");
    }
    await measure("search.close", ".ssm-close-btn", ".sidebar-search-dialog", true);
    await measure("sidebar.hide", '.unified-sidebar-header button[aria-label="收起侧栏"]', ".workspace-sidebar-expand");
    await measure("sidebar.show", '.workspace-sidebar-expand[aria-label="展开侧栏"]', ".unified-sidebar-settings-button");
    const toggle = page.locator(".workspace-right-sidebar-toggle");
    if (await toggle.getAttribute("aria-pressed") === "true") await toggle.click();
    await measure("panel.show", toggle, ".unified-right-sidebar:not(.is-closed)");
    await measure("panel.hide", toggle, ".unified-right-sidebar:not(.is-closed)", true);
    await measure("tab.add", ".workspace-tab-add", ".workspace-tab:nth-of-type(2).active");
    await measure("tab.switch", page.locator(".workspace-tab-title").first(), ".workspace-tab:first-of-type.active");
    await measure("tab.close", page.locator(".workspace-tab-close").last(), ".workspace-tab-close", true);
  }
}

async function scroll(page, selector, bottom) {
  await page.locator(selector).evaluate((node, end) => { node.scrollTop = end ? node.scrollHeight : 0; }, bottom);
}

async function inViewport(locator) {
  await locator.waitFor();
  assert.ok(await locator.evaluate(node => new Promise(resolve => {
    const observer = new IntersectionObserver(entries => {
      observer.disconnect();
      resolve(entries[0].isIntersecting);
    });
    observer.observe(node);
  })), "Expected the selected result to be visible");
}

async function history(page, measure) {
  const list = page.locator(".session-list");
  const last = /回归场景 1000 ·/;
  await scroll(page, ".session-list", true);
  await inViewport(list.getByText(last));
  await scroll(page, ".session-list", false);
  for (let run = 0; run < 3; ++run) {
    await measure("settings", ".unified-sidebar-settings-button", ".settings-dialog");
    await measure("archived", page.locator(".settings-nav-item").nth(17), ".archived-settings-row");
    const panel = page.locator(".archived-settings-panel");
    await panel.getByText("1000 个会话").waitFor();
    if (!run) {
      await scroll(page, ".settings-content", true);
      await inViewport(panel.getByText(last));
      const filter = panel.locator(".archived-settings-search input");
      await filter.fill("回归场景 998 ·");
      await panel.getByText("1 个会话", { exact: true }).waitFor();
      assert.equal(await panel.locator(".archived-settings-row").count(), 1);
      await filter.clear();
      await panel.getByText("1000 个会话").waitFor();
      await checkTeaArchive(page, measure, last);
      await page.getByRole("button", { name: /切换归档会话页面模式/ }).click();
      await measure("classic", page.getByRole("menuitemradio", { name: "经典列表" }), ".archived-settings-row");
    }
    await measure("settings.close", ".settings-window-header .dialog-close", ".settings-dialog", true);
    await measure("search", ".sidebar-search-trigger", ".sidebar-search-dialog");
    if (!run) {
      const tab = page.getByRole("tab", { name: "会话", exact: true });
      await tab.click();
      await page.keyboard.press("ArrowUp");
      const active = page.locator(".ssm-row[data-active=true]");
      await active.getByText(last).waitFor();
      await inViewport(active);
      await page.keyboard.press("ArrowDown");
      await active.getByText(/回归场景 1 ·/).waitFor();
      await inViewport(active);
    }
    await measure("search.close", ".ssm-close-btn", ".sidebar-search-dialog", true);
    await measure("filter", ".session-filter-trigger", ".session-filter-menu");
    await page.keyboard.press("Escape");
    const group = page.locator(".session-project-toggle").first();
    await measure("collapse", group, ".session-project-toggle[aria-expanded=false]");
    await measure("expand", group, ".session-project-toggle[aria-expanded=true]");
  }
  // A slow, superseded directory validation must not replace the new page.
  await measure("project.pending", page.locator(".session-project-open").first(), ".session-project-open[aria-busy=true]:disabled");
  await measure("project.supersede", ".unified-sidebar-settings-button", ".settings-dialog");
  await page.waitForFunction(() => window.checkedProjects === 1);
  assert.ok(await page.locator(".settings-dialog").isVisible());
  assert.equal(await page.locator(".workspace-tab").count(), 1);
  const nav = page.locator(".settings-nav-item");
  await measure("projects", nav.nth(10), ".project-management-card");
  await measure("project.open", page.getByRole("button", { name: "打开工作区", exact: true }).first(),
    ".project-management-card button[aria-busy=true]:disabled");
  await measure("project.leave", nav.nth(5), ".appearance-theme-preview");
  await page.waitForFunction(() => window.checkedProjects === 2);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await page.locator(".appearance-theme-preview").first().isVisible(), "A stale open must not dismiss settings");
  assert.equal(await page.locator(".workspace-tab").count(), 1);
}

async function checkTeaArchive(page, measure, last) {
  await page.getByRole("button", { name: /切换归档会话页面模式/ }).click();
  await measure("tea", page.getByRole("menuitemradio", { name: "岁茶藏罐架" }), ".archived-tea-card");
  await scroll(page, ".settings-content", true);
  const card = page.locator(".archived-tea-card").filter({ hasText: last });
  await inViewport(card);
  await measure("select", card, ".archived-tea-card.selected[aria-pressed=true]");
  await page.locator(".archived-tea-inspect").getByText(last).waitFor();
}

async function groups(page, measure) {
  await measure("settings", ".unified-sidebar-settings-button", ".settings-dialog");
  await measure("projects", page.locator(".settings-nav-item").nth(10), ".project-management-search");
  await measure("archived", page.locator(".settings-nav-item").nth(17), ".archived-settings-row");
  const sorted = ["示例仓库", ...Array.from({ length: 99 }, (_, i) => "仓库 " + (i + 1))].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const lastIndex = Number(sorted.at(-1).split(" ")[1] ?? "0");
  const last = new RegExp("回归场景 " + (901 + lastIndex) + " ·");
  await scroll(page, ".settings-content", true);
  await inViewport(page.locator(".archived-settings-row").filter({ hasText: last }));
  await checkTeaArchive(page, measure, last);
  await measure("close", ".settings-window-header .dialog-close", ".settings-dialog", true);
  await scroll(page, ".session-list", true);
  await inViewport(page.locator(".session-list").getByText(/回归场景 1000 ·/));
}

async function recordVoice(page, measure, editor, selector, prefix) {
  if (!/Windows|Macintosh|Mac OS X/i.test(await page.evaluate(() => navigator.userAgent))) {
    console.log("Skipping native voice controls on unsupported platform", prefix);
    return;
  }
  const voice = page.locator(selector);
  const draft = await editor.inputValue();
  for (let i = 0; i < 3; i++) {
    await measure(prefix + ".start", voice, selector + "[data-recording]");
    if (i === 1) {
      await measure(prefix + ".stop", voice, selector + ":disabled");
      await page.evaluate(() => {
        window.capture.resolve("本地转写");
        window.capture = undefined;
      });
      await page.locator(selector + ":enabled").waitFor();
      assert.match(await editor.inputValue(), /本地转写/);
      await editor.fill(draft);
    } else {
      await measure(prefix + ".cancel", editor, selector + "[data-recording]", true, "Escape");
      assert.equal(await editor.inputValue(), draft);
    }
    assert.equal(await page.evaluate(() => !!window.capture), false);
  }
}

async function chat(page, measure) {
  const rows = page.locator(".session-chat-item");
  await measure("open", rows.first(), '.roundtable-turn[data-round-id="history-0-round-149"]');
  await inViewport(page.locator('.roundtable-turn[data-round-id="history-0-round-149"]'));
  const input = page.locator(".roundtable-composer-area textarea").first();
  for (const key of "abcdef") await measure("input", input, ".roundtable-composer-area textarea", false, key);
  assert.equal(await input.inputValue(), "abcdef");
  await recordVoice(page, measure, input, ".roundtable-voice-input", "voice");
  await scroll(page, ".roundtable-transcript", false);
  await inViewport(page.locator('.roundtable-turn[data-round-id="history-0-round-0"]'));
  const search = page.locator(".roundtable-message-search input");
  await search.fill("第 73 轮需求");
  await inViewport(page.locator('.roundtable-turn[data-search-result=true][data-round-id="history-0-round-73"]'));
  await search.clear();
  await measure("settings", ".unified-sidebar-settings-button", ".settings-dialog");
  await measure("settings.close", ".settings-window-header .dialog-close", ".settings-dialog", true);
  await measure("switch", rows.nth(1), '.roundtable-turn[data-round-id="history-1-round-149"]');
  assert.equal(await page.locator('.roundtable-turn[data-round-id^="history-0-"]').count(), 0);
  await measure("new", ".sidebar-new-session-button", ".unified-new-menu");
  await measure("bots", page.getByRole("menuitem", { name: "Bot", exact: true }), ".bots-workspace");
  await page.keyboard.press("Escape");
  const bots = page.locator(".bot-list-row");
  await measure("bot.open", bots.filter({ hasText: "第一位" }), "#bot-message-bot0-149");
  await inViewport(page.locator("#bot-message-bot0-149"));
  const editor = page.locator(".bots-workspace textarea").first();
  for (const key of "xyz") await measure("bot.input", editor, ".bots-workspace textarea", false, key);
  assert.equal(await editor.inputValue(), "xyz");
  await recordVoice(page, measure, editor, ".bots-composer-voice", "bot.voice");
  await scroll(page, ".bots-timeline", false);
  await inViewport(page.locator("#bot-message-bot0-0"));
  await measure("bot.switch", bots.filter({ hasText: "第二位" }), "#bot-message-bot1-149");
  await inViewport(page.locator("#bot-message-bot1-149"));
  assert.equal(await page.locator("#bot-message-bot0-0").count(), 0);
  const send = page.locator('.bots-workspace button[aria-label="发送"]');
  const finish = index => page.evaluate(async index => {
    window.botActions[index].resolve();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, index);
  await editor.fill("等待确认");
  await measure("bot.send", send, '.bots-workspace button[aria-label="发送"]:disabled');
  await editor.fill("下一条消息");
  await finish(0);
  assert.equal(await editor.inputValue(), "下一条消息", "An older acknowledgement must not erase later typing");
  await send.click();
  await bots.filter({ hasText: "第一位" }).click();
  await editor.fill("另一位 Bot 的草稿");
  assert.ok(await send.isEnabled(), "A pending message must not lock a different conversation");
  await finish(1);
  assert.equal(await editor.inputValue(), "另一位 Bot 的草稿");
  const retry = page.locator("#bot-message-bot0-149").getByRole("button", { name: "重试" });
  await measure("bot.retry", retry, "#bot-message-bot0-149 .bot-action-chip[aria-busy=true]:disabled");
  await retry.evaluate(button => button.click());
  assert.deepEqual(await page.evaluate(() => window.botActions.map(item => item.command)),
    ["send_bot_message", "send_bot_message", "change_bot_run"]);
  await finish(2);
  assert.ok(await retry.isEnabled());
}

async function files(page, measure) {
  const start = await measure("project.pending", page.locator(".session-project-open").first(), ".session-project-open[aria-busy=true]:disabled");
  const completed = await page.waitForFunction(() => document.querySelector(".workspace-tab:nth-of-type(2).active") && performance.now());
  const elapsed = await completed.jsonValue() - start;
  completions.push({ name: "files/project.open", injectedMs: 360, ms: elapsed });
  console.log("Project completion with 360 ms of injected directory I/O, measured separately", elapsed.toFixed(1), "ms");
  assert.equal(await page.evaluate(() => window.checkedProjects), 1);
  const toggle = page.locator(".workspace-right-sidebar-toggle");
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const tree = page.locator(".file-explorer-tree");
  const open = page.getByRole("navigation", { name: "工作区工具" }).getByRole("button", { name: "文件" });
  const first = '.file-tree-row[title="entry0.ts"]';
  await measure("open", open, first);
  await measure("line", first, '.file-preview-code [data-source-line="3"]');
  const checkControls = async selector => {
    const blocked = await page.locator(selector).evaluateAll(buttons => buttons.filter(button => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return !hit || !button.contains(hit);
    }).map(button => button.ariaLabel ?? button.textContent));
    assert.deepEqual(blocked, [], "The file tree must not cover preview actions");
  };
  assert.equal(await page.locator(".file-preview-header-actions button").count(), 4);
  await checkControls(".file-preview-header-actions button");
  await measure("settings", ".unified-sidebar-settings-button", ".settings-dialog");
  await measure("settings.close", ".settings-window-header .dialog-close", ".settings-dialog", true);
  await scroll(page, ".file-explorer-tree", true);
  await inViewport(tree.locator('[title="entry2999.ts"]'));
  await scroll(page, ".file-explorer-tree", false);
  await scroll(page, ".file-preview-code pre", true);
  await inViewport(page.locator('[data-source-line="8000"]'));
  await page.getByPlaceholder("在文件中查找").fill("test7999");
  await page.locator('[data-source-line="8000"].match .keyword').first().waitFor();
  const complete = await page.locator(".file-preview-code pre").evaluate(pre => {
    const selection = window.getSelection();
    selection.selectAllChildren(pre);
    const text = selection.toString();
    selection.removeAllRanges();
    return text === window.sourceText;
  });
  assert.ok(complete, "Selection must match the complete source, including every line break");
  await measure("edit", '[aria-label="编辑文件"]', ".file-preview-editor [role=textbox][contenteditable=true]");
  const editor = page.getByRole("textbox", { name: "编辑 entry0.ts", exact: true });
  const draft = await page.evaluate(() => window.sourceText);
  const readEditor = async () => {
    await editor.press("Control+a");
    return editor.evaluate(node => {
      const clipboardData = new DataTransfer();
      node.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }));
      return clipboardData.getData("text/plain").replace(/\r\n/g, "\n");
    });
  };
  assert.equal(await readEditor() === draft, true, "Select all includes content outside the visible editor");
  assert.equal(draft.split("\n").length, 8000);
  assert.ok(draft.endsWith("应当按需加载完整高亮"));
  await checkControls(".file-preview-edit-bar button");
  await editor.focus();
  await editor.press("Control+End");
  await measure("type", editor, ".file-preview-editor", false, "X");
  assert.equal(await readEditor() === draft + "X", true, "Input at the last line must leave every other line intact");
  await editor.press("Control+z");
  assert.equal(await readEditor() === draft, true, "Undo must recover the entire file");
  const other = '.file-tree-row[title="entry1.ts"]';
  await measure("switchFromEditor", other, '.file-preview-code [data-source-line="1"]');
  await page.locator(".file-preview-code").getByText(/secondFile/).first().waitFor();
  await measure("resumeEditor", first, '.file-preview-editor [role=textbox][contenteditable=true]');
  assert.equal(await readEditor() === draft, true);
  await editor.press("Control+End");
  await editor.press("Y");
  const save = page.locator(".file-preview-edit-bar").getByRole("button", { name: "保存", exact: true });
  await measure("saving", save, '.file-preview-editor [aria-readonly="true"]');
  assert.equal(await editor.isEditable(), false, "Keep submitted text locked until save finishes");
  assert.ok(await page.evaluate(() => {
    const write = window.fileWrites[0];
    write.reject("磁盘内容已更改");
    return write.args.contents === window.sourceText + "Y" && write.args.expectedContents === window.sourceText;
  }));
  await page.getByText("磁盘内容已更改", { exact: true }).waitFor();
  assert.equal(await readEditor() === draft + "Y", true, "Preserve the conflicting draft");
  await editor.press("Control+z");
  assert.equal(await readEditor() === draft, true);
  await measure("cancel", page.locator(".file-preview-edit-bar").getByRole("button", { name: "取消" }), ".file-preview-code");
  await measure("other", '.file-tree-row[title="entry1.ts"]', '.file-tree-row.selected[title="entry1.ts"]');
  await measure("close", '.file-preview-header-actions [aria-label="关闭文件"]', ".file-preview-code", true);
}

async function fontCatalog(page, measure) {
  await measure("settings", ".unified-sidebar-settings-button", "#general-terminal-font:enabled");
  const trigger = page.getByRole("button", { name: "本机字体", exact: true });
  assert.equal(await page.evaluate(() => window.fontReads), 0);
  await measure("open", trigger, ".terminal-font-options button:nth-child(2)");
  const options = page.locator(".terminal-font-options");
  assert.equal(await options.locator("button").count(), 1201);
  const last = options.getByRole("button", { name: "Fixture1199", exact: true });
  await scroll(page, ".terminal-font-options", true);
  await inViewport(last);
  await page.getByRole("searchbox", { name: "搜索本机字体" }).fill("字体1199");
  assert.equal(await options.locator("button").count(), 2);
  await measure("pick", last, ".terminal-font-catalog", true);
  assert.equal(await page.locator("#general-terminal-font").inputValue(), "Fixture1199");
  await measure("reopen", trigger, ".terminal-font-options button:nth-child(2)");
  await measure("dismiss", page.getByRole("searchbox", { name: "搜索本机字体" }), ".terminal-font-catalog", true, "Escape");
  assert.equal(await page.evaluate(() => window.fontReads), 1);
}

async function manyProjects(page, measure) {
  await measure("settings", ".unified-sidebar-settings-button", ".settings-dialog");
  await measure("projects", page.locator(".settings-nav-item").nth(10), ".project-management-card");
  const views = [
    ["精选画廊", "gallery", ".pm-gallery-card"], ["相纸灵感墙", "pinboard", ".pm-photo-card"],
    ["亮灯工作室", "studio", ".pm-studio-block"], ["黑胶唱片架", "vinyl", ".pm-vinyl-card"],
    ["经典列表", "classic", ".project-management-card"],
  ];
  const filter = page.getByRole("searchbox", { name: "搜索项目名或目录" });
  const last = page.getByText("仓库 999", { exact: true });
  for (const [name, id, selector] of views) {
    await measure("menu", ".pm-style-trigger", ".pm-style-popover");
    await measure(id, page.getByRole("menuitemradio", { name, exact: true }), selector);
    const cards = page.locator(selector);
    const container = page.locator(".settings-content");
    await scroll(page, ".settings-content", true);
    await inViewport(cards.filter({ has: last }).first());
    assert.ok(await container.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await scroll(page, ".settings-content", false);
    await filter.fill("仓库 999");
    await inViewport(cards.filter({ has: last }).first());
    assert.equal(await cards.count(), 1);
    await filter.clear();
    await inViewport(cards.filter({ has: page.getByText("示例仓库", { exact: true }) }).first());
  }
  await measure("back", page.locator(".settings-nav-item").nth(5), ".appearance-theme-preview");
}

async function packedSource(page, measure) {
  await page.evaluate(() => {
    window.sourceText = JSON.stringify(Array.from({ length: 50000 }, (_, i) => ({ n: i, ok: true, v: "line" + i })));
  });
  await measure("project", page.locator(".session-project-open").first(), ".workspace-tab:nth-of-type(2).active");
  const toggle = page.locator(".workspace-right-sidebar-toggle");
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const open = page.getByRole("navigation", { name: "工作区工具" }).getByRole("button", { name: "文件" });
  const file = '.file-tree-row[title="entry0.ts"]';
  await measure("open", open, file);
  await measure("preview", file, '.file-preview-code [data-source-line="1"]');
  const pre = page.locator(".file-preview-code pre");
  await pre.locator(".string").filter({ hasText: "line0" }).first().waitFor();
  await pre.evaluate(node => { node.scrollLeft = node.scrollWidth; });
  await inViewport(pre.locator(".string").filter({ hasText: "line49999" }).first());
  assert.ok(await pre.evaluate(node => {
    const selection = window.getSelection();
    selection.selectAllChildren(node);
    const same = selection.toString() === window.sourceText;
    selection.removeAllRanges();
    return same;
  }), "A horizontal selection must retain the full minified source");
  await measure("edit", '[aria-label="编辑文件"]', ".file-preview-editor [role=textbox][contenteditable=true]");
  const editor = page.getByRole("textbox", { name: "编辑 entry0.ts", exact: true });
  await editor.press("Control+End");
  await measure("key", editor, ".file-preview-edit-bar .dirty", false, "X");
  const save = page.locator(".file-preview-edit-bar").getByRole("button", { name: "保存", exact: true });
  await measure("save", save, '.file-preview-editor [aria-readonly="true"]');
  assert.ok(await page.evaluate(() => {
    const { args, resolve } = window.fileWrites[0];
    const exact = args.expectedContents === window.sourceText && args.contents === window.sourceText + "X";
    window.sourceText = args.contents;
    resolve(window.sourceText.length);
    return exact;
  }), "Editing the end of a long line must preserve the entire prefix");
  await pre.waitFor();
}

async function git(page, measure) {
  await measure("project", page.locator(".session-project-open").first(), ".workspace-tab:nth-of-type(2).active");
  const toggle = page.locator(".workspace-right-sidebar-toggle");
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const start = page.getByRole("navigation", { name: "工作区工具" });
  await measure("changes", start.getByRole("button", { name: "改动" }), ".workspace-changed-files button[aria-pressed=true]");
  const changes = page.locator(".workspace-tool-changes");
  await changes.locator("pre [data-line=added]").first().waitFor({ state: "attached" });
  await scroll(page, ".workspace-changed-files", true);
  await inViewport(changes.getByRole("button", { name: /changed-1999\.ts/ }));
  await scroll(page, ".workspace-changed-files", false);
  await scroll(page, ".workspace-tool-changes pre", true);
  await inViewport(changes.locator('pre [data-line="added"]').filter({ hasText: /row9999 / }));
  await scroll(page, ".workspace-tool-changes pre", false);
  await measure("second", changes.locator(".workspace-changed-files button").nth(1), ".workspace-changed-files button:nth-child(2)[aria-pressed=true]");
  await changes.locator("pre code > span").first().filter({ hasText: /changed-1\.ts/ }).waitFor();
  await page.getByRole("tab", { name: "开始", exact: true }).click();
  await measure("sidebar", start.getByRole("button", { name: "Git" }), ".git-source-sidebar-file");
  const trigger = page.locator(".git-source-sidebar-primary summary");
  await measure("actions", trigger, ".git-source-sidebar-primary details[open]");
  const menu = page.locator(".git-source-sidebar-primary details[open] > div");
  assert.ok(await menu.evaluate(node => {
    const area = node.closest(".git-source-sidebar").getBoundingClientRect();
    const panel = node.getBoundingClientRect();
    return panel.top >= area.top && panel.bottom <= area.bottom && panel.left >= area.left && panel.right <= area.right;
  }), "All Git actions must fit inside the sidebar");
  await measure("actions.close", trigger, ".git-source-sidebar-primary details[open]", true, "Escape");
  assert.ok(await trigger.evaluate(node => document.activeElement === node));
  await page.locator(".git-source-sidebar-limit").getByText(/2000.*500/).waitFor();
  assert.equal(await page.evaluate(() => window.gitReads.diff.length), 2, "Opening the sidebar alone must not fetch a diff");
  const file = page.locator(".git-source-sidebar-file-main").first();
  await measure("diff", file, ".git-source-sidebar-diff-content code.addition");
  const diff = page.locator(".git-source-sidebar-diff-content");
  await scroll(page, ".git-source-sidebar-diff-content", true);
  await inViewport(diff.locator("code.addition").filter({ hasText: /row9999 / }));
  await measure("return", page.getByRole("button", { name: "返回变更列表" }), ".git-source-sidebar-diff", true);
  const reads = await page.evaluate(() => window.gitReads);
  assert.equal(reads.status.length, 2, "Only the two opened tools should request status");
  assert.equal(new Set(reads.status).size, 1, "Do not probe unrelated repositories");
  assert.deepEqual(reads.diff, ["src/changed-0.ts", "src/changed-1.ts", "src/changed-0.ts"]);
  console.log("Git reads", reads.status.length, reads.diff.length);
}

async function sidebarTools(page, measure) {
  const toggle = page.locator(".workspace-right-sidebar-toggle");
  await measure("open", toggle, ".rs-lamp-stage");
  const cord = page.locator(".rs-lamp-cord-hit");
  await measure("light", cord, '.rs-lamp-cord-hit[aria-pressed="true"]');
  await measure("dark", cord, '.rs-lamp-cord-hit[aria-pressed="false"]');
  const stage = page.locator(".rs-lamp-stage");
  await stage.hover({ position: { x: 42, y: 92 } });
  await page.waitForFunction(() => {
    const lamp = document.querySelector(".rs-lamp-stage").getBoundingClientRect();
    const spot = document.querySelector(".rs-lamp-flashlight").getBoundingClientRect();
    return Math.abs(spot.left + spot.width / 2 - lamp.left - 42) < 2
      && Math.abs(spot.top + spot.height / 2 - lamp.top - 92) < 2;
  });
  await measure("menu", ".rs-start-diy-trigger", ".rs-start-diy-settings-link");
  await measure("appearance", ".rs-start-diy-settings-link", ".appearance-more-style-card:last-child button");
  assert.equal(await page.locator(".appearance-theme-preview").count(), 6);
  assert.equal(await page.locator(".appearance-more-style-card").count(), 12);
  await measure("close", ".settings-window-header .dialog-close", ".settings-dialog", true);
}

async function noticeWindow(page, measure) {
  await page.waitForFunction(() => window.readyNotice === 7);
  await measure("view", ".notification-overlay-copy button", '.notification-overlay-copy button[aria-busy="true"]:disabled');
  assert.equal(await page.evaluate(() => window.closedNotice), undefined);
  await page.evaluate(() => window.finishFocus());
  await page.waitForFunction(() => window.closedNotice === 7);
}

async function runtimeOrder(page, measure) {
  const button = name => page.getByRole("button", { name, exact: true });
  await page.locator(".ews-card").hover();
  await measure("cli", button("新建CLI"), '[role=dialog] select');
  await measure("cancel", button("取消"), '[role=dialog]', true);
  await measure("settings", button("设置"), ".settings-dialog");
  await measure("show", button("Runtime"), ".runtime-management-row");
  await measure("move", button("上移 Codex"), '.runtime-management-row[data-runtime-order="codex"] button[aria-label="上移 Codex"]:disabled');
  assert.equal(await page.locator(".runtime-management-row").first().getAttribute("data-runtime-order"), "codex");
  const logos = page.locator(".runtime-management-row img");
  assert.ok(await logos.count() >= 8);
  await logos.evaluateAll(images => Promise.all(images.map(image => image.decode())));
}

const server = await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0, strictPort: true, open: false } });
const host = "http://127.0.0.1:" + server.httpServer.address().port;
let browser;
try {
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await scenario("runtimeOrder", runtimeOrder, undefined, "/?ui-preview=1&sessions=empty");
  await scenario("sidebarTools", sidebarTools, { size: 4, delay: 0, startStyle: "lamp" });
  await scenario("noticeWindow", noticeWindow, { size: 1, delay: 0 }, "/?view=notification&revision=7", ".notification-overlay-card");
  await scenario("desktop", desktop);
  await scenario("history", history, { size: 1000, delay: 360 });
  await scenario("groups", groups, { size: 1000, projects: 100, delay: 0 });
  await scenario("chat", chat, { size: 14, delay: 0 });
  await scenario("files", files, { size: 10, delay: 360 });
  await scenario("git", git, { size: 10, projects: 25, delay: 0 });
  await scenario("appearance", appearance, { size: 8, projects: 12, delay: 360 });
  await scenario("manyProjects", manyProjects, { size: 1000, projects: 1000, delay: 0 });
  await scenario("packedSource", packedSource, { size: 8, projects: 2, delay: 0 });
  await scenario("fontCatalog", fontCatalog, { size: 8, projects: 2, delay: 0 });
  await scenario("activity", activity, { size: 8, delay: 0, longLists: true });
  await scenario("skills", skills, { size: 8, delay: 240 });
} finally {
  await browser?.close();
  await server.close();
}
const times = samples.map(sample => sample.ms).sort((a, b) => a - b);
const slow = samples.filter(sample => sample.ms > budget);
const summary = {
  count: times.length, p50: times[Math.ceil(times.length * 0.50) - 1], p95: times[Math.ceil(times.length * 0.95) - 1],
  max: times.at(-1), overBudget: slow.length,
};
await writeFile(output + "/measured.json", JSON.stringify({ summary, errors, samples, completions }, null, 2) + "\n");
console.log(summary);
if (slow.length) console.table(slow);
assert.deepEqual(errors, []);
assert.equal(slow.length, 0, "Interaction exceeded " + budget + " ms");
