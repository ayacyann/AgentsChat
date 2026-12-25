// Tests the actual WebView2 executable with synthetic, isolated providers.
// --long crosses both old wall-clock limits without changing the system clock.
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { liveHost, models } from "./live-host.mjs";
import { fromMagpie } from "../src/agents/engines.ts";

export async function monitorFixture() {
  if (process.argv.includes("--live-project"))
    return (await import("./project-live.mjs")).projectFixture();
  const long = process.argv.includes("--long");
  const answer = ["第一段", "第二段", "第三段"];
  let behavior = "ok";
  const service = await liveHost(async ({ call, raw, respond, res }) => {
    if (call.url.endsWith("input_tokens")) return respond({ input_tokens: 42 });
    if (long) {
      if (call.model === models[0]) {
        await pause(183000);
        return { parts: answer, json: true };
      }
      return { parts: Array(16).fill("测试"), delay: 11500 };
    }
    if (behavior === "silent") {
      res.flushHeaders();
      return;
    }
    if (behavior === "bad")
      return { parts: ["REJECT_WRONG_MODEL"], asModel: "wrong" };
    if (behavior === "no-stream") return { parts: answer, json: true };
    if (behavior === "unsupported") return respond({}, 422);
    if (behavior === "cut") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(
        "data: " +
          JSON.stringify({
            model: call.model,
            choices: [{ delta: { content: "cut" } }],
          }) +
          "\n\n",
      );
      return;
    }
    assert(raw.includes("Local fixture"));
    return { parts: answer, delay: 550 };
  });
  const route = (engine, index = 0) =>
    fromMagpie(engine, models[index], "live-" + engine, service.url + "/v1");
  const run = async (call, installed) => {
    assert.deepEqual(
      (await call("inspect_magpie")).models.slice().sort(),
      models.slice().sort(),
    );
    await call("monitor_config", { interval: 1, stream: true });
    const args = (engine, id, index) => ({
      route: route(engine, index),
      messages: [{ role: "user", content: "Local fixture" }],
      requestId: id,
    });
    const read = (id, known = 0) => call("route_live", { id, known });
    const execute = async (engine, index = 0) => {
      const id = "turn-" + engine;
      const start = Date.now();
      let done = false;
      const final = call("route_chat", args(engine, id, index))
        .then(
          (text) => ({ text }),
          (error) => ({ error: String(error) }),
        )
        .finally(() => {
          done = true;
        });
      let checks = 0,
        preview = false,
        steps = 0,
        mode = "";
      let revision = 0;
      while (!done) {
        const frame = await read(id, revision);
        if (frame) {
          revision = frame.revision;
          checks = frame.checks;
          mode = frame.mode;
          steps = Math.max(steps, frame.steps.length);
          assert.doesNotMatch(
            JSON.stringify(frame),
            /Local fixture|local-magpie|C:\\|session_id|XDG_CONFIG_HOME/i,
          );
          if (frame.text.includes(answer[0]) && !frame.text.includes(answer[2]))
            preview = true;
          if (
            long &&
            index &&
            frame.text.includes("测试") &&
            frame.text.length < 32
          )
            preview = true;
        }
        if (Date.now() - start > (long ? 235000 : 60000)) {
          await call("route_cancel", { id });
          throw Error(engine + " test guard");
        }
        if (!done) await pause(long ? 1000 : 80);
      }
      const { text, error } = await final;
      const elapsed = Date.now() - start;
      console.log(
        engine,
        JSON.stringify({ elapsed, checks, steps, preview, mode, error }),
      );
      assert(!error, error);
      assert.equal(
        text.trim(),
        long && index ? "测试".repeat(16) : answer.join(""),
      );
      assert.equal(await read(id), null);
      if (long) {
        assert(elapsed > 180000);
        if (index)
          assert(preview, engine + " missing long-running partial output");
        assert(checks > 130);
        assert.equal(mode, index ? "cli" : "http");
      } else if (
        [
          "direct",
          "workbuddy",
          "claude",
          "minimax",
          "qwen",
          "gemini",
          "pi",
          "antigravity",
          "dsh",
          "kimi",
          "codex",
        ].includes(engine)
      )
        assert(preview, engine + " missing partial output");
    };
    if (long) {
      const entries = [
        ["direct", 0],
        ["codex", 2],
        ["dsh", 3],
      ].filter(([e]) => e === "direct" || installed[e]);
      const results = await Promise.allSettled(
        entries.map(([e, i]) => execute(e, i)),
      );
      assert.deepEqual(
        results
          .filter((r) => r.status === "rejected")
          .map((r) => r.reason.message),
        [],
      );
      assert.equal(service.calls.length, entries.length);
      console.log(
        "PASS long-running desktop conversations",
        entries.length,
        "single requests, no replay",
      );
      return;
    }
    let failed = [];
    for (const engine of [
      "direct",
      "codex",
      "dsh",
      "antigravity",
      "claude",
      "workbuddy",
      "minimax",
      "qwen",
      "gemini",
      "pi",
      "kimi",
    ]) {
      if (engine !== "direct" && !installed[engine]) continue;
      try {
        await execute(engine);
      } catch (e) {
        failed.push([engine, e.message]);
      }
    }
    for (const [mode, pattern] of [
      ["bad", /模型不匹配/],
      ["cut", /中途结束/],
      ["unsupported", /422/],
    ]) {
      behavior = mode;
      const start = service.calls.length;
      await assert.rejects(call("route_chat", args("direct", mode)), pattern);
      assert.equal(service.calls.length, start + 1);
    }
    if (installed.dsh) {
      for (const [mode, pattern] of [
        ["bad", /模型不匹配/],
        ["cut", /中途结束/],
      ]) {
        behavior = mode;
        const start = service.calls.length;
        await assert.rejects(
          call("route_chat", args("dsh", "relay-" + mode)),
          pattern,
        );
        assert.equal(service.calls.length, start + 1);
      }
      console.log(
        "PASS DSH rejected mismatched and truncated streams without replay",
      );
    }
    behavior = "silent";
    for (const engine of ["direct", "codex", "dsh"]) {
      if (engine !== "direct" && !installed[engine]) continue;
      const id = "stop-" + engine;
      const before = service.calls.length;
      const waiting = call("route_chat", args(engine, id)).then(
        () => null,
        (e) => String(e),
      );
      for (let i = 0; i < 150 && service.calls.length === before; i++)
        await pause(100);
      assert.equal(service.calls.length, before + 1);
      await pause(1250);
      const live = await read(id);
      assert(live?.checks >= 2);
      assert(!live.outputAt);
      const start = Date.now();
      assert.equal(await call("route_cancel", { id }), true);
      assert.match(await waiting, /已停止|取消/);
      assert(Date.now() - start < 4000);
      for (let i = 0; i < 30 && !service.calls.at(-1).closed; i++)
        await pause(100);
      assert(service.calls.at(-1).closed);
      assert.equal(await read(id), null);
      console.log("PASS cancelled", engine, Date.now() - start, "ms");
    }
    behavior = "no-stream";
    for (const stream of [true, false]) {
      await call("monitor_config", { interval: 10, stream });
      assert.equal(
        await call("route_chat", args("direct", "again")),
        answer.join(""),
      );
      assert.equal(service.calls.at(-1).stream, stream);
    }
    assert.deepEqual(failed, []);
    console.log(
      "PASS live output and single-request fallback, cancellations, model validation, no duplicate POST",
    );
  };
  return { run, host: service.url, close: service.close };
}
