// Exercise a real poll across the first deferred batch while editing history.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.CREWVELA_UI_URL || "http://127.0.0.1:1420";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(new URL("/tests/fixtures/roundtable.html?app&theme=dark&bot-workflows", base).href);
  await page.evaluate(() => {
    const api = window.__TAURI_INTERNALS__;
    const invoke = api.invoke.bind(api);
    window.conversationReads = 0;
    window.messageCount = 16;
    api.invoke = async (command, args) => {
      if (command !== "load_bot_conversation") return invoke(command, args);
      window.conversationReads++;
      return Array.from({ length: window.messageCount }, (_, index) => ({
        id: "remote-" + index,
        text: "原消息 " + index,
        createdAt: 1700000000000 + index * 600000,
        attachments: [], runs: [],
      }));
    };
  });
  await page.locator(".sidebar-new-session-button").click();
  await page.getByRole("menuitem", { name: "Bot", exact: true }).click();
  const bots = page.locator(".bots-workspace");
  await bots.getByRole("button", { name: /发布工作群/ }).first().click();
  const timeline = bots.locator(".bots-timeline");
  await timeline.locator("#bot-message-remote-15").waitFor();
  const distance = () => timeline.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  assert.ok(await distance() <= 1, "opening a group shows its latest message");

  const row = timeline.locator("#bot-message-remote-1");
  await row.locator(".bot-user-message").hover();
  await row.getByRole("button", { name: "编辑", exact: true }).click();
  const draft = row.getByRole("textbox", { name: "编辑", exact: true });
  await draft.fill("修改中，不能被远端更新覆盖");
  await draft.evaluate(node => node.setSelectionRange(1, 4));
  assert.ok(await distance() > 100);
  await page.evaluate(() => { window.messageCount = 17; });
  await timeline.locator("#bot-message-remote-16").waitFor({ state: "attached" });
  assert.equal(await draft.inputValue(), "修改中，不能被远端更新覆盖", "polling cannot reset an inline draft");
  assert.deepEqual(await draft.evaluate(node => [document.activeElement === node, node.selectionStart, node.selectionEnd]), [true, 1, 4]);
  assert.ok(await distance() > 100, "a remote message should not move an editor to the bottom");
  await draft.press("Escape");
  await timeline.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await page.evaluate(() => { window.messageCount = 18; });
  await timeline.locator("#bot-message-remote-17").waitFor({ state: "attached" });
  assert.ok(await distance() <= 1, "scrolling back down resumes following new messages");

  await bots.locator(".bots-title-button").click();
  const dialog = page.getByRole("dialog", { name: "设置", exact: true });
  await dialog.waitFor();
  const reads = await page.evaluate(() => window.conversationReads);
  await page.evaluate(() => { window.messageCount = 19; });
  // Cross a full poll interval while the conversation is obscured by settings.
  await page.waitForTimeout(1400);
  assert.equal(await page.evaluate(() => window.conversationReads), reads);
  await dialog.getByRole("button", { name: "关闭设置", exact: true }).click();
  await timeline.locator("#bot-message-remote-18").waitFor({ state: "attached" });
  assert.ok(await distance() <= 1);
  const setHidden = hidden => page.evaluate(hidden => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new Event("visibilitychange"));
    return window.conversationReads;
  }, hidden);
  const beforeHide = await setHidden(true);
  await page.evaluate(() => { window.messageCount = 20; });
  await page.waitForTimeout(1400);
  assert.equal(await page.evaluate(() => window.conversationReads), beforeHide);
  await setHidden(false);
  await timeline.locator("#bot-message-remote-19").waitFor({ state: "attached" });
  assert.ok(await distance() <= 1);
  assert.deepEqual(errors, []);
  console.log("PASS: bot conversation polling keeps a focused draft and follows only readers at the end");
} finally {
  await browser.close();
}
