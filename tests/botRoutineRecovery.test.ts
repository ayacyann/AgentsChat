import assert from "node:assert/strict";
import test from "node:test";
import {
  createRoutineRecoveryClient,
  prepareRoutineMissDecision,
  routineMissConfirmation,
  routineReceiptStatus,
  type RoutineMissBatch,
} from "../src/botRoutineRecovery.ts";

const batch: RoutineMissBatch = {
  id: "batch",
  firstScheduledAt: 60_000,
  lastScheduledAt: 180_000,
  count: 3,
  pendingCount: 2,
  status: "pending",
  canReplay: true,
  pendingAts: [120_000, 60_000],
  hasMorePending: false,
  hasMoreActions: false,
  actions: [{ scheduledAt: 180_000, resolvedAt: 200_000, status: "dispatched", messageId: "message" }],
};

test("补跑用未处理的计划时间标识，重复选择已派发或无效时间无效", () => {
  assert.deepEqual(prepareRoutineMissDecision(batch, "runLatest"), { action: "runLatest", scheduledAt: 120_000 });
  assert.deepEqual(prepareRoutineMissDecision(batch, "run", 60_000), { action: "run", scheduledAt: 60_000 });
  assert.equal(prepareRoutineMissDecision(batch, "run", 180_000), undefined);
  assert.equal(prepareRoutineMissDecision(batch, "run", 60_000.5), undefined);
});

test("配置已变更时仍可忽略漏跑，已处理批次不能再次操作", () => {
  const stale = { ...batch, canReplay: false };
  assert.equal(prepareRoutineMissDecision(stale, "runLatest"), undefined);
  assert.deepEqual(prepareRoutineMissDecision(stale, "ignore"), { action: "ignore" });
  const resolved = { ...batch, status: "resolved" as const, pendingCount: 0 };
  assert.equal(prepareRoutineMissDecision(resolved, "ignore"), undefined);
});

test("确认文本说明补跑时间和派发成功后忽略的次数", () => {
  assert.equal(
    routineMissConfirmation(batch, { action: "runLatest", scheduledAt: 120_000 }, () => "上午 9:00"),
    "补跑 上午 9:00 的计划？派发成功后忽略本批其余 1 次漏跑。",
  );
  assert.equal(routineMissConfirmation(batch, { action: "ignore" }, String), "忽略该批剩余的 2 次漏跑？");
});

test("旧回执没有证据时显示未知，飞书失败不等于确定未送达", () => {
  const legacy = { at: 1, manual: false };
  assert.equal(routineReceiptStatus(legacy), "unknown");
  assert.equal(routineReceiptStatus(legacy, "failed"), "deliveryUnknown");
  assert.equal(routineReceiptStatus({ ...legacy, messageId: "queued" }), "dispatched");
  assert.equal(routineReceiptStatus({ ...legacy, error: "不可执行" }), "failed");
  assert.equal(routineReceiptStatus({ ...legacy, status: "unchanged" }), "unchanged");
});

test("客户端传递显示的计划时间、分页及显式确认", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const client = createRoutineRecoveryClient(async <T>(command: string, args: Record<string, unknown>) => {
    calls.push([command, args]);
    return { batches: [], pendingCount: 0, hasMore: false } as T;
  });
  const target = { scope: { kind: "group" as const, id: "group" }, id: "routine" };
  await client.list(target, 50);
  await client.resolve(target, "batch", { action: "runLatest", scheduledAt: 120_000 }, true);
  assert.deepEqual(calls, [
    ["list_bot_routine_misses", { ...target, offset: 50 }],
    ["resolve_bot_routine_miss", { ...target, batchId: "batch", action: "runLatest", scheduledAt: 120_000, confirmed: true }],
  ]);
});
