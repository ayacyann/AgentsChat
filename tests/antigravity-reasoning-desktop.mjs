import assert from "node:assert/strict";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const port = 19641;
const profile = await mkdtemp(path.join(os.tmpdir(), "agentschat-antigravity-reasoning-"));
const executable = path.resolve(process.env.AGENTSCHAT_TEST_EXE || "release/AgentsChat.exe");
const app = spawn(executable, [], {
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  },
  stdio: "ignore",
  windowsHide: true,
});
let browser;
try {
  for (let i = 0; i < 100 && !browser; i++) {
    await pause(250);
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 500 });
    } catch {}
    if (app.exitCode !== null) throw new Error(`desktop exit ${app.exitCode}`);
  }
  assert(browser, "desktop WebView debug endpoint must open");
  const page = browser.contexts()[0].pages()[0];
  await page.waitForFunction(() => !!window.__TAURI_INTERNALS__?.invoke, null, { timeout: 15000 });
  await page.locator("aside .recheck:enabled").first().waitFor({ timeout: 120000 });
  const result = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const output = {};
    for (const model of [
      "gemini-4-neon-high", "gemini-helium-high", "claude-opus-5-5-high",
      "@orchestrator", "gemini-pro-orchestrator-neon", "gemini-pro-orchestrator",
    ]) {
      const value = await invoke("cli_session_model_options", {
        runtimeKind: "antigravity",
        model,
      });
      output[model] = {
        model,
        selected: value.selection?.model,
        reasoning: value.reasoning,
        editable: value.reasoningEditable,
        locked: value.reasoningLocked,
        models: value.model?.map((item) => item.value) || [],
      };
    }
    return output;
  });
  for (const [model, item] of Object.entries(result)) {
    assert.deepEqual(item.models.filter((id) => id.includes("orchestrator")), ["@orchestrator"]);
    if (model.includes("orchestrator")) {
      assert.equal(item.selected, "@orchestrator");
      assert.equal(item.editable, false);
      assert.equal(item.locked, true);
      assert.deepEqual(item.reasoning, []);
      continue;
    }
    assert.equal(item.selected, model);
    const expected = model.startsWith("claude-opus")
      ? ["low", "medium", "high"]
      : ["low", "medium", "high", "xhigh"];
    assert.deepEqual(item.reasoning.map((choice) => choice.value), expected);
    assert.equal(item.editable, true);
    assert.equal(item.locked, false);
    assert(!item.reasoning.some((choice) => choice.value === "max"), `${model} must not invent Max`);
  }
  assert(result["gemini-4-neon-high"].models.includes("gemini-4-neon"));
  assert(result["gemini-helium-high"].models.includes("gemini-helium"));
  assert(result["claude-opus-5-5-high"].models.includes("claude-opus-5-5"));
  console.log("PASS live catalog: one client-controlled Orchestrator and ordinary Neon/Helium/Claude Opus effort options");
} finally {
  try { await browser?.close(); } catch {}
  try { app.kill(); } catch {}
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await rm(profile, { recursive: true, force: true });
      break;
    } catch (error) {
      if (error?.code !== "EBUSY" || attempt === 7) break;
      await pause(150);
    }
  }
}
