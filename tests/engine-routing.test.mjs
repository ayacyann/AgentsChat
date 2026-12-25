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
  isMagpie,
  magpieBase,
  launchCommand,
} from "../src/agents/engines.ts";

import {
  fresh,
  restoreThread,
  retainSavedSelections,
  webOptions,
} from "../src/agents/sessions.ts";
import { projectRoutes } from "../src/agents/projects/schema.ts";
import { models } from "../src/agents/workbuddy.ts";
import { direct } from "./sample-pool.mjs";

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
test("discovery never subscribes a new profile to gateway models or bindings", () => {
  assert.deepEqual(fresh().slots, {});
  const candidates = quickRoutes(reports);
  assert.deepEqual(
    candidates.map((r) => r.id),
    ["native-codex", "native-antigravity", "native-qoder"],
  );
  assert.equal(candidates.filter(isMagpie).length, 0);
  assert.equal(projectRoutes(candidates, reports).filter(isMagpie).length, 0);
  assert.deepEqual(
    projectRoutes([...candidates, proxy], reports).filter(isMagpie),
    [proxy],
  );
  assert.deepEqual(webOptions(gateway), []);
  assert.deepEqual(
    webOptions({ ...gateway, models: [models[1]] }).map((r) => r.model),
    [models[1]],
  );
  assert.deepEqual(webOptions({ ...gateway, status: "offline", models }), []);
  const bound = { ...proxy, id: "linked-legacy" };
  assert.equal(disabledReason(bound, reports, gateway), "");
  assert.match(
    disabledReason(bound, reports, { ...gateway, bindings: {} }),
    /绑定已变化/,
  );
  assert.equal(
    disabledReason(proxy, reports, { ...gateway, bindings: {} }),
    "",
  );
});
test("upgrade removes unused examples, preserves old replies and never guesses a route", () => {
  const old = {
    id: "old",
    mode: "team",
    lead: models[1],
    slots: { [models[0]]: direct[0], [models[1]]: direct[1] },
    rows: [],
  };
  assert.deepEqual(restoreThread(old).slots, {});
  const t = restoreThread({
    ...old,
    rows: [{ text: "task" }, { text: "reply", model: models[1] }],
  });
  assert.equal(t.lead, "secondary");
  assert.equal(t.slots[t.rows[1].model].model, models[1]);
  assert.deepEqual(restoreThread(t), t);
  assert.deepEqual(restoreThread({ ...old, mode: models[0] }).slots, {
    primary: direct[0],
  });
  assert.deepEqual(
    retainSavedSelections([], [], () => false),
    [],
  );
  assert.deepEqual(
    retainSavedSelections(
      [proxy],
      [...direct, ...direct],
      (r) => r.id === "magpie-1",
    ),
    [proxy, direct[0]],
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
  assert.equal(launchCommand("claude"), "claude auth login");
  assert.equal(launchCommand("antigravity"), "agy login");
  assert.equal(launchCommand("codex"), "codex login");
  for (const id of clientIds) {
    const command = launchCommand(id, {
      path: "C:/private/path/to/client.exe",
      host: "node.exe",
    });
    assert.match(command, /^[a-z0-9-]+(?: [a-z0-9-]+)*$/, id);
  }
});

test("native discovery and saved selection are separate, client lists are hints", () => {
  const sol = projectRoutes(quickRoutes(reports), reports).find(
    (r) => r.model === "sol",
  );
  assert(sol && sol.id.startsWith("catalog-codex-"));
  assert.deepEqual(
    retainSavedSelections([], [sol, sol], () => false),
    [sol],
  );
  assert.deepEqual(
    retainSavedSelections([], [sol], () => true),
    [],
  );
  for (const catalog of ["client", "config"]) {
    const other = fromClient("codex", "unlisted", "manual");
    assert.equal(
      disabledReason(other, { codex: { ...reports.codex, catalog } }, gateway),
      "",
    );
  }
});
