import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.CREWVELA_UI_URL || "http://127.0.0.1:15841";
const releaseScope = { kind: "group", id: "release-group" };
const browser = await chromium.launch({ channel: "chrome", headless: true });

const button = (start, name) => start.getByRole("button", { name, exact: typeof name === "string" });
const option = (start, name) => start.getByRole("combobox", { name, exact: true });
const textbox = (start, name) => start.getByRole("textbox", { name, exact: true });
const field = (start, name) => start.getByLabel(name, { exact: true });
const drawer = (start, name) => start.getByRole("complementary", { name, exact: true });
const getCalls = (page, command) => page.evaluate(name =>
  window.roundtableFixture.calls.filter(call => call.command === name).map(call => call.payload),
command);
const waitCalls = (page, command, count) => page.waitForFunction(
  ({ name, count }) => window.roundtableFixture.calls.filter(call => call.command === name).length >= count,
  { name: command, count },
);

async function openHub(page, theme = "light") {
  await page.goto(new URL(`/tests/fixtures/roundtable.html?app&bot-hub=1&theme=${theme}`, base).href);
  const bots = page.getByRole("region", { name: "Bots 工作台" });
  await bots.locator("#bot-message-release-request").waitFor();
  return bots;
}

async function verifyRelatedFlows(errors) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10_000);
  page.on("pageerror", error => errors.push(error.message));
  try {
    const bots = await openHub(page);
    const original = bots.locator("#bot-message-release-request");
    const board = drawer(bots, "共享任务");
    const search = drawer(bots, "跨会话搜索");
    const composer = textbox(bots, "Bot 消息");
    const miss = board.locator(".bot-missed-link").getByText("1 次漏跑", { exact: true });
    const groupRow = board.locator(".bot-task-row");
    const taskEditor = board.locator(".bot-task-editor");
    const reportPanel = drawer(bots, "Bot 日报");
    const report = reportPanel.getByRole("article", { name: "2026-12-12 日报" });

    // Open the exact GitHub item linked by the digest. Reject only that item.
    await button(bots, "查看日报").click();
    await button(report.getByRole("listitem").filter({ hasText: "安装包签名审批" }), "查看审批").click();
    const approval = drawer(bots, "GitHub 写入审批");
    const approvals = approval.locator(".bot-gh-write-card");
    await approval.getByText("再确认安装包签名。", { exact: true }).waitFor();
    assert.equal(await approvals.count(), 1);
    assert.equal(await approval.getByText("先确认安装环境。", { exact: true }).count(), 0);
    await button(approval, "拒绝写入").click();
    await waitCalls(page, "decide_bot_github_write", 1);
    assert.deepEqual(await getCalls(page, "decide_bot_github_write"), [{ scope: releaseScope, id: "github-target", allow: false }]);
    await button(approval, "关闭").click();
    console.log("PASS 日报定位同群指定 GitHub 审批，拒绝操作只影响目标记录");

    // A historical task may have been removed while its originating message remains.
    await button(bots, "查看日报").click();
    const history = reportPanel.locator("details").filter({ has: page.locator("summary").filter({ hasText: "日报历史" }) });
    await history.locator("summary").click();
    await button(history, /^2026-12-11/).click();
    const historical = reportPanel.getByRole("article", { name: "2026-12-11 日报" });
    await button(historical.getByRole("listitem").filter({ hasText: "已移除的旧清单项" }), "查看任务").click();
    await reportPanel.waitFor({ state: "detached" });
    await button(board.locator(".bot-task-missing"), "原消息").click();
    await bots.locator("#bot-message-release-request.bot-message-flash").waitFor();
    console.log("PASS 历史日报中的任务删除后仍可定位原消息");

    // Hold the history scope's miss response while the active scope moves back to release.
    await miss.waitFor();
    await page.evaluate(() => {
      const internals = window.__TAURI_INTERNALS__;
      const invoke = internals.invoke;
      let resume;
      const paused = new Promise(resolve => { resume = resolve; });
      internals.invoke = async (command, ...args) => {
        const result = await invoke.call(internals, command, ...args);
        if (command === "list_bot_routines" && args[0]?.scope?.id === "archive-group") await paused;
        return result;
      };
      window.resumeBotArchivedRoutines = () => {
        internals.invoke = invoke;
        resume();
      };
    });
    const browse = async (query, result) => {
      await button(bots, "跨会话搜索").click();
      await search.getByRole("searchbox", { name: "搜索所有会话消息" }).fill(query);
      await button(search.getByRole("list", { name: "搜索结果", exact: true }), result).click();
      await search.waitFor({ state: "detached" });
    };
    await button(original, "引用").click();
    await composer.fill("查看原任务后并行补充");
    await button(bots.locator(".bots-composer-left"), "选成员").click();
    const mode = bots.getByRole("group", { name: "回复方式", exact: true });
    await bots.getByRole("checkbox", { name: "构建助手", exact: true }).check();
    await bots.getByRole("checkbox", { name: "测试助手", exact: true }).check();
    await mode.getByRole("radio", { name: "并行问答", exact: true }).check();

    await browse("归档旧版本安装包", /历史发布群/);
    await bots.locator("#bot-message-archive-group-first").waitFor();
    await page.waitForFunction(() => window.roundtableFixture.calls.some(({ command, payload }) =>
      command === "list_bot_routines" && payload.scope?.id === "archive-group"));
    await browse("帮我完成 Windows 发布检查", /发布工作群/);
    await original.waitFor();
    assert.equal(await composer.inputValue(), "查看原任务后并行补充");
    await bots.locator(".bots-quote-chip").getByText(/帮我完成 Windows 发布检查/).waitFor();
    await miss.waitFor();
    await page.evaluate(async () => {
      window.resumeBotArchivedRoutines();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await miss.isVisible(), true);
    await button(bots.locator(".bots-composer-left"), /2 位成员.*并行/).click();
    assert.ok(await mode.getByRole("radio", { name: "并行问答", exact: true }).isChecked());
    assert.ok(await bots.getByRole("checkbox", { name: "构建助手", exact: true }).isChecked());
    assert.ok(await bots.getByRole("checkbox", { name: "测试助手", exact: true }).isChecked());
    await button(bots, "发送").click();
    await waitCalls(page, "send_bot_message", 1);
    const [{ input }] = await getCalls(page, "send_bot_message");
    assert.deepEqual(input.scope, releaseScope);
    assert.equal(input.replyTo, "release-request");
    assert.deepEqual(input.recipients, ["builder", "tester"]);
    assert.equal(input.parallel, true);
    console.log("PASS 跨群搜索保留引用、指定成员与并行问答，迟到的跨群响应不清空漏跑提示");

    await groupRow.filter({ hasText: "核对版本号" }).click();
    await button(board.getByRole("region", { name: "共享任务详情" }), "编辑").click();
    await option(taskEditor, "状态").selectOption("open");
    await button(taskEditor, "保存任务").click();
    await groupRow.filter({ hasText: "构建安装包" }).click();
    const blocked = board.getByRole("region", { name: "共享任务详情" });
    await blocked.getByText("缺少 release.json。", { exact: true }).waitFor();
    assert.equal(await button(blocked, "重试").count(), 0);
    assert.equal(await button(blocked, "改派").count(), 0);
    await button(original, "查看消息执行明细").click();
    const execution = board.getByRole("region", { name: "群消息执行明细" });
    await execution.getByText("缺少 release.json。", { exact: true }).waitFor();
    assert.equal(await button(execution, "重试").count(), 0);
    assert.equal(await button(execution, "改派").count(), 0);
    await button(execution, "返回清单").click();
    await groupRow.filter({ hasText: "核对版本号" }).click();
    await button(board.getByRole("region", { name: "共享任务详情" }), "编辑").click();
    await option(taskEditor, "状态").selectOption("completed");
    await button(taskEditor, "保存任务").click();
    await groupRow.filter({ hasText: "构建安装包" }).click();
    await button(blocked, "重试").waitFor();
    assert.ok(await button(blocked, "重试").isEnabled());
    assert.deepEqual(await getCalls(page, "change_bot_run"), []);
    console.log("PASS 前置重新打开时停止提供重试和改派，前置完成后恢复重试");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyDraftReceipts(errors) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10_000);
  page.on("pageerror", error => errors.push(error.message));
  try {
    const bots = await openHub(page);
    const original = bots.locator("#bot-message-release-request");
    const composer = textbox(bots, "Bot 消息");
    const send = button(bots, "发送");
    const list = bots.locator(".bots-list-scroll");
    const goAndReturn = async () => {
      await button(list, /^测试助手/).click();
      await bots.locator("#bot-message-tester-first").waitFor();
      await button(list, /^发布工作群/).click();
      await original.waitFor();
    };
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__;
      const invoke = native.invoke;
      window.botSendGates = [];
      native.invoke = async (command, ...args) => {
        if (command === "send_bot_message") {
          const accepted = await new Promise(resolve => window.botSendGates.push(resolve));
          if (!accepted) throw new Error("发送测试失败");
        }
        const result = await invoke.call(native, command, ...args);
        if (window.invalidateFixtureDraft && command === "list_bot_workspace") {
          return { ...result, groups: result.groups.map(group => group.id === "release-group"
            ? { ...group, members: group.members.filter(id => id !== "builder") }
            : group) };
        }
        if (window.invalidateFixtureDraft && command === "load_bot_conversation" && args[0]?.scope?.id === "release-group") {
          return result.filter(message => message.id !== "release-request");
        }
        return result;
      };
    });
    const receive = async (index, accepted) => {
      await page.waitForFunction(index => Boolean(window.botSendGates[index]), index);
      await page.evaluate(({ index, accepted }) => window.botSendGates[index](accepted), { index, accepted });
    };

    await button(original, "引用").click();
    await composer.fill("发送后切换两次");
    await send.click();
    await goAndReturn();
    assert.equal(await composer.inputValue(), "发送后切换两次");
    assert.equal(await send.isDisabled(), true);
    await receive(0, true);
    await page.waitForFunction(() => document.querySelector("textarea[aria-label='Bot 消息']")?.value === "");
    assert.equal(await bots.locator(".bots-quote-chip").count(), 0);
    await bots.locator(".bot-user-message").getByText("发送后切换两次", { exact: true }).waitFor();

    await button(original, "引用").click();
    await button(bots.locator(".bots-composer-left"), "选成员").click();
    await bots.getByRole("checkbox", { name: "构建助手", exact: true }).check();
    await composer.fill("提交后保留下一条草稿");
    await send.click();
    await composer.fill("下一条尚未发送");
    await goAndReturn();
    await receive(1, false);
    await bots.getByRole("alert").filter({ hasText: /发送测试失败/ }).waitFor();
    assert.equal(await composer.inputValue(), "下一条尚未发送");
    assert.ok(await send.isEnabled());
    await send.click();
    await composer.fill("成功回执前继续编辑");
    await goAndReturn();
    await receive(2, true);
    await bots.locator(".bot-user-message").getByText("下一条尚未发送", { exact: true }).waitFor();
    assert.equal(await composer.inputValue(), "成功回执前继续编辑");
    assert.ok(await send.isEnabled());
    await bots.locator(".bots-quote-chip").waitFor();

    await page.evaluate(() => { window.invalidateFixtureDraft = true; });
    await button(bots, "Bots 设置").click();
    const settings = page.getByRole("dialog", { name: "设置", exact: true });
    await settings.waitFor();
    await button(settings, "关闭设置").click();
    await bots.getByRole("status").filter({ hasText: "有选中的 Bot 已离开群聊，请检查收件成员。" }).waitFor();
    assert.equal(await send.isDisabled(), true);
    await button(bots, "移除失效成员").click();
    await bots.getByText("原引用消息已不可用，请取消引用后再发送。", { exact: true }).waitFor();
    assert.equal(await send.isDisabled(), true);
    await composer.press("Enter");
    assert.equal(await page.evaluate(() => window.botSendGates.length), 3);
    await button(bots, "取消引用").click();
    assert.ok(await send.isEnabled());
    assert.equal(await composer.inputValue(), "成功回执前继续编辑");
    console.log("PASS 迟到回执只清除已确认的原草稿，保留后来修改，无效成员和引用阻止发送并可恢复");
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const bots = await openHub(page);
  const original = bots.locator("#bot-message-release-request");
  const board = drawer(bots, "共享任务");
  const composer = bots.getByRole("textbox", { name: "Bot 消息" });
  const row = name => board.locator(".bot-task-row").filter({ hasText: name });
  const detail = () => board.getByRole("region", { name: "共享任务详情" });
  const close = panel => button(panel, "关闭").click();

  // Start from the approved layout and retain the old composer while switching conversations.
  await row(/构建安装包/).click();
  await detail().getByText("缺少 release.json。", { exact: true }).waitFor();
  await button(bots, "查看日报").getByText("完成 4 项，异常 1 项", { exact: true }).waitFor();
  assert.ok((await board.boundingBox()).x > (await composer.boundingBox()).x);
  if (process.env.CREWVELA_BOT_COLLAB_SCREENSHOT) {
    await page.screenshot({ path: process.env.CREWVELA_BOT_COLLAB_SCREENSHOT });
  }
  await composer.fill("原草稿");
  const sidebarInput = bots.getByRole("textbox", { name: "搜索 Bot 和群聊" });
  await sidebarInput.fill("安装包");
  await sidebarInput.press("Enter");
  const search = drawer(bots, "跨会话搜索");
  const results = search.getByRole("list", { name: "搜索结果", exact: true });
  await results.getByRole("button").first().waitFor();
  assert.equal(await search.getByRole("searchbox", { name: "搜索所有会话消息" }).inputValue(), "安装包");
  assert.ok(await results.locator("mark").count() > 0);
  await button(search, "查找更早消息").click();
  await button(results, /历史发布群/).waitFor();
  assert.ok((await getCalls(page, "search_bot_messages")).some(({ search }) => search.cursor && search.query === "安装包"));
  await button(search, "筛选").click();
  await option(search, "会话").selectOption("bot:tester");
  await option(search, "Bot").selectOption("tester");
  await field(search, "起始日期").fill("2026-12-01");
  await field(search, "结束日期").fill("2026-12-12");
  await option(search, "附件").selectOption("with");
  await page.waitForFunction(() => window.roundtableFixture.calls.some(({ command, payload: { search } }) =>
    command === "search_bot_messages" && search.scope?.id === "tester"
    && search.botId === "tester" && search.fromMs < search.toMs && search.hasAttachments === true));
  await button(results, /测试助手/).click();
  await bots.locator("#bot-message-tester-first.bot-message-flash").waitFor();
  await button(bots.locator(".bots-list-scroll"), /^发布工作群/).click();
  await original.waitFor();
  assert.equal(await composer.inputValue(), "原草稿");
  await sidebarInput.fill("发布清单已准备好");
  await sidebarInput.press("Enter");
  await button(results, /发布工作群/).click();
  const matchedReply = original.locator('[data-bot-run="release-needs"] .bot-run.bot-message-flash');
  await matchedReply.waitFor();
  assert.ok(await matchedReply.evaluate(node => {
    const viewport = node.closest(".bots-timeline").getBoundingClientRect();
    const reply = node.getBoundingClientRect();
    return reply.height > 0 && reply.top >= viewport.top && reply.top < viewport.bottom;
  }), "定位到匹配的成员回复，而非无布局框的外层节点");
  console.log("PASS 搜索跨群和私聊，中文高亮、分页、筛选、原消息跳转和会话草稿保留");

  // Saving an existing prompt carries its source ID, and applying its parameters only changes the draft.
  await button(original, "收藏为模板").click();
  const templates = drawer(bots, "任务模板");
  assert.equal(await textbox(templates, "任务指令").inputValue(), "帮我完成 Windows 发布检查");
  await field(templates, "模板名称").fill("验收复用模板");
  await textbox(templates, "任务指令").fill("打包 {{版本}} 并保存检查结果");
  await button(templates, "保存模板").click();
  const template = templates.getByRole("listitem").filter({ hasText: "验收复用模板" });
  await template.waitFor();
  const saves = await getCalls(page, "save_bot_task_template");
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].scope, releaseScope);
  assert.equal(saves[0].input.sourceMessageId, "release-request");
  await button(template, "用模板").click();
  await field(templates, "版本").fill("2.1.0");
  await templates.getByText("打包 2.1.0 并保存检查结果", { exact: true }).waitFor();
  await button(templates, "填入输入框").click();
  await templates.waitFor({ state: "detached" });
  assert.equal(await composer.inputValue(), "原草稿\n打包 2.1.0 并保存检查结果");
  assert.deepEqual(await getCalls(page, "send_bot_message"), []);
  await button(bots, "任务模板").click();
  await button(template, "编辑模板").click();
  await field(templates, "模板名称").fill("验收模板改名");
  await button(templates, "保存模板").click();
  const renamed = templates.getByRole("listitem").filter({ hasText: "验收模板改名" });
  await renamed.waitFor();
  await button(renamed, "删除模板").click();
  await button(renamed, "确认删除").click();
  await renamed.waitFor({ state: "detached" });
  assert.deepEqual(await getCalls(page, "delete_bot_task_template"), [
    { scope: releaseScope, id: saves[0].input.id, expectedRevision: 2 },
  ]);
  await close(templates);
  console.log("PASS 收藏带原消息，能编辑、删除、填参和预览，复用保留已有草稿且不发送");

  // Check local digest changes and the original-message navigation from the failed group run.
  await button(bots, "查看日报").click();
  const reports = drawer(bots, "Bot 日报");
  const report = reports.getByRole("article", { name: "2026-12-12 日报" });
  await report.waitFor();
  const history = reports.locator("details").filter({ has: page.locator("summary").filter({ hasText: "日报历史" }) });
  await history.locator("summary").click();
  await button(history, /^2026-12-11/).click();
  await reports.getByRole("article", { name: "2026-12-11 日报" }).waitFor();
  await button(history, /^2026-12-12/).click();
  await reports.locator("summary").filter({ hasText: "日报设置" }).click();
  await field(reports, "每日生成时间").fill("10:25");
  await button(reports, "保存日报设置").click();
  await waitCalls(page, "save_bot_report_settings", 1);
  assert.deepEqual(await getCalls(page, "save_bot_report_settings"), [{ settings: { enabled: true, hour: 10, minute: 25 } }]);
  await button(reports, "立即生成").click();
  await waitCalls(page, "generate_bot_report", 1);
  await button(report, "标为已读").click();
  await button(report, "标为已读").waitFor({ state: "detached" });
  assert.equal((await getCalls(page, "mark_bot_report_read"))[0].date, "2026-12-12");
  const failureReport = report.getByRole("listitem").filter({ hasText: "构建安装包" });
  await button(failureReport, "原消息").click();
  await original.waitFor();
  await reports.waitFor({ state: "detached" });
  assert.equal(await composer.inputValue(), "原草稿\n打包 2.1.0 并保存检查结果");
  console.log("PASS 日报汇总、时间设置、手动刷新、已读回执和原消息回跳");

  // Recovery requires a confirmation and a delayed receipt must keep the action disabled.
  await button(bots.getByRole("navigation", { name: "会话工具" }), "漏跑核对").click();
  const recovery = drawer(bots, "漏跑核对");
  await option(recovery, "定时任务").waitFor();
  assert.equal(await option(recovery, "定时任务").inputValue(), "release-daily");
  const scheduledAt = Number(await option(recovery, "待补跑计划").inputValue());
  assert.ok(Number.isSafeInteger(scheduledAt) && scheduledAt > 0);
  await button(recovery, "补跑所选").click();
  await button(recovery, "取消").click();
  assert.deepEqual(await getCalls(page, "resolve_bot_routine_miss"), []);
  await page.evaluate(() => {
    const internals = window.__TAURI_INTERNALS__;
    const invoke = internals.invoke;
    let release;
    const blocked = new Promise(resolve => { release = resolve; });
    internals.invoke = async (command, ...args) => {
      const result = await invoke.call(internals, command, ...args);
      if (command === "resolve_bot_routine_miss") await blocked;
      return result;
    };
    window.releaseBotRecoveryFixture = () => {
      internals.invoke = invoke;
      release();
    };
  });
  await button(recovery, "补跑所选").click();
  await button(recovery, "确认补跑").click();
  const pending = button(recovery, "处理中…");
  await pending.waitFor();
  assert.equal(await pending.isDisabled(), true);
  await pending.evaluate(node => node.click());
  assert.deepEqual(await getCalls(page, "resolve_bot_routine_miss"), [{
    scope: releaseScope, id: "release-daily", batchId: "release-miss", action: "run", scheduledAt, confirmed: true,
  }]);
  await page.evaluate(() => window.releaseBotRecoveryFixture());
  await recovery.getByText("已核对", { exact: true }).waitFor();
  await close(recovery);
  await bots.locator(".bot-user-message").filter({ hasText: "补跑每日发布检查" }).waitFor();
  console.log("PASS 漏跑取消无副作用，确认后写入指定计划，等待回执时禁止重复派发");

  // Sidebar details work both for an existing group message and for a shared task.
  await button(original, "查看消息执行明细").click();
  const execution = board.getByRole("region", { name: "群消息执行明细" });
  await execution.getByText("缺少 release.json。", { exact: true }).waitFor();
  assert.ok(await execution.getByText("未上报", { exact: true }).count() > 0);
  assert.ok((await getCalls(page, "get_bot_group_message_execution")).some(
    payload => payload.groupId === releaseScope.id && payload.messageId === "release-request",
  ));
  await button(execution, "原消息").click();
  await original.waitFor();
  await button(execution, "返回清单").click();
  await row(/验证安装/).click();
  assert.equal(await button(detail(), "派发给负责人").isDisabled(), true);
  await row(/构建安装包/).click();
  await button(detail(), "重试").click();
  await detail().getByText("CrewVela.zip", { exact: true }).waitFor();
  assert.deepEqual(await getCalls(page, "change_bot_run"), [{ scope: releaseScope, id: "release-builder", retry: true, assignee: "builder" }]);
  await row(/验证安装/).click();
  assert.equal(await button(detail(), "派发给负责人").isEnabled(), true);

  // The actual requests include the selected group, responsible member, dependency and revision.
  await button(board, "添加共享任务").click();
  const editor = board.locator(".bot-task-editor");
  await field(editor, "标题").fill("签名核对");
  await textbox(editor, "说明").fill("检查安装包签名");
  await option(editor, "负责人").selectOption("tester");
  await editor.getByRole("checkbox", { name: /核对版本号/ }).check();
  await button(editor, "保存任务").click();
  await detail().getByText("检查安装包签名", { exact: true }).waitFor();
  const create = (await getCalls(page, "save_bot_group_task"))[0];
  assert.equal(create.groupId, releaseScope.id);
  assert.deepEqual(create.input.dependsOn, ["verify-version"]);
  assert.equal(create.input.assigneeId, "tester");
  await button(detail(), "编辑").click();
  await field(editor, "标题").fill("核验签名链");
  await button(editor, "保存任务").click();
  await row(/核验签名链/).waitFor();
  assert.equal((await getCalls(page, "save_bot_group_task"))[1].input.expectedRevision, 1);
  await button(detail(), "派发给负责人").click();
  await detail().getByText("执行中", { exact: true }).first().waitFor();
  assert.deepEqual(await getCalls(page, "start_bot_group_task"), [{
    groupId: releaseScope.id, id: create.input.id, expectedRevision: 2,
  }]);
  await button(detail(), "删除").click();
  const remove = board.getByRole("group", { name: "确认删除共享任务" });
  await button(remove, "取消").click();
  assert.deepEqual(await getCalls(page, "delete_bot_group_task"), []);
  await button(detail(), "删除").click();
  await button(remove, "确认删除").click();
  await row(/核验签名链/).waitFor({ state: "detached" });
  assert.deepEqual(await getCalls(page, "delete_bot_group_task"), [{
    groupId: releaseScope.id, id: create.input.id, expectedRevision: 3,
  }]);
  await bots.locator(".bot-user-message").filter({ hasText: "群聊共享任务：核验签名链" }).waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS 执行明细、重试和前置任务联动，群清单可创建、编辑、派发及删除");

  const narrow = await browser.newPage({ viewport: { width: 390, height: 760 } });
  narrow.setDefaultTimeout(10_000);
  narrow.on("pageerror", error => errors.push(error.message));
  const mobileBots = await openHub(narrow, "dark");
  const mobileBoard = drawer(mobileBots, "共享任务");
  assert.equal(await mobileBoard.count(), 0);
  await button(mobileBots, "打开共享任务").click();
  await mobileBoard.locator(".bot-task-list").waitFor();
  const boardBox = await mobileBoard.boundingBox();
  assert.ok(boardBox.x >= 0 && boardBox.x + boardBox.width <= 391, "任务面板应完整位于窄窗口内");
  await narrow.keyboard.press("Escape");
  await mobileBoard.waitFor({ state: "detached" });
  await button(mobileBots, "打开会话列表").click();
  await button(mobileBots, "新建 Bot 或群聊").click();
  await button(mobileBots, "空白 Bot").waitFor();
  await button(drawer(mobileBots, "新建"), "关闭").click();
  await button(mobileBots, "打开会话列表").click();
  await button(mobileBots, "跨会话搜索").click();
  const mobileSearch = drawer(mobileBots, "跨会话搜索");
  await mobileSearch.getByRole("searchbox", { name: "搜索所有会话消息" }).fill("归档");
  await button(mobileSearch, /历史发布群/).click();
  await mobileBots.locator("#bot-message-archive-group-first").waitFor();
  assert.equal(await mobileBots.getByRole("textbox", { name: "Bot 消息" }).isDisabled(), true);
  await button(mobileBots, "打开共享任务").click();
  await mobileBoard.getByText("群聊已归档", { exact: true }).waitFor();
  assert.equal(await button(mobileBoard, "添加共享任务").isDisabled(), true);
  assert.deepEqual(errors, []);
  console.log("PASS 390 像素深色窗口，侧栏完整可见、可用 Escape 收起，归档消息可搜索且保持只读");
  await verifyRelatedFlows(errors);
  await verifyDraftReceipts(errors);
} finally {
  await browser.close();
}
