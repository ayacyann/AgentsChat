import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.CREWVELA_UI_URL || "http://127.0.0.1:1420";
const installer = "https://github.com/token-hunter/CrewVela/releases/download/v0.1.2-beta.1/CrewVela-0.1.2-beta.1-windows-x64-setup.exe";
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];

async function openNotice(options) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 780 } });
  page.on("pageerror", error => errors.push(error.message));
  const url = new URL("/tests/fixtures/app-session-async-ui.html?app-update-notice=1", base);
  for (const [key, value] of Object.entries(options)) url.searchParams.set(key, value);
  await page.goto(url.href);
  await page.waitForFunction(() => window.appSessionMock.updateNotice.checks > 0);
  return { page, notice: page.getByRole("region", { name: "CrewVela 更新提醒" }) };
}

function requests(page) {
  return page.evaluate(() => {
    const { opens, downloads, installs } = window.appSessionMock.updateNotice;
    return { opens, downloads, installs };
  });
}

try {
  const manual = await openNotice({ "manual-only": "1" });
  await manual.notice.getByRole("status").getByText("有新版本", { exact: true }).waitFor();
  assert.deepEqual(await requests(manual.page), { opens: [], downloads: [], installs: [] });
  assert.equal(await manual.notice.getByRole("button", { name: "发布页", exact: true }).count(), 0);
  assert.equal(await manual.notice.getByRole("button", { name: "更新", exact: true }).count(), 0);
  assert.equal(await manual.notice.getByText("在浏览器下载安装包后，手动安装更新。", { exact: true }).isVisible(), true);
  await manual.page.evaluate(() => {
    const mock = window.appSessionMock;
    const invoke = mock.invoke.bind(mock);
    mock.invoke = async (command, args) => {
      if (command === "plugin:opener|open_url") {
        await new Promise(resolve => { window.finishOpening = resolve; });
      }
      return invoke(command, args);
    };
  });
  await manual.notice.getByRole("button", { name: "手动下载安装包", exact: true }).click();
  await manual.notice.getByRole("progressbar", { name: "正在打开…" }).waitFor();
  assert.equal(await manual.notice.getByRole("button").count(), 0);
  await manual.page.evaluate(() => window.finishOpening());
  await manual.notice.waitFor({ state: "detached" });
  assert.deepEqual(await requests(manual.page), { opens: [installer], downloads: [], installs: [] });
  await manual.page.close();

  const idle = await openNotice({});
  await idle.page.evaluate(() => { window.appSessionMock.updateNotice.busy = false; });
  await idle.notice.getByRole("button", { name: "更新", exact: true }).click();
  await idle.notice.getByRole("progressbar", { name: "下载中" }).waitFor();
  await idle.page.evaluate(() => window.appSessionMock.updateNotice.finish());
  await idle.notice.getByRole("progressbar", { name: "正在重启安装" }).waitFor();
  assert.deepEqual(await requests(idle.page), { opens: [], downloads: ["0.1.2-beta.1"], installs: ["0.1.2-beta.1"] });
  await idle.page.close();

  const signed = await openNotice({});
  await signed.notice.getByRole("button", { name: "更新", exact: true }).click();
  await signed.notice.getByRole("progressbar", { name: "下载中" }).waitFor();
  await signed.page.evaluate(() => window.appSessionMock.updateNotice.finish());
  await signed.notice.getByRole("button", { name: "重启安装", exact: true }).waitFor();
  assert.deepEqual(await requests(signed.page), { opens: [], downloads: ["0.1.2-beta.1"], installs: ["0.1.2-beta.1"] });
  await signed.page.close();

  const retry = await openNotice({});
  await retry.notice.getByRole("button", { name: "更新", exact: true }).click();
  await retry.notice.getByRole("progressbar", { name: "下载中" }).waitFor();
  await retry.page.evaluate(() => {
    const mock = window.appSessionMock;
    mock.updateNotice.fail = true;
    mock.updateNotice.finish();
    const original = mock.invoke.bind(mock);
    mock.invoke = async (command, args) => {
      if (command === "app_check_update") {
        await new Promise(resolve => { window.finishCheck = resolve; });
      }
      return original(command, args);
    };
  });
  await retry.notice.getByRole("button", { name: "重试", exact: true }).click();
  await retry.notice.getByRole("progressbar", { name: "正在检查 CrewVela 更新…" }).waitFor();
  assert.equal(await retry.notice.getByRole("button").count(), 0, "do not offer another install while rechecking");
  assert.deepEqual((await requests(retry.page)).downloads, ["0.1.2-beta.1"]);
  await retry.page.evaluate(() => window.finishCheck());
  await retry.notice.getByRole("progressbar", { name: "下载中" }).waitFor();
  await retry.page.evaluate(() => window.appSessionMock.updateNotice.finish());
  await retry.notice.getByRole("button", { name: "手动下载安装包" }).click();
  await retry.notice.waitFor({ state: "detached" });
  assert.deepEqual(await requests(retry.page), { opens: [installer], downloads: ["0.1.2-beta.1", "0.1.2-beta.1"], installs: [] });
  await retry.page.close();

  const invalid = await openNotice({ "manual-only": "1", "invalid-installer": "1" });
  await invalid.notice.waitFor({ state: "detached" });
  assert.deepEqual(await requests(invalid.page), { opens: [], downloads: [], installs: [] });
  await invalid.page.close();

  assert.deepEqual(errors, []);
  console.log("PASS: signed updates install automatically, busy updates wait, and manual downloads are labeled separately");
} finally {
  await browser.close();
}
