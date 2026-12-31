import assert from "node:assert/strict";
import test from "node:test";
import {
  restoreSoloChat, outstandingSoloRequest, settleSoloRequest, threadActivity, soloHistory,
} from "../src/agents/sessions.ts";

const user = { text: "合成提问", kind: "user", id: "ask", time: 104, imageIds: ["original"] };
const running = { kind: "runtime", model: "primary", phaseStatus: "running", time: 102,
  text: "模型 正在回复", runKey: "legacy-key" };
const reply = { kind: "reply", model: "primary", text: "已收到的答复", time: 130 };
const room = { id: "a", mode: "primary", lead: "primary", slots: {}, rows: [user, running],
  chatDraft: "未发送\n第二行", title: "历史标题" };

test("旧单聊重启仅中断运行记录，保留消息、草稿、时间和原始输入对象", () => {
  const restored = restoreSoloChat(room, true);
  assert.deepEqual(threadActivity(restored), { state: "interrupted", label: "已中断" });
  assert.deepEqual(restored.rows[0], user);
  assert.equal(restored.rows.length, 2);
  assert.equal(restored.rows[1].text, "模型 已中断");
  assert.equal(restored.rows[1].time, 102);
  assert.equal(restored.chatDraft, room.chatDraft);
  assert.equal(running.phaseStatus, "running");
  assert.deepEqual(restoreSoloChat(restored, true), restored);
  const old = restoreSoloChat({ ...room, mode: "secondary", rows: [user, { ...running, runKey: undefined, phaseStatus: undefined }] }, true);
  assert.equal(threadActivity(old).label, "已中断");
});

test("按轮次和请求编号认领答复，不用下一轮答复补齐前一轮", () => {
  const old = { ...running, phaseStatus: undefined, runKey: undefined };
  const rows = [user, old, user, running, reply];
  const restored = restoreSoloChat({ ...room, rows }, true);
  assert.deepEqual(restored.rows.filter(r => r.kind === "runtime").map(r => r.phaseStatus), ["interrupted", "completed"]);
  assert.equal(threadActivity(restored).state, "completed");
  assert.deepEqual(soloHistory(restored.rows), [user, reply]);
  assert.equal(restoreSoloChat({ ...room, rows: [user, running, { ...reply, runKey: "different" }] }, true).rows[1].phaseStatus, "interrupted");
});

test("原生存活检查只关联本轮真实 requestId，过期结果不能影响新请求或新输入", () => {
  const pending = { ...room, rows: [user, { ...running, requestId: "registered" }] };
  const t = restoreSoloChat(pending, true);
  assert.equal(outstandingSoloRequest(t), "registered");
  assert.equal(threadActivity(t).state, "running");
  const target = { roomId: t.id, id: "registered" };
  assert.equal(settleSoloRequest(t, { ...target, id: running.runKey }, { status: "missing" }), t);
  const edited = { ...t, chatDraft: undefined, pictureDraft: { ids: ["draft"], caption: "核对期间输入" } };
  const interrupted = settleSoloRequest(edited, target, { status: "missing" });
  assert.deepEqual(interrupted.pictureDraft, edited.pictureDraft);
  assert.equal(threadActivity(interrupted).label, "已中断");
  assert.equal(outstandingSoloRequest(interrupted), undefined);
  assert.equal(settleSoloRequest(interrupted, target, { status: "stopped" }), interrupted);
  assert.equal(threadActivity(settleSoloRequest(t, target, { status: "stopped" })).label, "已停止");
  assert.equal(threadActivity(restoreSoloChat(pending, false)).label, "已中断");
});

test("最终答复按原房间与请求编号写入一次，历史、图文草稿及完整正文保留", () => {
  const target = { roomId: room.id, id: "long" };
  const t = { ...room, mode: "secondary", chatDraft: undefined,
    pictureDraft: { ids: ["draft-photo"], caption: "未发送\n第二行" },
    rows: [user, reply, user, { ...running, model: "secondary", requestId: target.id, runKey: "long:单聊:secondary" }] };
  const result = { status: "completed", time: 300, elapsed: 196, text: "开头\n" + "合成正文🙂".repeat(5000) + "\n结尾\n" };
  const restored = settleSoloRequest(t, target, result);
  assert.equal(restored.rows.length, t.rows.length + 1);
  assert.equal(restored.pictureDraft, t.pictureDraft);
  assert.deepEqual(restored.rows.slice(0, -2), t.rows.slice(0, -1));
  assert.equal(restored.rows.at(-2).phaseStatus, "completed");
  assert.equal(restored.rows.at(-2).requestId, undefined);
  assert.equal(restored.rows.at(-1).id, target.id);
  assert.equal(restored.rows.at(-1).runKey, t.rows.at(-1).runKey);
  assert.equal(restored.rows.at(-1).model, "secondary");
  assert.equal(restored.rows.at(-1).text, result.text);
  assert.equal(restored.rows.at(-1).time, result.time);
  assert.equal(restored.rows.at(-1).elapsed, result.elapsed);
  assert.equal(threadActivity(restored).state, "completed");
  assert.equal(settleSoloRequest(restored, target, result), restored);
  assert.equal(settleSoloRequest(restored, target, { status: "missing" }), restored);
  const reload = restoreSoloChat(JSON.parse(JSON.stringify(restored)), true);
  assert.equal(settleSoloRequest(reload, target, result), reload);
  assert.equal(soloHistory(reload.rows).filter(row => row.text === result.text).length, 1);
  assert.equal(t.rows.at(-1).phaseStatus, "running");
});

test("不同会话、后续请求和已停止的轮次拒收迟到结果", () => {
  const target = { roomId: room.id, id: "request-A" };
  const result = { status: "completed", text: "禁止错投", time: 440, elapsed: 200 };
  const pending = { ...room, rows: [user, { ...running, requestId: target.id }] };
  for (const t of [
    { ...pending, id: "another" },
    { ...pending, rows: [user, { ...running, requestId: "request-B" }] },
    { ...pending, projectId: "project" },
    { ...pending, mode: "team" },
    settleSoloRequest(pending, target, { status: "stopped" }),
    settleSoloRequest(pending, target, { status: "failed" }),
  ]) {
    assert.equal(settleSoloRequest(t, target, result), t);
    assert.equal(t.chatDraft, room.chatDraft);
    assert.equal(t.rows.length, 2);
  }
});

test("已完成、失败、主动停止、项目及协作记录不受中断恢复影响", () => {
  for (const phaseStatus of ["completed", "failed", "stopped", "interrupted"]) {
    const t = { ...room, rows: [user, { ...running, phaseStatus }] };
    assert.deepEqual(restoreSoloChat(t, true), t);
  }
  for (const extra of [{mode: "team"}, {projectId: "p"}, {draftProjectId: "p"}, {job: {}}, {jobHistory: [{}]}]) {
    const t = { ...room, ...extra };
    assert.equal(restoreSoloChat(t, true), t);
    assert.equal(outstandingSoloRequest(t), undefined);
  }
});

test("后续手动发送时保留已回复历史，不携带中断、停止和失败的旧请求或状态文本", () => {
  const history = [user, { ...running, phaseStatus: "completed" }, reply];
  for (const phaseStatus of ["interrupted", "stopped", "failed"]) {
    const t = [...history, { ...user, text: "不应自动带入" }, { ...running, phaseStatus }];
    assert.deepEqual(soloHistory(t), [user, reply]);
  }
});
