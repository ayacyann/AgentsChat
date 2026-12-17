import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 850 } });
  page.setDefaultTimeout(20_000);
  page.setDefaultNavigationTimeout(60_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(new URL("/tests/fixtures/roundtable.html?app&theme=dark&reset-radar", process.env.CREWVELA_UI_URL || "http://127.0.0.1:1460").href);
  await page.getByRole("button", { name: "新建", exact: true }).click();
  await page.locator("#sidebar-new-session-menu").getByRole("menuitem", { name: "Bot", exact: true }).click();
  const bots = page.getByRole("region", { name: "Bots 工作台" });
  await bots.getByRole("button", { name: /重置雷达小助理 免费跟踪/ }).click();
  const radar = bots.getByRole("region", { name: "重置雷达订阅" });
  const products = ["Claude Code", "Codex", "Google Antigravity"].map(name =>
    radar.getByRole("checkbox", { name, exact: true }));
  for (const box of products) {
    assert.ok(await box.isChecked());
    await box.uncheck();
  }
  await radar.getByText("已暂停").waitFor();
  await products[1].check();
  await radar.getByRole("checkbox", { name: "新公告同时发送桌面通知" }).uncheck();
  await radar.getByRole("checkbox", { name: "新公告同时发送桌面通知" }).check();
  if (process.env.RADAR_SHOT) await page.screenshot({ path: process.env.RADAR_SHOT + "-settings.png" });
  assert.equal(await bots.getByLabel("工作目录", { exact: true }).inputValue(), "");
  await bots.getByRole("button", { name: "保存并启动雷达", exact: true }).click();
  const composer = bots.getByPlaceholder("查重置公告、历史记录或同步状态…");
  await composer.fill("Codex 历史");
  await composer.press("Enter");
  await bots.getByText(/预计 2026-12-02 08:00/).waitFor();
  await bots.getByRole("button", { name: /查看 X 原帖/ }).click();
  await page.waitForFunction(() => window.roundtableFixture.calls.some(call =>
    call.command === "plugin:opener|open_url" && call.payload.url === "https://x.com/thsottiaux/status/2127647342405054646"));
  assert.deepEqual(await page.evaluate(() => window.roundtableFixture.calls.find(c => c.command === "save_bot_profile").payload.profile.resetRadar),
    { products: ["codex"], desktop: true });
  if (process.env.RADAR_SHOT) await page.screenshot({ path: process.env.RADAR_SHOT + "-chat.png" });
  // Exercise the app's notification path without opening real OS notifications.
  await page.evaluate(() => {
    const ipc = window.__TAURI_INTERNALS__;
    const original = ipc.invoke.bind(ipc);
    localStorage.setItem("crewvela-notification-settings-v1", JSON.stringify({ sound: "none", suppressWhenFocused: false }));
    ipc.invoke = async (command, payload) => {
      if (command === "check_bot_reset_radar") return { changed: true, notices: [
        { id: "reset:test", title: "重置雷达小助理", body: "Codex · 重置预告", url: "https://x.com/thsottiaux/status/2127647342405054646" },
      ] };
      if (command === "notification_history_append" || command === "show_notification_overlay") {
        window.roundtableFixture.calls.push({ command, payload });
        return null;
      }
      return original(command, payload);
    };
    window.dispatchEvent(new Event("crewvela:radar-configured"));
  });
  await page.waitForFunction(() => window.roundtableFixture.calls.some(call =>
    call.command === "notification_history_append" && call.payload.record.id === "reset:test" && call.payload.record.category === "general"));
  if (process.platform === "win32") await page.waitForFunction(() => window.roundtableFixture.calls.some(call =>
    call.command === "show_notification_overlay" && call.payload.title.includes("重置雷达小助理")));
  assert.deepEqual(errors, []);
  console.log("PASS reset radar template, pause, product selection, local chat and source link");
} finally {
  await browser.close();
}
