import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ timezoneId: "Asia/Shanghai", viewport: { width: 1366, height: 850 } });
  page.setDefaultTimeout(12_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const button = (area, name) => area.getByRole("button", { name, exact: true });
  const open = async extra => {
    const url = new URL("/tests/fixtures/roundtable.html?app&theme=dark" + extra, process.env.CREWVELA_UI_URL || "http://127.0.0.1:1460");
    await page.goto(url.href);
    await button(page, "新建").click();
    await page.locator("#sidebar-new-session-menu").getByRole("menuitem", { name: "Bot", exact: true }).click();
  };
  const bots = page.getByRole("region", { name: "Bots 工作台" });
  const sidebar = bots.getByRole("complementary", { name: "Bot 和群聊" });
  const settings = page.getByRole("dialog", { name: "设置", exact: true });
  const name = "重置雷达小助理";

  // A fresh setup must not start polling or advertise a special subscription.
  await open("");
  await bots.getByRole("heading", { name: "创建你的第一个 Bot" }).waitFor();
  assert.equal(await bots.getByText(name, { exact: true }).count(), 0);
  await button(bots,"Bots 设置").click();
  await settings.getByText("暂无 Bot 或群聊。").waitFor();
  assert.equal(await settings.getByText(name, { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => window.roundtableFixture.calls.some(c => /bot_reset_radar/.test(c.command))), false);

  await page.addInitScript(() => localStorage.clear());
  await open("&existing-monitor");
  await sidebar.locator(".bot-list-row").filter({ hasText: name }).click();
  const title = bots.getByRole("heading", { name, exact: true }).getByRole("button");
  const composer = bots.getByRole("textbox", { name: "Bot 消息", exact: true });
  await bots.getByText("旧版公告记录（北京时间）").waitFor();
  await bots.getByRole("button", { name: /查看 X 原帖/ }).click();
  await page.waitForFunction(() => window.roundtableFixture.calls.some(c => c.command === "plugin:opener|open_url" &&
    c.payload.url === "https://x.com/thsottiaux/status/2127647342405054646"));
  assert.equal(await composer.getAttribute("placeholder"), "发消息给重置雷达小助理…");
  for (const [question, reply] of [
    ["hi","你好，想聊些什么？"],
    ["Codex 历史","你想了解哪个版本？"],
    ["改成每 6 小时检查一次","我会先核对当前任务。"],
    ["同步状态","请告诉我需要核对的项目。"],
  ]) {
    await page.evaluate(value => { window.roundtableFixture.nextBotReply = value; }, reply);
    await composer.fill(question);
    await composer.press("Enter");
    await bots.locator(".bot-conversation-run").getByText(reply, { exact: true }).waitFor();
  }
  assert.equal(await bots.locator(".bot-conversation-run").count(), 4);
  assert.equal(await bots.locator(".bot-history-reply").count(), 1);
  await composer.fill("保留这条草稿");
  await title.click();
  assert.equal(await settings.getByRole("region", {name:"重置雷达订阅"}).count(),0);
  const tab = button(settings,"定时任务");
  await tab.click();
  const task = settings.locator(".bot-rt-item");
  await task.getByText("重置雷达监控（每 6 小时）",{exact:true}).waitFor();
  assert.equal(await task.count(),1);
  assert.equal(await settings.getByText("内置重置雷达").count(),0);
  await settings.getByText("1 运行中", {exact:true}).waitFor();
  await task.getByText("每 6 小时",{exact:true}).waitFor();
  await task.getByText("已启用",{exact:true}).waitFor();
  await task.getByText(/下次 .*17:31:02/).waitFor();
  await task.getByText("运行记录 (1)", {exact:true}).click();
  await task.getByText(/手动 · 已派发/).waitFor();
  for (const label of ["试跑","编辑","暂停","删除"]) assert.ok(await button(task,label).isEnabled());
  if (process.env.BOT_ROUTINE_SHOT) await settings.screenshot({path:process.env.BOT_ROUTINE_SHOT});
  await button(task,"试跑").click();
  await task.getByText("运行记录 (2)",{exact:true}).waitFor();
  await button(task,"暂停").click();
  await task.getByText("已暂停",{exact:true}).waitFor();
  await button(task,"启用").click();
  await task.getByText("已启用",{exact:true}).waitFor();
  await button(task,"编辑").click();
  const minutes=settings.getByLabel("间隔（分钟）");
  assert.equal(await minutes.inputValue(),"360");
  await minutes.fill("90");
  await button(settings,"保存任务").click();
  await task.getByText("每 90 分钟",{exact:true}).waitFor();
  await task.getByText("运行记录 (2)",{exact:true}).waitFor();
  page.once("dialog",dialog=>dialog.dismiss());
  await button(task,"删除").click();
  assert.equal(await task.count(),1);
  page.once("dialog",dialog=>dialog.accept());
  await button(task,"删除").click();
  await settings.getByText("暂无定时任务",{exact:true}).waitFor();
  // The previous monitor now also uses the common, directory-aware composer.
  await button(settings,"详情").click();
  await settings.getByLabel("工作目录", {exact:true}).clear();
  await button(settings,"保存 Bot").click();
  await settings.getByText("已保存 Bot", {exact:true}).waitFor();
  await button(settings,"关闭设置").click();
  await bots.getByPlaceholder("点击「+」设置工作目录").waitFor();
  assert.ok(await composer.isDisabled());
  const add = button(bots,"添加内容");
  const menu = bots.getByRole("menu", { name: "添加内容" });
  const choose = menu.getByRole("menuitem", { name: "选择目录", exact: true });
  const upload = menu.getByRole("menuitem", { name: "上传或添加文件", exact: true });
  assert.equal(await add.isEnabled(), true, "未设置工作目录时仍可点击加号");
  await add.click();
  await menu.getByText(/请先设置工作目录/).waitFor();
  assert.equal(await upload.count(), 0);
  await page.evaluate(() => { window.roundtableFixture.directoryToPick = null; });
  await choose.click();
  await page.waitForFunction(() => window.roundtableFixture.calls.some(c =>
    c.command === "plugin:dialog|open" && c.payload.options.directory === true));
  assert.equal(await page.evaluate(() => window.roundtableFixture.calls.filter(c => c.command === "save_bot_profile").length), 1);
  assert.equal(await composer.inputValue(), "保留这条草稿");
  await page.evaluate(() => {
    window.roundtableFixture.directoryToPick = "F:/fixture/雷达资料";
    const ipc = window.__TAURI_INTERNALS__;
    const original = ipc.invoke.bind(ipc);
    ipc.invoke = async (command, payload) => {
      if (command === "save_bot_profile") {
        ipc.invoke = original;
        throw new Error("测试目录不可用");
      }
      return original(command, payload);
    };
  });
  await choose.click();
  await menu.getByRole("alert").filter({ hasText: "测试目录不可用" }).waitFor();
  assert.equal(await upload.count(), 0);
  await choose.click();
  await upload.waitFor();
  assert.equal(await composer.getAttribute("placeholder"), "发消息给重置雷达小助理…");
  assert.equal(await menu.getByRole("alert").count(), 0);
  assert.equal(await composer.inputValue(), "保留这条草稿");
  const savedRadar = await page.evaluate(() => window.roundtableFixture.calls
    .filter(c => c.command === "save_bot_profile").map(c => c.payload.profile));
  assert.equal(savedRadar.length, 2);
  assert.equal(savedRadar[1].id, "saved-bot");
  assert.equal(savedRadar[1].directory, "F:/fixture/雷达资料");
  assert.equal(savedRadar[1].resetRadar, undefined);
  await upload.click();
  await page.evaluate(() => { window.roundtableFixture.filesToPick = ["F:/fixture/雷达资料/公告.txt"]; });
  await page.getByRole("dialog", { name: "上传或添加文件" }).getByRole("button", { name: "选择文件" }).click();
  await bots.getByRole("button", { name: "移除文件 · 公告.txt" }).click();
  assert.equal(await page.evaluate(() => window.roundtableFixture.calls
    .filter(c => c.command === "plugin:dialog|open").at(-1).payload.options.defaultPath), "F:/fixture/雷达资料");
  const calls=await page.evaluate(()=>window.roundtableFixture.calls);
  const writes=calls.filter(c=>["save_bot_routine","run_bot_routine","delete_bot_routine"].includes(c.command));
  assert.deepEqual(writes.map(c=>c.command),["run_bot_routine","save_bot_routine","save_bot_routine","save_bot_routine","delete_bot_routine"]);
  assert.ok(writes.every(c=>(c.payload.routine ?? c.payload).id==="saved-task"));
  assert.equal(calls.some(c=>/bot_reset_radar/.test(c.command)),false);
  assert.deepEqual(errors,[]);
  console.log("PASS regular Bot chat, preserved history, one ordinary task, manual run, pause/resume, edit, cancellation and delete using the same ID");
} finally {
  await browser.close();
}
