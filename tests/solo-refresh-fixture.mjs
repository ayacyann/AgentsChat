// Packaged desktop regression. No upstream, credentials, or provider calls.
// AGENTSCHAT_TEST_EXE=<packaged path> node tests/desktop-agents.mjs --solo-refresh
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fromMagpie } from "../src/agents/engines.ts";

export async function soloRefreshFixture() {
  const model = "workbuddy/glm-5.3-flash";
  const prompt = "合成单聊 " + randomUUID();
  const draft = "仅在本机保留\n未发送的第二行";
  const start = "正文开头\n" + "完整内容🙂".repeat(3000);
  const end = "\n最后一段\n";
  const posts = [];
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: model, owned_by: "workbuddy" }] }));
    }
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") return res.writeHead(404).end();
    const raw = [];
    for await (const chunk of req) raw.push(chunk);
    const body = JSON.parse(Buffer.concat(raw));
    const messages = body.messages.filter(m => m.role !== "system").map(m => m.content);
    const send = (content, finish_reason) => res.write("data: " + JSON.stringify({
      model, choices: [{ index: 0, delta: { content }, finish_reason }],
    }) + "\n\n");
    posts.push({ messages, res, send });
    if (!body.stream || body.model !== model || messages[0] !== prompt) return res.writeHead(400).end();
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    send(posts.length === 1 ? "<think>不进入公开记录</think>" + start : "尚未完成的部分");
    // Only the test can finish the response, after the new page is watching.
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const host = "127.0.0.1:" + server.address().port;
  const base = "http://" + host + "/v1";
  async function run(call, _inventory, page) {
    const route = fromMagpie("direct", model, randomUUID(), base);
    const room = { id: randomUUID(), mode: "primary", lead: "primary", slots: { primary: route }, rows: [] };
    const button = name => page.getByRole("button", { name, exact: true });
    const input = page.getByLabel("输入消息", { exact: true });
    const read = () => page.evaluate(id => JSON.parse(localStorage["agentschat.rooms.2"]).find(t => t.id === id), room.id);
    const reload = async () => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await input.waitFor();
      assert.equal(await input.inputValue(), draft);
    };
    const wait = async check => {
      for (let i = 0; i < 100; i++) {
        if (await check()) return;
        await delay(60);
      }
      assert.fail("Timed out waiting for the expected native chat state");
    };
    await page.locator(".shell").waitFor();
    assert.equal((await call("inspect_magpie")).base, base);
    await page.evaluate(({ room, route }) => {
      if (JSON.parse(localStorage["agentschat.rooms.2"] || "[]").length) throw Error("Expected an empty test profile");
      localStorage["agentschat.routes"] = JSON.stringify([route]);
      localStorage["agentschat.rooms.2"] = JSON.stringify([room]);
      localStorage["agentschat.active-room.1"] = JSON.stringify(room.id);
    }, { room, route });
    await page.reload();
    const send = async (text, count) => {
      await input.fill(text);
      await button("发送").click();
      await button("停止生成").waitFor();
      await input.fill(draft);
      await wait(async () => posts.length === count && (await read()).chatDraft === draft);
      const request = { roomId: room.id, id: (await read()).rows.at(-1).requestId };
      assert.equal((await call("route_chat_result", request)).status, "running");
      return request;
    };

    const request = await send(prompt, 1);
    await wait(async () => (await call("route_live", { id: request.id, known: 0 }))?.clipped);
    await reload();
    await reload();
    await page.getByText("原请求仍在运行", { exact: false }).first().waitFor();
    assert.equal(await page.locator(".agent-reply").count(), 0);
    // Fail the history write only on this page. The receipt must stay readable.
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "agentschat.rooms.2" && value.includes("最后一段")) throw new DOMException("", "QuotaExceededError");
        return original.call(this, key, value);
      };
    });
    posts[0].send(end, "stop");
    posts[0].res.end("data: [DONE]\n\n");
    await page.getByRole("alert").filter({ hasText: "本地存储已满" }).waitFor();
    assert.equal((await read()).rows.at(-1).phaseStatus, "running");
    assert.equal((await call("route_chat_result", { ...request, roomId: randomUUID() })).status, "missing");
    const result = await call("route_chat_result", request);
    assert.equal(result.status, "completed");
    assert.equal(result.text, start + end);
    await reload();
    await wait(async () => (await call("route_chat_result", request)).status === "missing");
    await reload();
    const stored = (await read()).rows;
    assert.equal(stored[1].phaseStatus, "completed");
    assert.deepEqual(stored.filter(r => r.kind === "reply").map(r => r.text), [start + end]);
    assert.equal(stored[2].id, request.id);
    assert.equal(posts.length, 1);
    console.log("PASS clipped live preview, repeated reloads, failed save, complete public result persisted and acknowledged once");

    // A manual next turn includes the recovered answer once. Stopping after a
    // reload must discard the incomplete stream and keep the previous answer.
    const follow = await send("手动追加", 2);
    assert.deepEqual(posts[1].messages, [prompt, start + end, "手动追加"]);
    await reload();
    await button("停止生成").click();
    await page.locator(".runtime-row.phase-stopped").waitFor();
    await wait(async () => (await call("route_chat_result", follow)).status === "missing");
    await reload();
    assert.deepEqual((await read()).rows.slice(0, 3), stored);
    assert.equal((await read()).rows.at(-1).phaseStatus, "stopped");
    assert.equal(await page.locator(".agent-reply").count(), 1);
    assert.equal(posts.length, 2);
    console.log("PASS manual follow-up has one copy of the result, no draft send, stop after refresh discards partial text");

    const failed = await send("断流样本", 3);
    assert.deepEqual(posts[2].messages, [prompt, start + end, "断流样本"]);
    await reload();
    await button("停止生成").waitFor();
    posts[2].res.end(); // EOF without a final event is not a valid answer.
    await page.locator(".runtime-row.phase-failed").waitFor();
    await wait(async () => (await call("route_chat_result", failed)).status === "missing");
    await reload();
    const rows = (await read()).rows;
    assert.equal(rows.at(-1).phaseStatus, "failed");
    assert.deepEqual(rows.filter(r => r.kind === "reply").map(r => r.text), [start + end]);
    assert.equal(posts.length, 3);
    console.log("PASS truncated stream fails after reload, no partial reply or automatic retry");
  }
  return { host, run, close() { server.close(); server.closeAllConnections(); } };
}
