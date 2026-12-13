import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.CREWVELA_UI_URL ?? "http://127.0.0.1:1460";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${base}/tests/fixtures/roundtable.html?app&theme=dark&feishu-onboarding=saved`);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置", exact: true });
  await settings.getByRole("button", { name: "IM即时通信", exact: true }).click();
  const telegram = settings.getByRole("region", { name: "Telegram", exact: true });
  await settings.getByText("飞书已连接", { exact: true }).waitFor();
  await telegram.getByRole("button", { name: "连接 Telegram", exact: true }).click();
  await telegram.getByLabel("Telegram Bot Token").fill("bad token");
  await telegram.getByRole("button", { name: "验证并保存" }).click();
  await telegram.getByRole("alert").getByText("Telegram Bot Token 无效").waitFor();
  await telegram.getByLabel("Telegram Bot Token").fill("123:fixture-token-only");
  await telegram.getByRole("button", { name: "验证并保存" }).click();
  await telegram.getByText("@crewvela_fixture_bot", { exact: true }).waitFor();
  await telegram.getByText("请先绑定 Telegram 私聊账号。", { exact: true }).waitFor();

  await telegram.getByLabel("私聊回复 Bot").selectOption("bot:reviewer");
  await telegram.getByRole("button", { name: "生成私聊绑定链接" }).click();
  await telegram.getByRole("button", { name: "打开 Telegram 完成绑定" }).click();
  await page.waitForFunction(() => window.roundtableFixture.calls.some(call =>
    call.command === "plugin:opener|open_url" && call.payload.url === "https://t.me/crewvela_fixture_bot?start=fixture"));
  await page.evaluate(() => window.roundtableFixture.acceptTelegramPairing("private"));
  await telegram.getByText("Telegram 测试账号 → 代码审查", { exact: true }).waitFor();

  await telegram.getByLabel("群聊回复 Bot").selectOption("group:release");
  await telegram.getByRole("button", { name: "生成群聊绑定命令" }).click();
  await telegram.getByText("/bind@crewvela_fixture_bot fixture", { exact: true }).waitFor();
  await telegram.getByRole("button", { name: "复制绑定命令" }).click();
  await telegram.getByRole("button", { name: "已复制" }).waitFor();
  await page.evaluate(() => window.roundtableFixture.acceptTelegramPairing("group"));
  await telegram.getByText("Telegram 测试群 → 发布群", { exact: true }).waitFor();
  assert.equal(await telegram.getByText("收发已验证", { exact: true }).count(), 2);
  if (process.env.CREWVELA_TELEGRAM_SCREENSHOT) await page.screenshot({ path: process.env.CREWVELA_TELEGRAM_SCREENSHOT });
  await telegram.getByRole("button", { name: "解除群聊绑定" }).click();
  await telegram.getByRole("button", { name: "生成群聊绑定命令" }).waitFor();
  await telegram.getByText("Telegram 测试账号 → 代码审查", { exact: true }).waitFor();
  await telegram.getByRole("button", { name: "断开 Telegram" }).click();
  await telegram.getByRole("button", { name: "连接 Telegram", exact: true }).waitFor();
  await settings.getByText("飞书已连接", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS: Telegram token validation, both pairing flows, unlinking, and Feishu coexistence");
} finally {
  await browser.close();
}
