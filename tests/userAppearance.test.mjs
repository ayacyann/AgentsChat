import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_USER_NAME,
  MAX_USER_NAME_LENGTH,
  normalizeUserName,
} from "../src/agents/projects/schema.ts";

test("用户名称默认值和持久化前规范化", () => {
  assert.equal(DEFAULT_USER_NAME, "用户");
  assert.equal(normalizeUserName(""), DEFAULT_USER_NAME);
  assert.equal(normalizeUserName("  林  "), "林");
  assert.equal(normalizeUserName(null), DEFAULT_USER_NAME);
  assert.equal(normalizeUserName("界".repeat(MAX_USER_NAME_LENGTH + 3)), "界".repeat(MAX_USER_NAME_LENGTH));
});
