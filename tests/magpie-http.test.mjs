// Redirect only this isolated test worker's network entry points to a
// loopback server. Never bind the user's actual Magpie port.
import { test } from "node:test";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { once } from "node:events";
import { models } from "../src/agents/workbuddy.ts";

test(
  "web generation preserves one request, aborts a silent response and releases the slot",
  { timeout: 10000 },
  async (t) => {
    const model = models[0];
    const body = { model, messages: [{ role: "user", content: "fixture" }] };
    const received = [];
    const server = http.createServer(async (req, res) => {
      let data = "";
      for await (const part of req) data += part;
      received.push(JSON.parse(data));
      if (received.length === 1) {
        res.flushHeaders();
        return;
      }
      if (received.length === 2) {
        res.writeHead(429);
        res.end();
        return;
      }
      const response = Buffer.from(
        JSON.stringify({
          model,
          choices: [{ message: { content: "收到" }, finish_reason: "stop" }],
        }),
      );
      const cut = response.indexOf("收") + 1;
      res.write(response.subarray(0, cut));
      res.end(response.subarray(cut));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = "http://127.0.0.1:3425/v1/";
    const request = http.request;
    t.mock.method(globalThis, "fetch", async (url, options) => {
      assert.equal(url, origin + "models");
      assert.equal(options.redirect, "error");
      return Response.json({ data: [{ id: model, owned_by: "workbuddy" }] });
    });
    t.mock.method(http, "request", (url, options, callback) => {
      assert.equal(url, origin + "chat/completions");
      assert.equal(options.method, "POST");
      assert.equal(options.timeout, undefined);
      return request(
        "http://127.0.0.1:" + server.address().port + "/v1/chat/completions",
        options,
        callback,
      );
    });
    syncBuiltinESMExports();
    try {
      const { chat } = await import("../scripts/magpie.mjs");
      const controller = new AbortController();
      const pending = chat(body, controller.signal);
      await once(server, "request");
      await assert.rejects(chat(body), /正忙/);
      const stopped = assert.rejects(pending, /abort/i);
      controller.abort();
      await stopped;
      await assert.rejects(chat(body), /429/);
      const result = await chat(body);
      assert.equal(result.text, "收到");
      assert.deepEqual(received, Array(3).fill({ ...body, stream: false }));
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      server.closeAllConnections();
      server.close();
    }
  },
);
