// A no-quota test service for the installed desktop application and CLI.
// The listener has no upstream. It accepts synthetic messages only.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

export async function loopbackFixture() {
  const id = "workbuddy/glm-5.3-flash";
  const calls = [];
  let mode = "ok";
  const server = createServer(async (req, res) => {
    const respond = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/v1/models" && req.method === "GET") {
      if (mode === "locked") return respond(401, { error: "token required" });
      if (mode === "broken") return respond(200, { other: true });
      const data = [
        { id, owned_by: "workbuddy" },
        { id: "auto/glm-5.3-flash", owned_by: "workbuddy" },
        { id: "spoof/glm", owned_by: "workbuddy" },
      ];
      return respond(200, { data: mode === "empty" ? [] : data });
    }
    if (req.url !== "/v1/chat/completions" || req.method !== "POST")
      return respond(404, {});
    let raw = "";
    for await (const c of req) raw += c;
    try {
      const body = JSON.parse(raw);
      const text = body.messages.at(-1).content;
      const code = text.match(/AC[0-9A-F]{6}/)?.[0];
      calls.push({
        valid:
          !!code &&
          body.model === id &&
          body.messages.length === 2 &&
          !body.tools &&
          !raw.includes("<user_info>") &&
          !body.stream,
        authorized: req.headers.authorization === "Bearer " + key,
      });
      if (!code) return respond(422, {});
      return respond(200, {
        id: "chatcmpl-test",
        model: mode === "swapped" ? "other/model" : id,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: code },
            finish_reason: "stop",
          },
        ],
      });
    } catch {
      return respond(400, {});
    }
  });
  const key = randomUUID();
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const host = "127.0.0.1:" + server.address().port;
  const base = "http://" + host + "/v1";
  async function run(call, detected) {
    try {
      for (const [state, expected] of [
        ["locked", "auth"],
        ["broken", "error"],
        ["empty", "online"],
        ["ok", "online"],
      ]) {
        mode = state;
        const gateway = await call("inspect_magpie");
        assert.equal(gateway.base, base);
        assert.equal(gateway.status, expected);
        assert.deepEqual(gateway.models, state === "ok" ? [id] : []);
      }
      assert.equal(calls.length, 0);
      const route = {
        id: "check-" + randomUUID(),
        base,
        engine: "direct",
        auth: "none",
        model: id,
        viaMagpie: true,
      };
      const messages = [{ role: "user", content: "AC0AB9EF" }];
      const post = (override = {}) =>
        call("route_chat", { route: { ...route, ...override }, messages });
      for (const state of ["locked", "empty", "broken"]) {
        mode = state;
        await assert.rejects(post(), /Magpie/);
      }
      mode = "ok";
      await assert.rejects(post({ id: "linked-codex-stale" }), /绑定已变化/);
      await assert.rejects(
        post({ base: "http://127.0.0.1:1/v1" }),
        /地址已更改/,
      );
      assert.equal(calls.length, 0);
      const custom = { ...route, auth: "bearer", viaMagpie: false };
      const keys = async () =>
        (await call("credential_status", { routes: [custom] }))[custom.id];
      assert.equal(await keys(), false);
      try {
        await call("route_secret", { route: custom, secret: key });
        assert.equal(await keys(), true);
        assert.equal(await post(custom), "AC0AB9EF");
        assert.equal(calls.length, 1);
        assert.equal(calls[0].authorized, true);
      } finally {
        await call("route_secret", { route: custom, secret: null });
      }
      assert.equal(await keys(), false);
      console.log(
        "PASS dynamic port, gateway auth, invalid JSON shape, owner filter, no inference during inspection, stale port/binding, system credential creation and removal",
      );
      if (detected.grok) {
        for (const state of ["ok", "swapped"]) {
          mode = state;
          calls.length = 0;
          if (mode === "ok")
            assert.equal(await post({ engine: "grok" }), "AC0AB9EF");
          else
            await assert.rejects(
              post({ engine: "grok" }),
              /模型与指定模型不一致/,
            );
          assert.deepEqual(calls, [{ valid: true, authorized: false }]);
        }
        console.log(
          "PASS Grok Build: one authorized model turn, no title, dashboard or tools, swapped model rejected",
        );
      }
      close();
      assert.equal((await call("inspect_magpie")).status, "offline");
      console.log("PASS stopped gateway recognized");
    } finally {
      close();
    }
  }
  function close() {
    server.close();
    server.closeAllConnections();
  }
  return { host, run, close };
}
