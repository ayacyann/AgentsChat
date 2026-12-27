import test from "node:test";
import assert from "node:assert/strict";
import {
  commitProjectDraft,
  fresh,
  recordProjectDraftError,
  retainProjectThreads,
  restoreThread,
  threadHasProjectContent,
} from "../src/agents/sessions.ts";

const draft = (overrides = {}) => ({
  ...fresh("team"),
  draftProjectId: "project-a",
  ...overrides,
});

test("multiple unused project starts do not become persisted rooms", () => {
  const emptyA = draft();
  const emptyB = draft();
  const withGoal = draft({ seed: "保留这个目标" });
  assert.equal(threadHasProjectContent(emptyA), false);
  assert.deepEqual(retainProjectThreads([emptyA, emptyB, withGoal]), [withGoal]);
  assert.deepEqual(retainProjectThreads([emptyA, emptyB], emptyB.id), [emptyB]);
});

test("cancelled empty draft can be removed without touching a historical task", () => {
  const historical = {
    ...fresh("team"),
    projectId: "project-a",
    job: { view: { status: "cancelled" } },
  };
  const empty = draft();
  const kept = [historical, empty].filter((room) => room.id !== empty.id);
  assert.deepEqual(kept, [historical]);
  assert.equal(historical.projectId, "project-a");
});

test("first submission commits one draft and duplicate submission is idempotent", () => {
  const original = draft({ seed: "首发目标" });
  const committed = commitProjectDraft(original, 123, original.seed);
  assert.equal(committed.projectId, "project-a");
  assert.equal(committed.draftProjectId, undefined);
  assert.equal(committed.draftError, undefined);
  assert.equal(committed.draftSubmittedAt, 123);
  assert.strictEqual(commitProjectDraft(committed, 456), committed);
});

test("planning failure stays with the same recoverable draft", () => {
  const original = draft({ seed: "网络失败后仍可重试" });
  const failed = recordProjectDraftError(original, "网络不可用");
  assert.equal(failed.id, original.id);
  assert.equal(failed.seed, original.seed);
  assert.equal(failed.draftError, "网络不可用");
  assert.equal(threadHasProjectContent(failed), true);
  assert.equal(recordProjectDraftError(failed, "").draftError, undefined);
});

test("non-empty draft and existing history survive a storage round trip", () => {
  const savedDraft = draft({ seed: "重启后继续", draftError: "规划失败" });
  const history = {
    ...fresh("team"),
    projectId: "project-a",
    rows: [{ text: "历史消息", kind: "user" }],
  };
  const restored = JSON.parse(JSON.stringify([savedDraft, history])).map(restoreThread);
  assert.equal(restored[0].draftProjectId, "project-a");
  assert.equal(restored[0].seed, "重启后继续");
  assert.equal(restored[0].draftError, "规划失败");
  assert.equal(restored[1].projectId, "project-a");
  assert.equal(restored[1].rows[0].text, "历史消息");
});
