import assert from "node:assert/strict";
import test from "node:test";
import { checkLabel, checksByFile } from "../src/agents/projects/preconditions.ts";

const check = (task, operation = "读取", status = "passed", path = "index.html") =>
  ({ task, operation, status, path, checked: 100 + task, evidence: `证据 ${task} ${operation}` });

test("six checks on one file keep every task, operation and piece of evidence", () => {
  const items = [check(1), check(2), check(2, "写入", "failed"), check(3), check(4), check(5)];
  const original = structuredClone(items);
  const files = checksByFile(items);
  assert.equal(files.length, 1);
  assert.equal(files[0].path, "index.html");
  assert.equal(files[0].operations, "读取 5 项 · 写入 1 项");
  assert.equal(files[0].primary, items[2]);
  assert.deepEqual(files[0].checks, original);
  assert.deepEqual(items, original);
});

test("matching names in separate folders stay distinct, and unresolved checks outrank pending or passed", () => {
  const items = [
    check(1), check(1, "读取", "passed", "demo/index.html"),
    check(2, "读取", "candidate"), check(3, "读取", "blocked"),
    check(4, "读取", "candidate", "demo/index.html"),
  ];
  const [a, b] = checksByFile(items);
  assert.equal(a.primary.status, "blocked");
  assert.equal(b.primary.status, "candidate");
  assert.deepEqual(a.checks, [items[0], items[2], items[3]]);
  assert.deepEqual(b.checks, [items[1], items[4]]);
  const [other] = checksByFile([check(1), check(2, "读取", "unrecognized")]);
  assert.equal(checkLabel(other.primary.status), "未知");
  assert.deepEqual(checksByFile([]), []);
});
