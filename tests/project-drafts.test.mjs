import test from "node:test";
import assert from "node:assert/strict";
import {
  commitProjectDraft,
  changeDraftPictures,
  editMessageDraft,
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

test("a first chat draft survives room pruning and clearing it leaves no empty room", () => {
  const text = "  未发送\n两行  ";
  for (const mode of ["primary", "team"]) {
    const room = editMessageDraft(fresh(mode), "chatDraft", text);
    const [restored] = JSON.parse(JSON.stringify(retainProjectThreads([room]))).map(restoreThread);
    assert.equal(restored.chatDraft, text);
    assert.equal(restored.seed, undefined);
    assert.equal(restored.followupDraft, undefined);
    assert.deepEqual(restored.rows, []);
    assert.deepEqual(retainProjectThreads([editMessageDraft(restored, "chatDraft", "")]), []);
  }
});

test("late pictures use the latest text in the originating composer and leave goals alone", () => {
  const goal = draft({ seed: "新任务目标" });
  const job = { view: { status: "working" } };
  const running = { ...commitProjectDraft(goal), job, seed: undefined };
  for (const [origin, field] of [[fresh("primary"), "chatDraft"], [running, "followupDraft"]]) {
    const edited = editMessageDraft(origin, field, "加载时更新");
    const pictured = changeDraftPictures(edited, origin, ["photo"]);
    assert.deepEqual(pictured.pictureDraft, { ids: ["photo"], caption: "加载时更新" });
    assert.equal(pictured[field], undefined);
    const typed = editMessageDraft(pictured, field, "移除图片后仍保留");
    const removed = changeDraftPictures(typed, typed, undefined);
    assert.equal(removed[field], "移除图片后仍保留");
    assert.equal(removed.pictureDraft, undefined);
    assert.equal(changeDraftPictures(removed, pictured, ["photo", "late"]), removed);
  }
  const first = changeDraftPictures(goal, goal, ["photo"]);
  assert.equal(first.seed, goal.seed);
  assert.equal(first.pictureDraft.caption, "");
  const nextGoal = { ...running, job: undefined, seed: "下一轮" };
  assert.equal(changeDraftPictures(nextGoal, running, ["late"]), nextGoal);
});
