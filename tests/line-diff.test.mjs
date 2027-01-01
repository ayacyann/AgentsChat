import test from "node:test";
import assert from "node:assert/strict";
import { computeLineDiff, groupDiffHunks, toSplitRows } from "../src/agents/projects/lineDiff.ts";
import { tokenizeCode, supportsHighlight } from "../src/components/codeHighlight.ts";
import { formatSoloMarkdown } from "../src/agents/exportMarkdown.ts";

test("computeLineDiff keeps unchanged middle lines as context instead of replacing whole file", () => {
  const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
  const afterLines = before.split("\n");
  afterLines[1] = "line 2 edited";
  afterLines[18] = "line 19 edited";
  const after = afterLines.join("\n");

  const diff = computeLineDiff(before, after);
  assert.equal(diff.filter((d) => d.kind === "del").length, 2);
  assert.equal(diff.filter((d) => d.kind === "add").length, 2);
  assert.equal(diff.filter((d) => d.kind === "context").length, 18);

  const hunks = groupDiffHunks(diff, 2);
  assert.ok(hunks.some((h) => h.kind === "gap" && h.count > 5), "middle unchanged lines should collapse into a gap");
});

test("computeLineDiff exact single-line replacement keeps exact line numbers", () => {
  const diff = computeLineDiff("原始文字", "候选文字");
  assert.deepEqual(diff, [
    { kind: "del", text: "原始文字", oldLine: 1 },
    { kind: "add", text: "候选文字", newLine: 1 },
  ]);
  const split = toSplitRows(diff);
  assert.equal(split.length, 1);
  assert.equal(split[0].left?.text, "原始文字");
  assert.equal(split[0].right?.text, "候选文字");
});

test("tokenizeCode highlights keywords, strings, comments and numbers without altering source text", () => {
  assert.equal(supportsHighlight("ts"), true);
  assert.equal(supportsHighlight("rust"), true);
  assert.equal(supportsHighlight("unknown-lang"), false);

  const sample = `// note\nconst answer = 42;\nconst label = "ok";`;
  const tokens = tokenizeCode(sample, "ts");
  assert.equal(tokens.map((t) => t.value).join(""), sample);
  assert.ok(tokens.some((t) => t.kind === "comment"));
  assert.ok(tokens.some((t) => t.kind === "keyword" && t.value === "const"));
  assert.ok(tokens.some((t) => t.kind === "number" && t.value === "42"));
  assert.ok(tokens.some((t) => t.kind === "string" && t.value === '"ok"'));
});

test("formatSoloMarkdown skips runtime status rows and preserves user/assistant order", () => {
  const route = { id: "r1", engine: "direct", model: "gpt-test", provider: "openai", base: "", auth: "bearer" };
  const thread = {
    id: "t1",
    mode: "primary",
    lead: "primary",
    slots: { primary: route },
    title: "测试导出",
    rows: [
      { kind: "user", text: "你好" },
      { kind: "runtime", text: "正在回复", phaseStatus: "completed" },
      { kind: "reply", model: "primary", text: "你好！有什么可以帮你？" },
    ],
  };
  const md = formatSoloMarkdown(thread, () => "TestModel");
  assert.match(md, /^# 测试导出/m);
  assert.match(md, /## 用户\s+你好/);
  assert.match(md, /## TestModel\s+你好！有什么可以帮你？/);
  assert.doesNotMatch(md, /正在回复/);
});
