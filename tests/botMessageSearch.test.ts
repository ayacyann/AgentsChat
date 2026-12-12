import assert from "node:assert/strict";
import test from "node:test";
import {
  buildBotMessageSearch,
  createBotMessageSearch,
  emptyBotMessageSearch,
  splitBotSearchHighlight,
  type BotMessageSearchHit,
  type BotMessageSearchPage,
  type BotMessageSearchRequest,
  type BotMessageSearchState,
} from "../src/botMessageSearch.ts";

function hit(messageId: string, scopeId = "group-1"): BotMessageSearchHit {
  return {
    scope: { kind: "group", id: scopeId },
    scopeName: "发布群",
    archived: false,
    messageId,
    kind: "message",
    snippet: "发布核对结果",
    createdAt: 12,
  };
}

function stubRequests() {
  const calls: {
    request: BotMessageSearchRequest;
    resolve: (page: BotMessageSearchPage) => void;
    reject: (error: unknown) => void;
  }[] = [];
  const read = (request: BotMessageSearchRequest) => new Promise<BotMessageSearchPage>((resolve, reject) => {
    calls.push({ request, resolve, reject });
  });
  return { read, calls };
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test("search filters keep false, use inclusive local-day bounds, and reject invalid values", () => {
  assert.equal(buildBotMessageSearch({ query: "   " }), undefined);
  assert.deepEqual(buildBotMessageSearch({
    query: " 发布 ",
    scope: { kind: "group", id: "release" },
    botId: "member",
    hasAttachments: false,
    fromDate: "2026-02-28",
    toDate: "2026-02-28",
  }), {
    query: "发布",
    scope: { kind: "group", id: "release" },
    botId: "member",
    hasAttachments: false,
    fromMs: new Date(2026, 1, 28).getTime(),
    toMs: new Date(2026, 2, 1).getTime() - 1,
  });
  assert.equal(buildBotMessageSearch({ query: "", hasAttachments: false })?.hasAttachments, false);
  assert.throws(() => buildBotMessageSearch({ query: "x", fromDate: "2026-02-29" }), /有效的日期/);
  assert.throws(() => buildBotMessageSearch({ query: "x", fromDate: "2026-03-02", toDate: "2026-03-01" }), /起始时间/);
  assert.throws(() => buildBotMessageSearch({ query: "🦜".repeat(121) }), /最多 120 字/);
  assert.equal(buildBotMessageSearch({ query: "🦜".repeat(120) })?.query, "🦜".repeat(120));
});

test("keeps the latest results and stops the cancelled search's follow-up requests", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { read, calls } = stubRequests();
  let state: BotMessageSearchState = emptyBotMessageSearch;
  const search = createBotMessageSearch(next => { state = next; }, read, 20);
  search.search({ query: "旧查询" });
  t.mock.timers.tick(20);
  assert.equal(calls.length, 1);
  search.search({ query: "中间查询" });
  search.search({ query: "发布" });
  t.mock.timers.tick(20);
  assert.deepEqual(calls.map(call => call.request.query), ["旧查询", "发布"]);
  calls[1].resolve({ hits: [hit("fresh")] });
  await flush();
  assert.equal(state.hits[0].messageId, "fresh");

  calls[0].resolve({ hits: [], nextCursor: "never-follow" });
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(state.hits[0].messageId, "fresh");

  search.search({ query: "another" });
  t.mock.timers.tick(20);
  search.cancel();
  calls[2].reject(new Error("Late IPC error"));
  await flush();
  assert.equal(state.error, undefined);
});

test("crosses empty batches, keeps pagination on failure, and deduplicates by scope and message", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { read, calls } = stubRequests();
  let state: BotMessageSearchState = emptyBotMessageSearch;
  const search = createBotMessageSearch(next => { state = next; }, read, 0);
  search.search({ query: "核对" });
  t.mock.timers.tick(0);
  assert.equal(state.loading, true);
  calls[0].resolve({ hits: [], nextCursor: "older" });
  await flush();
  assert.equal(calls[1].request.cursor, "older");
  assert.equal(state.loading, true);
  calls[1].resolve({ hits: [hit("m1")], nextCursor: "older-2" });
  await flush();
  assert.equal(state.loading, false);
  assert.equal(state.searched, true);
  assert.equal(state.hits[0].messageId, "m1");
  search.loadMore();
  search.loadMore();
  t.mock.timers.tick(0);
  assert.equal(calls.length, 3);
  calls[2].reject(new Error("暂时读取失败"));
  await flush();
  assert.equal(state.error, "暂时读取失败");
  assert.equal(state.nextCursor, "older-2");
  search.retry();
  t.mock.timers.tick(0);
  assert.equal(calls[3].request.cursor, "older-2");
  calls[3].resolve({ hits: [hit("m1"), hit("m1", "another"), hit("m2")] });
  await flush();
  assert.deepEqual(state.hits.map(item => [item.scope.id, item.messageId]), [
    ["group-1", "m1"], ["another", "m1"], ["group-1", "m2"],
  ]);
  assert.equal(state.nextCursor, undefined);
});

test("bounded empty paging leaves a continuation available", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  let state: BotMessageSearchState = emptyBotMessageSearch;
  const search = createBotMessageSearch(next => { state = next; }, async () => ({
    hits: [],
    nextCursor: String(++reads),
  }), 0);
  search.search({ query: "较早记录" });
  t.mock.timers.tick(0);
  await flush();
  assert.equal(reads, 3);
  assert.equal(state.searched, true);
  assert.equal(state.nextCursor, "3");
  search.loadMore();
  t.mock.timers.tick(0);
  await flush();
  assert.equal(state.nextCursor, "6");
});

test("invalid filters do not expose an IPC retry or keep old results", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { read, calls } = stubRequests();
  let state: BotMessageSearchState = emptyBotMessageSearch;
  const search = createBotMessageSearch(next => { state = next; }, read, 0);
  search.search({ query: "审核" });
  t.mock.timers.tick(0);
  calls[0].resolve({ hits: [hit("before")] });
  await flush();
  search.search({ query: "审核", fromDate: "2026-03-04", toDate: "2026-03-01" });
  assert.match(state.error!, /起始时间/);
  assert.equal(state.retryable, undefined);
  assert.deepEqual(state.hits, []);
  search.retry();
  t.mock.timers.tick(0);
  assert.equal(calls.length, 1);
});

test("highlight spans are literal and preserve the original Unicode string", () => {
  assert.deepEqual(splitBotSearchHighlight("🐢报错A.B", "a.b"), [
    { text: "🐢报错", match: false }, { text: "A.B", match: true },
  ]);
  assert.deepEqual(splitBotSearchHighlight("结果：İSTANBUL 结果", "i\u0307s"), [
    { text: "结果：", match: false },
    { text: "İS", match: true },
    { text: "TANBUL 结果", match: false },
  ]);
  assert.deepEqual(splitBotSearchHighlight("结果：1。结果：2。", "结果"), [
    { text: "结果", match: true }, { text: "：1。", match: false },
    { text: "结果", match: true }, { text: "：2。", match: false },
  ]);
});
