import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRecoveryGuidance,
  defaults,
  loadMonitor,
  monitorKey,
  progressText,
  projectPreview,
  pulse,
  validMonitor,
} from "../src/agents/monitorState.ts";

test("recovery-guidance-empty-state", () => {
  const guidance = buildRecoveryGuidance({});
  assert.equal(guidance.level, "warning");
  assert.equal(guidance.headline, "状态未同步");
  assert.equal(guidance.actionLabel, "刷新状态");
  assert.equal(typeof guidance.detail, "string");
  assert.ok(guidance.detail.length > 0);
  assert.match(guidance.detail, /不会.*自动重发/);
});

test("recovery-guidance-timeout-zero-chars", () => {
  const guidance = buildRecoveryGuidance({"status":"interrupted","reason":"timeout","interruptedChars":0,"retryable":true});
  assert.equal(guidance.level, "warning");
  assert.equal(guidance.headline, "请求超时中断");
  assert.equal(guidance.actionLabel, "重新尝试");
  assert.equal(typeof guidance.detail, "string");
  assert.match(guidance.detail, /不会自动重发/);
});

test("recovery-guidance-nonretryable-stall", () => {
  const guidance = buildRecoveryGuidance({"status":"stalled","reason":"","retryable":false});
  assert.equal(guidance.level, "error");
  assert.equal(guidance.headline, "运行已停滞");
  assert.equal(guidance.actionLabel, "检查日志");
  assert.equal(typeof guidance.detail, "string");
  assert.match(guidance.detail, /不会自动强杀或重发/);
});

test("recovery-guidance-missing-and-unknown-inputs", () => {
  for (const input of [
    undefined,
    null,
    { status: "" },
    { status: "offline" },
    { status: "unexpected_state" },
  ]) {
    const guidance = buildRecoveryGuidance(input);
    assert.equal(guidance.level, "warning");
    assert.equal(guidance.headline, "状态未同步");
    assert.equal(guidance.actionLabel, "刷新状态");
    assert.match(guidance.detail, /不会.*自动重发/);
  }
});

test("recovery-guidance-interrupted-safety-guards", () => {
  const excerpt = buildRecoveryGuidance({
    status: "interrupted",
    reason: "timeout",
    interruptedChars: 128,
    retryable: true,
  });
  assert.equal(excerpt.level, "warning");
  assert.equal(excerpt.headline, "请求超时中断（已保留片段）");
  assert.equal(excerpt.actionLabel, "查看片段并重试");
  assert.match(excerpt.detail, /128 字/);
  assert.match(excerpt.detail, /不作为最终答复或验收依据/);

  const writeInterrupted = buildRecoveryGuidance({
    status: "interrupted",
    reason: "process_exit",
    writeDuringRun: true,
    retryable: true,
  });
  assert.equal(writeInterrupted.level, "error");
  assert.equal(writeInterrupted.headline, "写盘阶段中断，需人工核对");
  assert.equal(writeInterrupted.actionLabel, "核对文件改动");
  assert.match(writeInterrupted.detail, /核对磁盘改动/);
  assert.match(writeInterrupted.detail, /不会自动重发/);

  const unknownReceipt = buildRecoveryGuidance({
    status: "interrupted",
    receiptUnknown: true,
    retryable: true,
  });
  assert.equal(unknownReceipt.level, "warning");
  assert.equal(unknownReceipt.headline, "投递回执待核对");
  assert.equal(unknownReceipt.actionLabel, "核对投递状态");
  assert.match(unknownReceipt.detail, /禁止自动重发/);
});

test("recovery-guidance-observability-decoupling", () => {
  const rateLimited = buildRecoveryGuidance({
    status: "rate_limited",
    reason: "429",
    resetAt: "2026-06-01T12:00:00+08:00",
  });
  assert.equal(rateLimited.level, "warning");
  assert.equal(rateLimited.headline, "触发限流，冷却等待中");
  assert.equal(rateLimited.actionLabel, "等待后复核");
  assert.match(rateLimited.detail, /2026-06-01T04:00:00\.000Z/);
  assert.match(rateLimited.detail, /不计入业务返工/);
  assert.match(rateLimited.detail, /不会自动切换模型/);

  const quotaUnknownReset = buildRecoveryGuidance({
    status: "quota_cooldown",
    resetAt: "2026-06-01T12:00:00",
  });
  assert.equal(quotaUnknownReset.level, "warning");
  assert.equal(quotaUnknownReset.headline, "额度冷却等待中");
  assert.equal(quotaUnknownReset.actionLabel, "等待额度恢复");
  assert.match(quotaUnknownReset.detail, /重置时间未知/);
  assert.match(quotaUnknownReset.detail, /不会自动切换模型/);

  const lagging = buildRecoveryGuidance({
    status: "running",
    lagging: true,
    quietSeconds: 45,
  });
  assert.equal(lagging.level, "warning");
  assert.equal(lagging.headline, "心跳回报滞后");
  assert.equal(lagging.actionLabel, "刷新状态");
  assert.match(lagging.detail, /45 秒/);

  const quiet = buildRecoveryGuidance({
    status: "running",
    remind: true,
    quietSeconds: 365,
  });
  assert.equal(quiet.level, "warning");
  assert.equal(quiet.headline, "远端输出静默较久");
  assert.equal(quiet.actionLabel, "检查日志");
  assert.match(quiet.detail, /6 分 5 秒/);

  const finished = buildRecoveryGuidance({ status: "finished" });
  assert.equal(finished.level, "info");
  assert.equal(finished.headline, "执行已结束，待核对验收");
  assert.equal(finished.actionLabel, "查看交付结果");
  assert.match(finished.detail, /无错完成不等于验收通过/);
});

test("monitor-exports-and-ui-bindings-compatible", () => {
  assert.deepEqual(defaults, { interval: 10, remind: 360, stream: true });
  assert.equal(typeof monitorKey, "string");
  assert.equal(typeof loadMonitor, "function");
  assert.equal(typeof validMonitor, "function");
  assert.equal(typeof progressText, "function");
  assert.equal(typeof pulse, "function");
  assert.equal(typeof projectPreview, "function");
  assert.equal(typeof buildRecoveryGuidance, "function");

  const monitorSource = readFileSync(
    new URL("../src/agents/Monitor.tsx", import.meta.url),
    "utf8",
  );
  assert.match(monitorSource, /\bbuildRecoveryGuidance\b/);
  assert.match(monitorSource, /className="ux-recovery-card"/);
  assert.match(monitorSource, /className="ux-recovery-headline"/);
  assert.match(monitorSource, /className="ux-recovery-action"/);
  assert.match(monitorSource, /export function TaskOutput\b/);
});
