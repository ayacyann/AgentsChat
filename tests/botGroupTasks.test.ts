import assert from "node:assert/strict";
import test from "node:test";
import {
  botGroupTaskStartBlocker, botGroupTasksClient, createBotGroupTaskDraft, formatBotTaskElapsed, formatBotTaskTokens,
  validateBotGroupTask, type BotGroupTaskView,
} from "../src/botGroupTasks.ts";

function task(id: string, patch: Partial<BotGroupTaskView> = {}): BotGroupTaskView {
  return {
    id, title: id, description: "", assigneeId: "member", dependsOn: [], manualStatus: "open", messageId: null,
    revision: 1, createdAt: 0, updatedAt: 0, status: "open", blockedBy: [], runs: [], ...patch,
  };
}

test("checks same-group dependencies, cycles and unfinished work before submitting", () => {
  const first = task("first");
  const second = task("second", { dependsOn: ["first"], status: "blocked", blockedBy: ["first"] });
  const draft = createBotGroupTaskDraft("unused", first);
  assert.equal(draft.expectedRevision, first.revision);
  draft.dependsOn.push("second");
  assert.deepEqual(first.dependsOn, []);
  assert.equal(validateBotGroupTask(draft, [first, second], ["member"]), "任务依赖不能形成循环");
  draft.dependsOn = ["other-group-task"];
  assert.equal(validateBotGroupTask(draft, [first, second], ["member"]), "前置任务不在当前群聊");
  draft.dependsOn = [];
  draft.assigneeId = "other-group-member";
  assert.equal(validateBotGroupTask(draft, [first, second], ["member"]), "负责人必须是当前群成员");
  const finish = { ...createBotGroupTaskDraft("unused", second), manualStatus: "completed" as const };
  assert.equal(validateBotGroupTask(finish, [first, second], ["member"]), "请先完成前置任务");
  assert.equal(validateBotGroupTask(finish, [{ ...first, status: "completed" }, second], ["member"]), null);
  const link = { ...createBotGroupTaskDraft("unused", second), messageId: "finished-message" };
  assert.equal(validateBotGroupTask(link, [first, second], ["member"]), "请先完成前置任务");
  const reopened = { ...second, messageId: "finished-message" };
  assert.equal(validateBotGroupTask({ ...link, title: "更新标题" }, [first, reopened], ["member"]), null);
});

test("distinguishes pending, existing and completed work before allowing a start", () => {
  const ready = task("first");
  assert.equal(botGroupTaskStartBlocker(ready, ["member"], false), null);
  assert.equal(botGroupTaskStartBlocker(ready, ["member"], true), "请先恢复已归档的群聊");
  assert.equal(botGroupTaskStartBlocker(ready, [], false), "请选择当前群成员担任负责人");
  assert.equal(botGroupTaskStartBlocker({ ...ready, blockedBy: ["other"] }, ["member"], false), "请先完成前置任务");
  assert.equal(botGroupTaskStartBlocker({ ...ready, messageId: "m1" }, ["member"], false), "任务已有群聊消息，请在原会话查看或重试");
  assert.equal(botGroupTaskStartBlocker({ ...ready, manualStatus: "completed" }, ["member"], false), "任务已完成");
});

test("keeps missing elapsed time distinct from measured work", () => {
  assert.equal(formatBotTaskElapsed(null), "—");
  assert.equal(formatBotTaskElapsed(-1), "—");
  assert.equal(formatBotTaskElapsed(0), "0 毫秒");
  assert.equal(formatBotTaskElapsed(1150), "1 秒");
  assert.equal(formatBotTaskElapsed(125_000), "2 分 5 秒");
  assert.equal(formatBotTaskElapsed(3_721_000), "1 小时 2 分钟");
  assert.equal(formatBotTaskTokens(null), "未上报");
  assert.equal(formatBotTaskTokens(0), "0");
  assert.equal(formatBotTaskTokens(1250), "1,250");
});

test("sends the group ID and task revision through each mutation command", async t => {
  const property = Object.getOwnPropertyDescriptor(globalThis, "window");
  const calls: [string, unknown][] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { __TAURI_INTERNALS__: { invoke: async (command: string, parameters: unknown) => {
      calls.push([command, parameters]);
    } } },
  });
  t.after(() => {
    if (property) Object.defineProperty(globalThis, "window", property);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const draft = createBotGroupTaskDraft("unused", task("first", { revision: 3 }));
  await botGroupTasksClient.list("group");
  await botGroupTasksClient.execution("group", "message");
  await botGroupTasksClient.save("group", draft);
  await botGroupTasksClient.start("group", draft.id, 3);
  await botGroupTasksClient.remove("group", draft.id, 4);
  assert.deepEqual(calls, [
    ["list_bot_group_tasks", { groupId: "group" }],
    ["get_bot_group_message_execution", { groupId: "group", messageId: "message" }],
    ["save_bot_group_task", { groupId: "group", input: draft }],
    ["start_bot_group_task", { groupId: "group", id: "first", expectedRevision: 3 }],
    ["delete_bot_group_task", { groupId: "group", id: "first", expectedRevision: 4 }],
  ]);
});
