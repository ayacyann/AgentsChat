import assert from "node:assert/strict";
import test from "node:test";
import { createLocalSearch, LOCAL_SEARCH_DELAY_MS } from "../src/localSearch.ts";

test("连续输入只执行最后一次搜索，清空或卸载时取消延迟调用", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const read = t.mock.fn(async () => "result");
  const accept = t.mock.fn();
  const search = createLocalSearch();
  search(read, accept, assert.fail);
  t.mock.timers.tick(LOCAL_SEARCH_DELAY_MS - 1);
  const cancel = search(read, accept, assert.fail);
  t.mock.timers.tick(1);
  assert.equal(read.mock.callCount(), 0);
  cancel();
  t.mock.timers.tick(100);
  assert.equal(read.mock.callCount(), 0);
  search(read, accept, assert.fail);
  t.mock.timers.tick(LOCAL_SEARCH_DELAY_MS);
  await Promise.resolve();
  assert.equal(read.mock.callCount(), 1);
  assert.equal(accept.mock.callCount(), 1);
});

test("目录扫描在途时只保留最后的请求，旧结果与过期错误均不回写", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const search = createLocalSearch(), calls = [], events = [];
  const run = (key, task) => {
    const cancel = search(() => {
      calls.push(key);
      return task();
    }, value => events.push(value), error => events.push(String(error)));
    t.mock.timers.tick(LOCAL_SEARCH_DELAY_MS);
    return cancel;
  };
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  run("1", () => first.promise);
  run("2", () => second.promise);
  run("discarded", async () => "discarded");
  run("3", async () => "3");
  assert.deepEqual(calls, ["1", "2"]);
  first.reject(new Error("过期"));
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(calls, ["1", "2", "3"]);
  assert.deepEqual(events, ["3"]);
  const slow = Promise.withResolvers();
  run("4", () => slow.promise);
  const cancel = run("5", async () => "5");
  cancel();
  slow.resolve("4");
  second.resolve("2");
  await Promise.resolve();
  assert.deepEqual(calls, ["1", "2", "3", "4"]);
  assert.deepEqual(events, ["3"]);
  run("6", async () => { throw new Error("实际错误"); });
  await Promise.resolve();
  assert.deepEqual(events, ["3", "Error: 实际错误"]);
});
