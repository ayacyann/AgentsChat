import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.CREWVELA_UI_URL ?? "http://127.0.0.1:1460";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${base}/tests/fixtures/roundtable.html?app&theme=dark&feishu-onboarding=saved&telegram-saved`);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置", exact: true });
  await settings.getByRole("button", { name: "IM即时通信", exact: true }).click();
  const discord = settings.getByRole("region", { name: "Discord", exact: true });
  const telegram = settings.getByRole("region", { name: "Telegram", exact: true });
  await settings.getByText("飞书已连接", { exact: true }).waitFor();
  await telegram.getByText("Telegram 已绑定账号 → 代码审查", { exact: true }).waitFor();
  await discord.getByRole("button", { name: "连接 Discord", exact: true }).click();
  await discord.getByLabel("Discord Bot Token").fill("bad-token");
  await discord.getByRole("button", { name: "验证并保存" }).click();
  await discord.getByRole("alert").getByText("Discord Bot Token 无效").waitFor();
  await discord.getByLabel("Discord Bot Token").fill("fixture.discord.token");
  await discord.getByRole("button", { name: "验证并保存" }).click();
  await discord.getByText("Discord 监听在线", { exact: true }).waitFor();
  await discord.getByRole("button", { name: "邀请机器人加入服务器" }).click();
  await page.waitForFunction(() => window.roundtableFixture.calls.some(call =>
    call.command === "plugin:opener|open_url" && call.payload.url.startsWith("https://discord.com/oauth2/authorize?")));
  await discord.getByText("请先绑定 Discord 私聊账号。", { exact: true }).waitFor();

  await discord.getByLabel("私聊回复 Bot").selectOption("bot:reviewer");
  await discord.getByRole("button", { name: "生成私聊绑定命令" }).click();
  await discord.getByText("!bind fixture-private", { exact: true }).waitFor();
  await discord.getByRole("button", { name: "复制绑定命令" }).click();
  await discord.getByRole("button", { name: "已复制" }).waitFor();
  await page.evaluate(() => window.roundtableFixture.acceptDiscordPairing("private"));
  await discord.getByText("Discord 测试账号 → 代码审查", { exact: true }).waitFor();

  await discord.getByLabel("频道回复 Bot").selectOption("group:release");
  await discord.getByRole("button", { name: "生成频道绑定命令" }).click();
  await discord.getByText("!bind fixture-channel", { exact: true }).waitFor();
  await page.evaluate(() => window.roundtableFixture.acceptDiscordPairing("channel"));
  await discord.getByText("#发布频道 → 发布群", { exact: true }).waitFor();
  assert.equal(await discord.getByText("收发已验证", { exact: true }).count(), 2);
  if (process.env.CREWVELA_DISCORD_SCREENSHOT) {
    await discord.scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.CREWVELA_DISCORD_SCREENSHOT });
  }
  await discord.getByRole("button", { name: "解除频道绑定" }).click();
  await discord.getByRole("button", { name: "生成频道绑定命令" }).waitFor();
  await discord.getByText("Discord 测试账号 → 代码审查", { exact: true }).waitFor();
  await discord.getByRole("button", { name: "断开 Discord" }).click();
  await discord.getByRole("button", { name: "连接 Discord", exact: true }).waitFor();
  await settings.getByText("飞书已连接", { exact: true }).waitFor();
  await telegram.getByText("Telegram 已绑定账号 → 代码审查", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS: Discord token, invite, private and channel pairing, and independent Telegram/Feishu bindings");
} finally {
  await browser.close();
}
