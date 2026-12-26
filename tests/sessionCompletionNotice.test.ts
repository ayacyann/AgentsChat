import test from "node:test";
import assert from "node:assert/strict";
import { markCompletionRead, reconcileCompletionNotices, type CompletionNoticeStore } from "../src/sessionCompletionNotice.ts";
import type { SessionRecord } from "../src/types.ts";

const session = (patch: Partial<SessionRecord> = {}): SessionRecord => ({
  id: "one", claudeSessionId: "one", kind: "claude", shell: null, providerId: "codex", providerName: "Codex",
  cwd: ".", title: "One", status: "running", ptyId: 1, yolo: false, autoMode: false, permissionMode: null,
  titleLocked: true, exitCode: null, lastError: null, createdAt: 1, updatedAt: 1, ...patch,
});

test("首次快照只建立完成基线，运行中转完成才产生未读圆点", () => {
  const baseline = reconcileCompletionNotices([], [session({ status: "completed", updatedAt: 2, exitCode: 0 })], { seen: {}, unread: [] }, null, false);
  assert.deepEqual(baseline.unread, []);
  const completed = reconcileCompletionNotices([session()], [session({ status: "completed", updatedAt: 2, exitCode: 0 })], baseline, null, false);
  assert.deepEqual(completed.unread, ["one"]);
  assert.deepEqual(reconcileCompletionNotices([session({ status: "completed", updatedAt: 2, exitCode: 0 })], [session({ status: "completed", updatedAt: 2, exitCode: 0 })], completed, null, false).unread, ["one"]);
});

test("当前会话获得焦点时标记已读，其他并发会话保持未读", () => {
  const current: CompletionNoticeStore = { seen: { one: "1::completed", two: "1::completed" }, unread: ["one", "two"] };
  const next = reconcileCompletionNotices(
    [session({ id: "one" }), session({ id: "two" })],
    [session({ id: "one", status: "completed", updatedAt: 2, exitCode: 0 }), session({ id: "two", status: "completed", updatedAt: 2, exitCode: 0 })],
    current,
    "one",
    true,
  );
  assert.deepEqual(next.unread, ["one", "two"]);
  assert.deepEqual(markCompletionRead(next, "one").unread, ["two"]);
});

test("完成未读状态可重启恢复，旧完成记录不会重复提醒", () => {
  const store: CompletionNoticeStore = { seen: { one: "2:0:completed" }, unread: ["one"] };
  const restored = reconcileCompletionNotices([], [session({ status: "completed", updatedAt: 2, exitCode: 0 })], store, null, false);
  assert.deepEqual(restored.unread, ["one"]);
  const read = markCompletionRead(restored, "one");
  assert.deepEqual(reconcileCompletionNotices([], [session({ status: "completed", updatedAt: 2, exitCode: 0 })], read, null, false).unread, []);
});
