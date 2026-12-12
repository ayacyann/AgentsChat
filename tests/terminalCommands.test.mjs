import { test } from "node:test";
import assert from "node:assert/strict";
import { orderedTerminalCommands, terminalResizeQueue } from "../src/terminalCommands.ts";

test("PTY 输入保序，慢终端不阻挡其他会话", async () => {
  const run = orderedTerminalCommands(), first = Promise.withResolvers();
  const writes = [];
  const paste = run(1, () => { writes.push("paste"); return first.promise; });
  const more = run(1, async () => { writes.push("more"); });
  const submit = run(1, async () => { writes.push("enter"); });
  await run(2, async () => { writes.push("other"); });
  assert.deepEqual(writes, ["paste", "other"]);
  first.resolve();
  await Promise.all([paste, more, submit]);
  assert.deepEqual(writes, ["paste", "other", "more", "enter"]);
});

test("输入失败时已排队的回车不能误提交，之后可重新输入", async () => {
  const run = orderedTerminalCommands(), first = Promise.withResolvers();
  const sent = [];
  const paste = run(9, () => first.promise);
  const enter = run(9, async () => { sent.push("enter"); });
  first.reject(new Error("pipe unavailable"));
  await Promise.all([paste, enter].map(promise => assert.rejects(promise, /pipe unavailable/)));
  await run(9, async () => { sent.push("retry"); });
  assert.deepEqual(sent, ["retry"]);
});

test("连续拖动只应用在途和最新尺寸，失败可恢复且两个 PTY 互不阻塞", async () => {
  const first = Promise.withResolvers(), seen = [];
  const resize = terminalResizeQueue(async (...args) => {
    seen.push(args);
    if (seen.length === 1) return first.promise;
    if (args[1] === 90) throw Error("invalid");
  });
  const running = resize(1, 24, 80);
  await resize(1, 25, 95);
  await resize(1, 26, 100);
  await resize(2, 30, 104);
  first.reject(new Error("stale resize"));
  await running;
  assert.deepEqual(seen, [[1, 24, 80], [2, 30, 104], [1, 26, 100]]);
  await assert.rejects(resize(1, 90, 100), /invalid/);
  await resize(1, 32, 108);
  assert.deepEqual(seen.at(-1), [1, 32, 108]);
});
