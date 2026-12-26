import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AGENT_RESPONSE_LIMIT,
  MAX_AGENT_RESPONSE_LIMIT,
  MIN_AGENT_RESPONSE_LIMIT,
  initialConfig,
  member,
  normalizeAgentResponseLimit,
  parseAgentResponseLimitDraft,
  restoreProject,
} from "../src/agents/projects/schema.ts";

const route = {
  id: "route-response-limit",
  provider: "test",
  engine: "direct",
  model: "test/model",
  base: "http://127.0.0.1:1/v1",
  auth: "none",
};

test("new members default to 5000 Unicode characters and custom values persist", () => {
  const created = member(route);
  assert.equal(created.responseLimit, DEFAULT_AGENT_RESPONSE_LIMIT);
  const project = {
    id: "p",
    name: "项目",
    path: "D:/project",
    config: {
      ...initialConfig([route], "develop"),
      members: [{ ...created, responseLimit: 10_000 }],
    },
  };
  const restored = restoreProject(project);
  assert.equal(restored.config.members[0].responseLimit, 10_000);
  assert.equal(restoreProject(restored), restored);
});

test("legacy or invalid values fall back to the default, with explicit bounds", () => {
  assert.equal(normalizeAgentResponseLimit(undefined), DEFAULT_AGENT_RESPONSE_LIMIT);
  assert.equal(normalizeAgentResponseLimit(0), DEFAULT_AGENT_RESPONSE_LIMIT);
  assert.equal(normalizeAgentResponseLimit(MIN_AGENT_RESPONSE_LIMIT), MIN_AGENT_RESPONSE_LIMIT);
  assert.equal(normalizeAgentResponseLimit(MAX_AGENT_RESPONSE_LIMIT), MAX_AGENT_RESPONSE_LIMIT);
  assert.equal(normalizeAgentResponseLimit(MAX_AGENT_RESPONSE_LIMIT + 1), DEFAULT_AGENT_RESPONSE_LIMIT);
  assert.equal(normalizeAgentResponseLimit(10_000), 10_000);
});

test("the editor keeps intermediate text and validates only on blur/save", () => {
  assert.deepEqual(parseAgentResponseLimitDraft(""), { error: "请输入字符数上限" });
  assert.deepEqual(parseAgentResponseLimitDraft("255"), { error: "有效范围为 256–65536" });
  assert.deepEqual(parseAgentResponseLimitDraft("256"), { value: 256 });
  assert.deepEqual(parseAgentResponseLimitDraft("10000"), { value: 10000 });
  assert.deepEqual(parseAgentResponseLimitDraft(" 10000 "), { value: 10000 });
  assert.deepEqual(parseAgentResponseLimitDraft("10.5"), { error: "请输入整数" });
  assert.deepEqual(parseAgentResponseLimitDraft("1e4"), { error: "请输入整数" });
  assert.deepEqual(parseAgentResponseLimitDraft(String(MAX_AGENT_RESPONSE_LIMIT + 1)), {
    error: "有效范围为 256–65536",
  });
});
