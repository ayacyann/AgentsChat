import { magpieBase, isGoogle } from "../src/agents/engines.ts";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import path from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
const port = Number(process.env.AGENTSCHAT_TEST_PORT || 19438);
const profile = path.resolve(".dev", "wv-" + randomUUID());
const fixture = process.argv.includes("--fixture")
  ? await (await import("./loopback-fixture.mjs")).loopbackFixture()
  : null;
if (fixture) process.env.MAGPIE_ADDR = fixture.host;
const app = spawn(
  path.resolve(process.env.AGENTSCHAT_TEST_EXE || "release/AgentsChat.exe"),
  [],
  {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --disable-features=CalculateNativeWinOcclusion --remote-debugging-port=" +
        port,
    },
    stdio: "ignore",
    windowsHide: true,
  },
);
const tests = process.argv.slice(2);
if (process.platform === "win32" && !process.env.AGENTSCHAT_TEST_SHOW)
  spawn(
    "pwsh.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      path.resolve("tests/hide-test-window.ps1"),
      String(app.pid),
    ],
    { windowsHide: true, stdio: "ignore" },
  );
let b;
try {
  for (let i = 0; i < 60 && !b; i++) {
    await pause(300);
    try {
      b = await chromium.connectOverCDP("http://127.0.0.1:" + port, {
        timeout: 1000,
      });
    } catch {}
    if (app.exitCode !== null) throw Error("app exit " + app.exitCode);
  }
  assert(b);
  const p = b.contexts()[0].pages()[0];
  p.on("pageerror", (e) => console.error("ERROR", e.message));
  p.on("dialog", (d) => d.accept());
  await p.waitForFunction(() => window.__TAURI_INTERNALS__?.invoke);
  const call = (method, args = {}) =>
    p.evaluate(
      ([method, args]) => window.__TAURI_INTERNALS__.invoke(method, args),
      [method, args],
    );
  const start = Date.now();
  const inv = await call("available_agents");
  console.log(
    "CLI detected",
    Object.values(inv).filter(Boolean).length,
    "of",
    Object.keys(inv).length,
    Date.now() - start + "ms",
  );
  if (fixture) await fixture.run(call, inv);
  else {
    if (!tests.includes("--fast")) {
      await Promise.all(
        Object.keys(inv).map(async (engine) => {
          const info = await call("inspect_agent", { engine });
          console.log(
            engine,
            info.status,
            info.version || "-",
            info.models?.length || 0,
            Date.now() - start + "ms",
            info.hint || "",
          );
        }),
      );
    }
    const snap = await call("inspect_magpie");
    const ids = snap.models;
    console.log(
      "Magpie",
      snap.status,
      ids.length,
      "explicit models",
      JSON.stringify(snap.bindings),
    );
    const checks = tests.filter((e) => !e.startsWith("-"));
    if (tests.includes("--bindings")) {
      for (const [engine, binding] of Object.entries(snap.bindings)) {
        if (binding.resolved && inv[engine])
          checks.push(engine + ":magpie:" + binding.resolved);
      }
      assert.ok(checks.length, "No active bindings");
    }
    const failed = [];
    for (const item of checks) {
      const [engine, source, ...rest] = item.split(":");
      const given = rest.join(":");
      const native = source === "native";
      const model =
        given ||
        (native
          ? engine === "codex"
            ? "gpt-6.1-sol"
            : "@default"
          : engine === "codex"
            ? "happyapi-gpt/gpt-6.1-sol"
            : engine === "claude"
              ? ids.find((id) => id.includes("/claude-"))
              : isGoogle(engine)
                ? ids.find((id) => id.includes("/gemini-"))
                : engine === "dsh" || engine === "workbuddy"
                  ? "workbuddy/deepseek-v4.1-flash"
                  : "workbuddy/glm-5.3-flash");
      const base = native ? "" : magpieBase(engine, snap.base);
      const route = {
        engine,
        id: "test-" + engine,
        auth: native ? "client" : "none",
        model,
        base,
        viaMagpie: !native,
      };
      if (!native && !ids.includes(model)) {
        console.log("UNAVAILABLE", item);
        failed.push(item);
        continue;
      }
      const code = "AC" + randomUUID().slice(0, 6).toUpperCase();
      const begin = Date.now();
      try {
        const out = await call("route_chat", {
          route,
          messages: [
            {
              role: "user",
              content:
                "连通性检查。只回复以下短码，不要加标点，不要调用工具。" + code,
            },
          ],
        });
        const ok = out.trim() === code;
        console.log(
          ok ? "PASS" : "FAIL",
          item,
          model,
          Date.now() - begin + "ms",
          ok ? "exact match" : "unexpected text, length " + out.length,
        );
        if (!ok) failed.push(item);
      } catch (e) {
        console.log(
          "FAIL",
          item,
          Date.now() - begin + "ms",
          String(e).slice(0, 170),
        );
        failed.push(item);
      }
    }
    if (checks.length)
      console.log(
        "Exact responses",
        checks.length - failed.length,
        "/",
        checks.length,
      );
    if (failed.length) process.exitCode = 1;
  }
} finally {
  fixture?.close();
  await b?.close().catch(() => {});
  app.kill();
}
