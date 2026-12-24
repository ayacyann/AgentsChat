import { chromium } from "playwright";
import { engineIds } from "../src/agents/engines.ts";
import { models } from "../src/agents/workbuddy.ts";
import { spawn } from "node:child_process";
import path from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
const port = Number(process.env.AGENTSCHAT_TEST_PORT || 19439);
const profile = path.resolve(".dev", "wv-" + randomUUID());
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
const live = process.argv.includes("--live");
const google = process.argv.includes("--google");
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

  p.setDefaultTimeout(25000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const root = ".dev/agent-lab/";
  const open = p.getByRole("button", { name: "配置供应商", exact: true });
  const panel = p.getByRole("dialog");
  const rail = panel.locator(".rail-list");
  const byName = (n) => panel.getByRole("button", { name: n, exact: true });
  const view =
    p.viewportSize() ||
    (await p.evaluate(() => ({ width: innerWidth, height: innerHeight })));
  console.log("viewport", view.width, view.height);
  await open.click();
  await expectReady();
  assert.equal(await p.locator(".solo-row").count(), 0);
  assert.deepEqual(
    await p.evaluate(() =>
      JSON.parse(localStorage.getItem("agentschat.routes") || "[]"),
    ),
    [],
  );
  assert.deepEqual(
    await p.evaluate(
      () => JSON.parse(localStorage.getItem("agentschat.rooms.2"))[0].slots,
    ),
    {},
  );
  console.log("PASS no preselected gateway, chat seats or pins");
  async function expectReady() {
    await panel.locator("button.recheck:enabled").waitFor({ timeout: 60000 });
    console.log(
      "Completed inspection",
      await panel.locator(".rail-title").innerText(),
    );
    const rows = await rail
      .locator("[data-client]")
      .evaluateAll((nodes) =>
        Object.fromEntries(
          nodes.map((el) => [
            el.dataset.client,
            el.querySelector("small").dataset.status,
          ]),
        ),
      );
    console.log(JSON.stringify(rows));
    assert.equal(Object.keys(rows).length, engineIds.length);
    assert.equal(
      await panel
        .locator(".cli-icon img")
        .evaluateAll((list) =>
          list.every((x) => x.complete && x.naturalWidth > 0),
        ),
      true,
    );
  }
  await byName("重新检测").click();
  await panel.locator("button.recheck:disabled").waitFor();
  await expectReady();
  await byName("本机配置").click();
  const names = await panel
    .locator(".choice-grid input")
    .evaluateAll((nodes) =>
      nodes.map((el) => el.getAttribute("aria-label").slice(3)),
    );
  console.log("Codex catalog", names.length);
  const a = names.find((n) => n.includes("astra")),
    s = names.find((n) => n.includes("6.1-sol"));
  if (a && s) {
    await panel.getByLabel("选择 " + a, { exact: true }).check();
    await panel.getByLabel("选择 " + s, { exact: true }).check();
    await panel.locator(".channel-detail").evaluate((n) => (n.scrollTop = 0));
    await panel.screenshot({ path: root + "agent-catalog.png" });
    await panel.locator("button.new").click();
    await panel.locator(".configured").nth(2).waitFor();
    console.log("Added two Codex models", a, s);
  } else await panel.screenshot({ path: root + "agent-catalog.png" });
  await byName("Antigravity").click();
  await byName("检查登录与代理").click();
  await panel.locator(".mini-check:enabled").waitFor({ timeout: 40000 });
  const snapshot = await call("inspect_magpie");
  console.log(
    "Manual probe",
    await panel.locator(".audit-actions").innerText(),
    snapshot.status,
    "linked",
    Object.keys(snapshot.bindings),
  );
  await byName("Magpie").click();
  const bound = snapshot.bindings.antigravity?.resolved;
  const gemini = await panel
    .locator(".model-choice input")
    .evaluateAll((nodes) =>
      nodes
        .map((n) => n.getAttribute("aria-label").slice(3))
        .find((n) => n.includes("/gemini-")),
    );
  if (bound) {
    assert.equal(
      await panel
        .locator(".model-choice[data-linked=true][data-inpool=false]")
        .count(),
      1,
    );
    assert.equal(await byName("用代理单聊").count(), 0);
    await byName("选中代理模型").click();
    await panel.locator("button.new").click();
    await byName("用代理单聊").waitFor();
    assert(await byName("用代理单聊").isEnabled());
    await panel.locator(".channel-detail").evaluate((n) => (n.scrollTop = 0));
    await panel.screenshot({ path: root + "agent-google.png" });
    if (live && google && process.argv.includes("--check")) {
      await panel.locator(".test-channel:enabled").first().click();
      await panel
        .locator(
          ".test-report[data-outcome=ok],.test-report[data-outcome=fail]",
        )
        .waitFor({ timeout: 180000 });
      assert.equal(
        await panel.locator(".test-report[data-outcome=fail]").count(),
        0,
      );
      assert.equal(await p.locator("article").count(), 0);
      await panel.locator(".channel-detail").evaluate((n) => (n.scrollTop = 0));
      await panel.screenshot({ path: root + "agent-verified.png" });
      console.log("Verified proxy test in configuration panel");
    }
    console.log("Detected binding manually added", bound);
  } else if (gemini) {
    await panel.getByLabel("选择 " + gemini, { exact: true }).check();
    await panel.screenshot({ path: root + "agent-google.png" });
    await panel.locator("button.new").click();
    await panel.getByText("已加入 1 个模型", { exact: false }).waitFor();
    console.log("Added Antigravity", gemini);
  } else if (google) throw Error("Magpie has no Gemini model");
  if (!google) {
    for (const [client, model] of [
      ["WorkBuddy", models[0]],
      ["ZCode", models[1]],
    ]) {
      await byName(client).click();
      await byName("Magpie").click();
      assert.equal(
        await panel.locator(".model-choice[data-inpool=true]").count(),
        0,
      );
      await panel.getByLabel("选择 " + model, { exact: true }).check();
      await panel.locator("button.new").click();
      await panel.locator(".model-choice[data-inpool=true]").waitFor();
      if (client === "WorkBuddy") {
        await panel.locator(".channel-detail").evaluate((n) => {
          n.scrollTop = 0;
        });
        await panel.screenshot({ path: root + "agent-workbuddy.png" });
      }
    }
    console.log("Added WorkBuddy/DeepSeek and ZCode/GLM manually");
  }
  await byName("保存并关闭").click();
  if (view.width < 1080) await p.getByLabel("切换模型池").click();
  const seats = p.locator("aside .card select");
  const saved = await p.evaluate(() =>
    JSON.parse(localStorage.getItem("agentschat.routes") || "[]"),
  );
  const leader = google
    ? saved.find((m) => m.model === s)?.id
    : saved.find((m) => m.engine === "workbuddy" && m.model === models[0])?.id;
  const critic = google
    ? saved.find(
        (m) => m.engine === "antigravity" && m.model === (bound || gemini),
      )?.id
    : saved.find((m) => m.engine === "zcode" && m.model === models[1])?.id;
  assert.ok(leader && critic);
  await seats.first().selectOption(leader);
  await seats.nth(1).selectOption(critic);
  await p.getByText("模型池 · 2/2").waitFor();
  console.log(
    "Two seats ready",
    await seats.evaluateAll((nodes) =>
      nodes.map((n) => n.selectedOptions[0].textContent),
    ),
  );
  if (live) {
    if (process.argv.includes("--check")) {
      await p.locator("aside .connection-status button").first().click();
      await p
        .locator("aside [data-outcome=ok],aside [data-outcome=fail]")
        .first()
        .waitFor({ timeout: 180000 });
      assert.equal(await p.locator("aside [data-outcome=fail]").count(), 0);
      assert.equal(await p.locator("article").count(), 0);
      console.log("Verified connection test without chat history");
    }
    if (view.width < 1080) await p.locator("aside .close").click();
    const input = google
      ? "有 12 本书，先借出 5 本，再归还 2 本。请给出计算式和结果，控制在 40 字以内。"
      : "一个书架有 18 本书，借出 7 本，又归还 3 本。请在 40 字内写出算式和结果。";
    await p.locator("textarea").fill(input);
    await p.getByLabel("发送", { exact: true }).click();
    await p.waitForFunction(
      () =>
        document.querySelectorAll("article").length === 3 ||
        document.querySelector("main [role=alert]") !== null,
      null,
      { timeout: 530000 },
    );
    const error = await p.locator("main [role=alert]").allTextContents();
    if (error.length) throw Error(error.join(" ").slice(0, 160));
    await p.locator("main button.send").waitFor();
    assert.deepEqual(await p.locator("article em").allTextContents(), [
      "起草",
      "审查",
      "定稿",
    ]);
    const article = await p.locator("article").allInnerTexts();
    console.log(
      "Steps",
      article.map((a) => a.slice(0, 112)),
    );
    assert.ok(article[2].includes(google ? "9" : "14"));
    await p.screenshot({
      path: root + (google ? "agent-pair-google.png" : "agent-pair.png"),
    });
    await p.reload();
    await p.locator("article").last().waitFor();
    assert.equal(await p.locator("article").count(), 3);
    if (view.width < 1080) await p.getByLabel("切换模型池").click();
    await p.locator("aside .recheck:enabled").waitFor({ timeout: 60000 });
    assert.equal(await seats.nth(0).inputValue(), leader);
    assert.equal(await seats.nth(1).inputValue(), critic);
    console.log("Verified handoff and reload");
  }
  assert.deepEqual(errors, []);
} finally {
  await b?.close().catch(() => {});
  app.kill();
}
