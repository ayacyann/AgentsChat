import { magpieBase, isGoogle } from "../src/agents/engines.ts";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import path from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
const port = Number(process.env.AGENTSCHAT_TEST_PORT || 19438);
const profile = path.resolve(".dev", "wv-" + randomUUID());
const fixture = process.argv.includes("--solo-refresh")
  ? await (await import("./solo-refresh-fixture.mjs")).soloRefreshFixture()
  : process.argv.includes("--fixture")
    ? await (await import("./loopback-fixture.mjs")).loopbackFixture()
    : process.argv.includes("--monitor") ||
        process.argv.includes("--live-project")
      ? await (await import("./monitor-fixture.mjs")).monitorFixture()
      : null;
if (fixture) process.env.MAGPIE_ADDR = fixture.host;
// An invalid override is process-local. It exercises the native error
// boundary without hiding or replacing anything in the user's actual PATH.
const controls = process.argv.includes("--controls");
const app = spawn(
  path.resolve(process.env.AGENTSCHAT_TEST_EXE || "release/AgentsChat.exe"),
  [],
  {
    env: {
      ...process.env,
      ...(controls
        ? { AGENTSCHAT_KIMI_CLI: path.join(profile, "not-installed.exe") }
        : {}),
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
  if (controls) {
    assert.equal(inv.kimi, false);
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click({ timeout: 9000 });
    const shell = (mode) =>
      p.locator('.shell[data-mode="' + mode + '"][data-palette=claude]');
    const panel = p.locator(".agent-settings");
    async function titlebar(mode) {
      for (let i = 0; i < 35; i++) {
        const value = await call("plugin:window|theme", { label: "main" });
        if (value === mode) return;
        await pause(90);
      }
      assert.fail("Native window did not switch to " + mode);
    }
    await shell("light").waitFor();
    await titlebar("light");
    await click("切换到深色");
    await shell("dark").waitFor();
    await titlebar("dark");
    await click("外观与配色");
    await click("恢复默认");
    await shell("light").waitFor();
    await titlebar("light");
    await click("保存主题");
    await click("配置供应商");
    await panel.locator(".mini-check:enabled").waitFor({ timeout: 120000 });
    await panel.locator("[data-client=kimi]").click();
    await panel.locator(".cli-install .install-command").waitFor();
    await click("自动安装");
    await panel
      .locator(".cli-install [role=alert]")
      .filter({ hasText: "AGENTSCHAT_KIMI_CLI" })
      .waitFor({ timeout: 10000 });
    await panel.locator("[data-client=direct]").click();
    assert.equal(
      await panel
        .locator(".channel-detail .model-choice[data-inpool=true]")
        .count(),
      0,
    );
    assert.equal(await panel.locator(".model-choice input:checked").count(), 0);
    assert.equal(await p.locator(".solo-row").count(), 0);
    const focus =
      Object.keys(inv).find((k) => inv[k] && k !== "workbuddy") || "workbuddy";
    await panel.locator("[data-client=" + focus + "]").click();
    const first = panel.locator(
      ".channel-detail .model-choice[data-inpool=true][data-route=native-" +
        focus +
        "]",
    );
    await first.locator("input").uncheck({ timeout: 60000 });
    await first.waitFor({ state: "detached", timeout: 6000 });
    await click("保存并关闭");
    // Simulate a pin saved by an older build, before any discovery report.
    await p.evaluate(() =>
      localStorage.setItem(
        "agentschat.solo.1",
        JSON.stringify([
          {
            id: "native-workbuddy",
            model: "@default",
            provider: "本机账号",
            base: "",
            engine: "workbuddy",
            auth: "client",
          },
          {
            id: "unknown-model",
            model: "local-model",
            provider: "test",
            base: "",
            engine: "direct",
            auth: "none",
          },
        ]),
      ),
    );
    await p.reload();
    await shell("light").waitFor();
    const hunyuan = await p
      .locator("link[as=image][href*=hunyuan]")
      .evaluate((img) => img.href);
    const appIcon = await p.locator(".app-mark").evaluate((img) => img.src);
    async function expectIcon(target, url) {
      assert.equal(
        await target.evaluate(async (img) => {
          await img.decode();
          return img.naturalWidth && img.src;
        }),
        url,
      );
    }
    await expectIcon(
      p.locator(".solo-row[data-route=native-workbuddy] .face"),
      hunyuan,
    );
    await expectIcon(
      p.locator(
        ".solo-row[data-route=unknown-model] [data-placeholder=app] .face",
      ),
      appIcon,
    );
    await click("配置供应商");
    await panel.locator("[data-client=" + focus + "]").click();
    const pinned = panel.locator(".model-choice[data-default=true]").first();
    await pinned.waitFor({ timeout: 60000 });
    assert.equal(await pinned.getAttribute("data-route"), "native-" + focus);
    assert.equal(await pinned.locator("input").isChecked(), false);
    await pinned.locator("input").check();
    await first.waitFor({ timeout: 6000 });
    if (inv.workbuddy) {
      await panel.locator("[data-client=workbuddy]").click();
      const face = panel.locator(
        "[data-route=native-workbuddy] [data-family=hunyuan] img.face",
      );
      await face.waitFor({ timeout: 60000 });
      await expectIcon(face, hunyuan);
      const logo = await panel
        .locator("[data-client=workbuddy] .cli-icon img")
        .evaluate((img) => img.src);
      assert.notEqual(logo, hunyuan);
      assert.match(decodeURIComponent(logo), /workbuddy|work-buddy/i);
      await expectIcon(panel.locator(".channel-title .cli-icon img"), logo);
    }
    console.log(
      "PASS native app theme, empty gateway pool, guarded Kimi install IPC, delete, profile reload, restore, app icon fallback" +
        (inv.workbuddy ? ", WorkBuddy Hunyuan" : ""),
    );
  } else if (fixture) await fixture.run(call, inv, p);
  else {
    if (!tests.includes("--fast")) {
      await Promise.all(
        Object.keys(inv).map(async (engine) => {
          const info = await call("inspect_agent", { engine });
          assert(!("path" in info || "host" in info), engine);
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
