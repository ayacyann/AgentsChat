import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  coverage,
  purposes,
  summarizeAcceptanceUsage,
  usageReport,
} from "../src/agents/projects/usage.ts";

test("acceptance-usage-missing-fields", () => {
  const result = summarizeAcceptanceUsage({});
  assert.equal(result.totalTokens, 0);
  assert.equal(result.tokenLabel, "暂无用量");
  assert.equal(result.verifiedCount, 0);
  assert.equal(result.unverifiedCount, 0);
  assert.equal(result.failedCount, 0);
  assert.equal(result.verdictLabel, "待核验");
});

test("acceptance-usage-negative-and-unverified", () => {
  const result = summarizeAcceptanceUsage({"inputTokens":-10,"outputTokens":20,"items":[{"status":"pass"},{"status":"unverified"}]});
  assert.equal(result.totalTokens, 20);
  assert.equal(result.tokenLabel, "20 Token");
  assert.equal(result.verifiedCount, 1);
  assert.equal(result.unverifiedCount, 1);
  assert.equal(result.failedCount, 0);
  assert.equal(result.verdictLabel, "存在未核验项");
});

test("acceptance-usage-failed-blocker", () => {
  const result = summarizeAcceptanceUsage({"inputTokens":1200,"outputTokens":800,"items":[{"status":"pass"},{"status":"fail"}]});
  assert.equal(result.totalTokens, 2000);
  assert.equal(result.tokenLabel, `${(2000).toLocaleString("zh-CN")} Token`);
  assert.equal(result.verifiedCount, 1);
  assert.equal(result.unverifiedCount, 0);
  assert.equal(result.failedCount, 1);
  assert.equal(result.verdictLabel, "需修复阻断项");
});

test("acceptance-usage-boundary-clamping-and-nullish-input", () => {
  const nullResult = summarizeAcceptanceUsage(null);
  assert.deepEqual(nullResult, {
    totalTokens: 0,
    tokenLabel: "暂无用量",
    verifiedCount: 0,
    unverifiedCount: 0,
    failedCount: 0,
    verdictLabel: "待核验",
  });

  const nonFiniteResult = summarizeAcceptanceUsage({
    inputTokens: Number.NaN,
    outputTokens: Number.NEGATIVE_INFINITY,
    totalTokens: Number.POSITIVE_INFINITY,
  });
  assert.equal(nonFiniteResult.totalTokens, 0);
  assert.equal(nonFiniteResult.tokenLabel, "暂无用量");
  assert.equal(nonFiniteResult.verdictLabel, "待核验");

  const splitVsTotal = summarizeAcceptanceUsage({
    inputTokens: 120,
    outputTokens: 80,
    totalTokens: 150,
    items: [{ status: "pass" }, { status: "VERIFIED" }, { state: " ok " }],
  });
  assert.equal(splitVsTotal.totalTokens, 200);
  assert.equal(splitVsTotal.tokenLabel, "200 Token");
  assert.equal(splitVsTotal.verifiedCount, 3);
  assert.equal(splitVsTotal.unverifiedCount, 0);
  assert.equal(splitVsTotal.failedCount, 0);
  assert.equal(splitVsTotal.verdictLabel, "已核验");
});

test("acceptance-usage-verdict-priority-and-call-deduplication", () => {
  const result = summarizeAcceptanceUsage({
    calls: [
      {
        runId: "current",
        callId: "c1",
        label: "作者",
        member: 1,
        purpose: "execute",
        sent: true,
        result: "pending",
        tokens: { total: 10 },
      },
      {
        runId: "current",
        callId: "c1",
        label: "作者",
        member: 1,
        purpose: "execute",
        sent: true,
        result: "ok",
        tokens: { total: 60, input: 40, output: 20 },
      },
      {
        runId: "current",
        callId: "c2",
        label: "审查",
        member: 2,
        purpose: "review",
        sent: false,
        result: "ok",
        tokens: { total: 999 },
      },
      {
        runId: "current",
        callId: "c3",
        label: "审查",
        member: 2,
        purpose: "review",
        sent: true,
        result: "ok",
        tokens: { input: 30, output: 15 },
      },
    ],
    items: [
      { status: "passed" },
      { status: "pending" },
      {},
      { state: "blocker" },
    ],
  });

  assert.equal(result.totalTokens, 105);
  assert.equal(result.tokenLabel, "105 Token");
  assert.equal(result.verifiedCount, 1);
  assert.equal(result.unverifiedCount, 2);
  assert.equal(result.failedCount, 1);
  assert.equal(result.verdictLabel, "需修复阻断项");
});

test("usage-module-preserves-existing-exports", () => {
  assert.equal(typeof usageReport, "function");
  assert.equal(typeof coverage, "function");
  assert.equal(typeof purposes, "object");
  assert.ok(purposes !== null && Object.keys(purposes).length > 0);
});

test("acceptance-component-binds-summary-classes-and-compatible-exports", () => {
  const acceptanceSource = readFileSync(
    new URL("../src/agents/projects/Acceptance.tsx", import.meta.url),
    "utf8",
  );
  assert.match(acceptanceSource, /\bsummarizeAcceptanceUsage\b/);
  assert.match(acceptanceSource, /from\s+["']\.\/usage["']/);
  assert.match(acceptanceSource, /\bux-summary-strip\b/);
  assert.match(acceptanceSource, /\bux-verdict-pill\b/);
  assert.match(acceptanceSource, /\bux-usage-metric\b/);
  assert.match(acceptanceSource, /export\s+(?:function|const)\s+Acceptance\b/);
  assert.match(acceptanceSource, /export\s+(?:function|const)\s+CaseOptions\b/);
  assert.match(acceptanceSource, /export\s+(?:function|const)\s+reviewWarning\b/);
  assert.match(acceptanceSource, /<details\b[\s\S]{0,200}\bacceptance-editor\b/);
  assert.match(acceptanceSource, /\busage\?\s*:/);
});
