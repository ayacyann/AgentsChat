import assert from "node:assert/strict";
import test from "node:test";
import {
  applyBotReport,
  botReportSettingsDraft,
  botReportStateLabel,
  botReportTarget,
  createBotReportsClient,
  mergeBotReports,
  parseBotReportSettings,
  type BotReport,
  type BotReportEntry,
} from "../src/botReports.ts";

const entry: BotReportEntry = {
  id: "action",
  kind: "groupTask",
  state: "blocked",
  scope: { kind: "group", id: "group-9" },
  scopeName: "发布群",
  title: "核对依赖",
  newInWindow: false,
};

test("保留来源会话和任务标识，摘要不会把同一群里的记录混在一起", () => {
  assert.deepEqual(botReportTarget({ ...entry, taskId: "task-1", messageId: "message-1" }), {
    kind: "groupTask", scope: entry.scope, taskId: "task-1", messageId: "message-1",
  });
  assert.deepEqual(botReportTarget({ ...entry, routineId: "schedule-1" }), {
    kind: "routine", scope: entry.scope, routineId: "schedule-1",
  });
  assert.deepEqual(botReportTarget({ ...entry, githubWriteId: "write-3" }), {
    kind: "github", scope: entry.scope, githubWriteId: "write-3",
  });
  assert.deepEqual(botReportTarget({ ...entry, messageId: "message-2" }), {
    kind: "message", scope: entry.scope, messageId: "message-2",
  });
  assert.equal(botReportTarget(entry), undefined);
});

test("明确区分审批、回答、漏跑和未确认送达", () => {
  assert.equal(botReportStateLabel("waitingApproval"), "等待审批");
  assert.equal(botReportStateLabel("waiting_answer"), "等待回答");
  assert.equal(botReportStateLabel("missedPending"), "漏跑待核对");
  assert.equal(botReportStateLabel("deliveryUnknown"), "飞书送达未确认");
  assert.equal(botReportStateLabel("constructor"), "状态未知");
});

test("日报客户端按日期翻页，已读关联用户实际看到的版本", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const client = createBotReportsClient(async <T>(command: string, args: Record<string, unknown>) => {
    calls.push([command, args]);
    return null as T;
  });
  await client.settings();
  await client.save({ enabled: true, hour: 18, minute: 30 });
  await client.list("2026-12-11", 20);
  await client.generate();
  await client.markRead({ date: "2026-12-12", generatedAt: 1_797_100_000_000 });
  assert.deepEqual(calls, [
    ["get_bot_report_settings", {}],
    ["save_bot_report_settings", { settings: { enabled: true, hour: 18, minute: 30 } }],
    ["list_bot_reports", { beforeDate: "2026-12-11", limit: 20 }],
    ["generate_bot_report", {}],
    ["mark_bot_report_read", { date: "2026-12-12", generatedAt: 1_797_100_000_000 }],
  ]);
});

test("日报时间保存使用本地时分，保留清空或无效草稿供修改", () => {
  assert.deepEqual(botReportSettingsDraft({ enabled: true, hour: 8, minute: 5 }), { enabled: true, time: "08:05" });
  assert.deepEqual(parseBotReportSettings({ enabled: false, time: "00:00" }), { enabled: false, hour: 0, minute: 0 });
  for (const time of ["", "24:00", "08:60", "8:05"]) assert.equal(parseBotReportSettings({ enabled: true, time }), undefined);
});

test("历史加载与日报已读回执保留同日最新版本", () => {
  const recent: BotReport = { date: "2026-12-12", fromAt: 1, toAt: 3, generatedAt: 4, counts: [], entries: [] };
  const current = { ...recent, generatedAt: 10 };
  const olderDay = { ...recent, date: "2026-12-11" };
  assert.deepEqual(mergeBotReports([current], [recent, olderDay]), [current, olderDay]);
  const read = applyBotReport({ reports: [current, olderDay], unreadCount: 2, hasMore: true }, { ...current, readAt: 11 });
  assert.equal(read.unreadCount, 1);
  assert.equal(applyBotReport(read, recent).unreadCount, 1);
  const update = { ...current, generatedAt: 12 };
  const unread = applyBotReport(read, update);
  assert.equal(unread.unreadCount, 2);
  assert.equal(applyBotReport(unread, { ...recent, readAt: 11 }).reports[0].generatedAt, 12);
});
