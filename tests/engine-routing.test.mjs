import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accountLabel,
  clientIds,
  clientProtocol,
  fromClient,
  fromMagpie,
  magpie,
  disabledReason,
  quickRoutes,
  canProxy,
  linkedId,
  magpieBase,
  launchCommand,
} from "../src/agents/engines.ts";

const m = "gemini-2/gemini-4-hydrogen",
  n = "gemini-2/gemini-4-neon";
const reports = {
  antigravity: { status: "login" },
  codex: { status: "authorized", models: [{ id: "sol", name: "Sol" }] },
  qoder: { status: "login" },
};
const gateway = {
  status: "online",
  base: magpie,
  models: [m, n],
  bindings: {
    antigravity: {
      selected: m,
      resolved: m,
      state: "active",
      automatic: false,
    },
  },
};
const proxy = fromMagpie("antigravity", m, "test");
const native = fromClient("antigravity", "@default", "local");
test("a native login and gateway authorization are independent", () => {
  assert.match(disabledReason(native, reports, gateway), /未登录/);
  assert.equal(disabledReason(proxy, reports, gateway), "");
  assert.match(
    disabledReason(proxy, reports, { ...gateway, status: "auth" }),
    /网关认证/,
  );
  assert.equal(
    disabledReason(fromClient("codex", "sol", "codex-sol"), reports, {
      ...gateway,
      status: "auth",
    }),
    "",
  );
  assert.match(
    disabledReason(
      fromClient("codex", "astra", "codex-astra"),
      reports,
      gateway,
    ),
    /账号目录中没有/,
  );
  assert.match(
    disabledReason(fromClient("qoder", "@default", "local"), reports, gateway),
    /请先登录/,
  );
  assert(!canProxy("qoder", gateway));
});
test("proxy status distinguishes missing, broken, stale and unavailable connections", () => {
  for (const [status, message] of [
    ["missing", /未找到/],
    ["scanning", /正在检测/],
    ["error", /自检异常/],
  ]) {
    assert.match(
      disabledReason(proxy, { antigravity: { status } }, gateway),
      message,
    );
  }
  assert.match(
    disabledReason(proxy, reports, {
      ...gateway,
      base: "http://127.0.0.1:9999/v1",
    }),
    /网关地址已变化/,
  );
  assert.match(
    disabledReason(proxy, reports, { ...gateway, models: [n] }),
    /未提供此模型/,
  );
  assert.match(
    disabledReason(proxy, reports, { ...gateway, status: "offline" }),
    /未连接/,
  );
  assert.match(
    disabledReason(proxy, reports, { ...gateway, status: "error" }),
    /目录不可读/,
  );
  assert(!canProxy("antigravity", { ...gateway, models: [] }));
});
test("only explicit valid bindings enter the pool, once, with an identity tied to the target", () => {
  const list = quickRoutes(reports, gateway);
  const id = linkedId("antigravity", m, gateway.base);
  const routes = list.filter((r) => r.id === id);
  assert.equal(routes.length, 1);
  assert.equal(routes[0].model, m);
  const changed = {
    ...gateway,
    bindings: {
      antigravity: {
        ...gateway.bindings.antigravity,
        selected: n,
        resolved: n,
      },
    },
  };
  assert(!quickRoutes(reports, changed).some((r) => r.id === id));
  assert(!quickRoutes(reports, gateway, [proxy]).some((r) => r.id === id));
  assert(
    !quickRoutes(reports, { ...gateway, models: [n] }).some((r) => r.id === id),
  );
  assert.notEqual(linkedId("antigravity", m, "http://127.0.0.1:3426/v1"), id);
  assert(
    !quickRoutes(reports, { ...gateway, status: "offline" }).some(
      (r) => r.id === id,
    ),
  );
});
test("custom credentials are checked by route without forcing native sign-in", () => {
  const external = {
    ...proxy,
    base: "https://example.invalid",
    auth: "gemini",
    viaMagpie: false,
  };
  assert.equal(
    disabledReason(
      external,
      reports,
      { ...gateway, status: "offline" },
      { test: true },
    ),
    "",
  );
  assert.match(
    disabledReason(external, reports, gateway, { test: false }),
    /凭据缺失/,
  );
  const secureLocal = { ...external, base: "http://127.0.0.1:3425" };
  assert.equal(
    disabledReason(
      secureLocal,
      reports,
      { ...gateway, status: "auth" },
      { test: true },
    ),
    "",
  );
});
test("only the appropriate CLI protocol receives an unversioned endpoint", () => {
  const base = "http://127.0.0.1:5000/v1";
  for (const e of Object.keys(clientProtocol)) {
    assert.equal(
      magpieBase(e, base),
      ["gemini", "claude", "antigravity"].includes(e)
        ? base.slice(0, -3)
        : base,
    );
    assert(canProxy(e, gateway));
  }
  assert.equal(clientIds.length, new Set(clientIds).size);
  assert.equal(clientIds.length, 21);
});
test("configuration evidence is distinct from successful authentication", () => {
  assert.equal(accountLabel({ status: "detected", setup: false }), "未见配置");
  assert.equal(accountLabel({ status: "detected", setup: true }), "配置待验证");
  assert.equal(accountLabel({ status: "detected" }), "状态待确认");
  assert.equal(accountLabel({ status: "login", setup: true }), "需登录");
  assert.equal(accountLabel({ status: "authorized" }), "已登录");
  assert.equal(
    launchCommand("claude", { path: "C:/local/it's here/claude.exe" }),
    "& 'C:/local/it''s here/claude.exe' auth login",
  );
});
