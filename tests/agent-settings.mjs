import { checkBreaks } from "./composer-keys.mjs";
import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { models } from "../src/agents/workbuddy.ts";
import { clientIds, engineIds, clientProtocol } from "../src/agents/engines.ts";

const web = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = "http://127.0.0.1:" + web.httpServer.address().port;
const browser = await chromium.launch({
  channel: process.platform === "win32" ? "msedge" : undefined,
});
try {
  for (const width of [820, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 820 ? 560 : 940 },
    });
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.accept());
    await page.addInitScript(
      ({ ids, models }) => {
        window.isTauri = true;
        window.counter = 0;
        window.requests = [];
        window.saved = [];
        window.inspections = [];
        window.proxyMode = "online";
        window.probes = 0;
        window.keyPresent = true;
        window.__TAURI_INTERNALS__ = {
          async invoke(method, args) {
            if (method === "available_agents") {
              window.counter++;
              return Object.fromEntries(
                ids.map((id) => [id, id !== "pi" || window.counter > 1]),
              );
            }
            if (method === "inspect_agent") {
              const id = args.engine;
              window.inspections.push(id);
              return {
                version: "1.2.3",
                status:
                  id === "antigravity"
                    ? "login"
                    : id === "codex"
                      ? "authorized"
                      : "detected",
                path: "C:\\clients\\" + id + ".exe",
                hint: id === "antigravity" ? "请登录后再试" : "",
                models:
                  id === "codex"
                    ? [
                        "gpt-6.3-astra",
                        "gpt-6.2-astra",
                        "gpt-6.2-sol",
                        "gpt-6.1-terra",
                        "gpt-6.1-sol",
                      ].map((id) => ({ id, name: id.toUpperCase() }))
                    : [],
              };
            }
            if (method === "inspect_magpie") {
              window.probes++;
              const state = window.proxyMode;
              const status = [
                "online",
                "bound",
                "changed",
                "switched",
              ].includes(state)
                ? "online"
                : state;
              const selected =
                state === "switched"
                  ? "gemini-2/gemini-neon"
                  : "gemini-2/gemini-4-hydrogen";
              const bindings =
                state === "online"
                  ? {}
                  : {
                      antigravity: {
                        state:
                          state === "changed"
                            ? "changed"
                            : status === "online"
                              ? "active"
                              : "unavailable",
                        selected,
                        resolved:
                          status === "online" && state !== "changed"
                            ? selected
                            : null,
                        automatic: false,
                      },
                    };
              return {
                base: "http://127.0.0.1:3425/v1",
                status,
                bindings,
                models:
                  status === "online"
                    ? [
                        ...models,
                        "gemini-2/gemini-4-hydrogen",
                        "gemini-2/gemini-neon",
                        "happyapi-gpt/gpt-6.1-sol",
                        "happyapi-claude/claude-sonnet-5-5",
                      ]
                    : [],
              };
            }
            if (method === "credential_status")
              return Object.fromEntries(
                args.routes.map((r) => [r.id, window.keyPresent]),
              );
            if (method === "route_secret") {
              window.saved.push([args.route, !!args.secret]);
              return true;
            }
            if (method === "route_chat") {
              window.requests.push(args);
              return (
                args.messages.at(-1).content.match(/AC[0-9A-F]{6}$/)?.[0] ||
                "测试协作通过"
              );
            }
            if (method === "workbuddy_chat")
              return {
                model: args.model,
                choices: [{ message: { content: "试验成功" } }],
              };
            throw new Error(method);
          },
        };
      },
      { ids: clientIds, models },
    );
    await page.goto(origin);
    const open = page.getByText("配置供应商", { exact: true });
    const panel = page.getByRole("dialog");
    const byName = (n) => panel.getByRole("button", { name: n, exact: true });
    const engine = panel.getByLabel("执行方式", { exact: true });
    await open.click();
    await panel
      .getByText(clientIds.length - 1 + " / " + clientIds.length + " 已检测", {
        exact: true,
      })
      .waitFor();
    assert.equal(
      await panel.locator(".rail-list button").count(),
      engineIds.length,
    );
    assert.deepEqual(
      await engine
        .locator("option")
        .evaluateAll((nodes) => nodes.map((n) => n.value)),
      engineIds,
    );
    assert.equal(await page.evaluate(() => window.counter), 1);
    await byName("重新检测").click();
    await panel
      .getByText(clientIds.length + " / " + clientIds.length + " 已检测", {
        exact: true,
      })
      .waitFor();
    assert.equal(await page.evaluate(() => window.counter), 2);
    for (const id of engineIds) {
      await engine.selectOption(id);
      assert.equal(
        await panel.locator(".source-tabs button").count(),
        id === "direct" ? 2 : clientProtocol[id] ? 3 : 1,
      );
    }
    await engine.selectOption("codex");
    await byName("本机配置").click();
    await panel.getByLabel("选择 gpt-6.3-astra").check();
    await panel.getByLabel("选择 gpt-6.1-sol").check();
    const overflow = await panel.evaluate((n) =>
      [
        n,
        ...n.querySelectorAll(
          ".channel-detail,.agent-rail,.connection-grid,.model-choice,.tabs,.source-tabs",
        ),
      ]
        .filter((c) => c.scrollWidth > c.clientWidth + 2)
        .map((c) => [c.className, c.scrollWidth, c.clientWidth]),
    );
    assert.deepEqual(overflow, []);
    if (process.argv.includes("--preview"))
      await panel.screenshot({ path: ".dev/agent-lab/ui" + width + ".png" });
    const selected = panel.locator(".model-choice[data-inpool=true]");
    assert.equal(await selected.count(), 3);
    assert.equal(await selected.first().getAttribute("data-default"), "true");
    assert.equal(
      await panel.getByText("加入模型池", { exact: true }).count(),
      0,
    );
    assert.equal(
      await panel.getByText("已在模型池", { exact: false }).count(),
      0,
    );
    await engine.selectOption("antigravity");
    assert.equal(
      await panel
        .locator(".model-choice[data-inpool=true] .chat-channel")
        .isDisabled(),
      true,
    );
    assert.equal(await byName("本机配置").getAttribute("aria-pressed"), "true");
    assert.match(await panel.locator(".audit-actions").innerText(), /未配置/);
    const inspect = async (mode) => {
      await page.evaluate((mode) => (window.proxyMode = mode), mode);
      await byName("检查登录与代理").click();
      await panel.locator(".mini-check:enabled").waitFor();
    };
    const before = await page.evaluate(() => window.inspections.length);
    await inspect("bound");
    assert.deepEqual(
      await page.evaluate((n) => window.inspections.slice(n), before),
      ["antigravity"],
    );
    assert.equal(await page.evaluate(() => window.probes), 3);
    assert.match(
      await panel.locator(".audit-actions").innerText(),
      /需登录[\s\S]*Magpie 免登录/,
    );
    assert.equal(
      await panel
        .locator(".model-choice[data-linked=true][data-inpool=false]")
        .count(),
      1,
    );
    assert.equal(await byName("用代理单聊").count(), 0);
    assert.equal(
      await panel.locator(".model-choice[data-linked=true] input").isEnabled(),
      true,
    );
    await inspect("changed");
    assert.match(await panel.locator(".bound-route").innerText(), /不一致/);
    assert.equal(await byName("用代理单聊").count(), 0);
    await inspect("offline");
    assert.match(await panel.locator(".audit-actions").innerText(), /未连接/);
    await inspect("auth");
    assert.match(
      await panel.locator(".audit-actions").innerText(),
      /需要网关认证/,
    );
    await inspect("online");
    assert.equal(await page.evaluate(() => window.requests.length), 0);
    await byName("Magpie").click();
    await panel.getByLabel("选择 gemini-2/gemini-4-hydrogen").check();
    assert.equal(
      await panel
        .locator(".model-choice[data-inpool=true] .chat-channel:enabled")
        .count(),
      1,
    );
    await engine.selectOption("claude");
    await byName("自定义 API").click();
    await panel.getByLabel("供应商名称").fill("云服务");
    await panel.getByLabel("Claude 服务根地址").fill("https://example.invalid");
    await panel.getByLabel("认证").selectOption("key");
    await panel.getByLabel("API 密钥").fill("test-only-no-credentials");
    await panel.getByLabel("模型 ID").fill("claude-test");
    await panel.getByLabel("模型显示名称（选填）").fill("测试别名");
    await panel.locator(".new").click();
    const routes = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("agentschat.routes")),
    );
    assert.deepEqual(
      routes.map((r) => r.engine),
      ["codex", "codex", "antigravity", "claude"],
    );
    assert.deepEqual(
      routes.map((r) => r.auth),
      ["client", "client", "none", "key"],
    );
    assert.equal(routes[2].base, "http://127.0.0.1:3425");
    assert.equal(
      await page.evaluate(() =>
        JSON.stringify(localStorage).includes("test-only-no-credentials"),
      ),
      false,
    );
    await page.evaluate(() => (window.keyPresent = false));
    await inspect("online");
    assert.match(await selected.last().innerText(), /系统凭据缺失/);
    await page.evaluate(() => (window.keyPresent = true));
    await inspect("online");
    assert.equal(
      await panel
        .locator(".model-choice[data-inpool=true] .chat-channel")
        .last()
        .isEnabled(),
      true,
    );
    const handles = page.locator(".sidebar-resize");
    assert.equal(await handles.filter({ visible: true }).count(), 0);
    await byName("保存并关闭").click();
    if (width >= 1080) {
      await page.locator(".sidebar-resize.right").waitFor({ state:"visible" });
      await page.locator(".sidebar-resize.left").waitFor({ state:"visible" });
    }
    if (width < 1080) await page.getByLabel("切换模型池").click();
    const seats = page.locator("aside .card select");
    await seats.nth(0).selectOption(routes[0].id);
    await seats.nth(1).selectOption(routes[1].id);
    await page.locator("aside .connection-status button").first().click();
    await page
      .locator("aside")
      .getByText("测试通过", { exact: false })
      .waitFor();
    assert.equal(await page.locator("article").count(), 0);
    if (width < 1080) await page.locator("aside .close").click();
    const teamBox = page.getByLabel("输入消息");
    await checkBreaks(teamBox);
    await teamBox.fill("检查同一客户端两个不同模型的协作");
    await teamBox.evaluate((el) => el.setSelectionRange(7, 7));
    await teamBox.press("Shift+Enter");
    await teamBox.press("Enter");
    await page
      .locator("article em")
      .getByText("定稿", { exact: true })
      .waitFor();
    const records = await page.evaluate(() => window.requests);
    assert.deepEqual(
      records.map((e) => e.route.model),
      ["gpt-6.3-astra", "gpt-6.3-astra", "gpt-6.1-sol", "gpt-6.3-astra"],
    );
    assert.equal(records[0].messages.length, 1);
    assert.equal(
      records[1].messages[1].content,
      "检查同一客户端\n两个不同模型的协作",
    );
    assert(!records[1].messages.some((m) => m.content.includes("连通性检查")));
    await page.reload();
    await page.locator("article").last().waitFor();
    assert.equal(await page.locator("article").count(), 3);
    await open.click();
    await engine.selectOption("antigravity");
    await panel
      .locator(".model-choice[data-inpool=true] .chat-channel:enabled")
      .first()
      .click();
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.locator("textarea").fill("测试");
    await page.getByLabel("发送", { exact: true }).click();
    await page.locator("article").waitFor();
    assert.equal(
      await page.evaluate(() => window.requests[0].route.engine),
      "antigravity",
    );
    await open.click();
    await engine.selectOption("antigravity");
    await inspect("switched");
    assert.equal(await byName("用代理单聊").count(), 0);
    await panel.locator(".model-choice[data-linked=true] input").check();
    await byName("用代理单聊").click();
    await page.locator("textarea").fill("代理绑定变更");
    await page.getByLabel("发送", { exact: true }).click();
    await page.locator("article").waitFor();
    assert.equal(
      await page.evaluate(() => window.requests.at(-1).route.model),
      "gemini-2/gemini-neon",
    );
    await open.click();
    await engine.selectOption("antigravity");
    await inspect("bound");
    await byName("保存并关闭").click();
    if (width < 1080) await page.getByLabel("切换模型池").click();
    // A manually added model remains fixed even when the gateway's default changes.
    assert.match(
      await page
        .locator("aside .card select")
        .first()
        .evaluate((s) => s.selectedOptions[0].textContent),
      /gemini-neon/,
    );
    assert.equal(
      await page.locator("aside .connection-status button").first().isEnabled(),
      true,
    );
    assert.equal(await page.evaluate(() => window.requests.length), 2);
    if (width < 1080) await page.locator("aside .close").click();
    await open.click();
    await engine.selectOption("antigravity");
    await panel
      .locator(".model-choice[data-inpool=true] .test-channel:enabled")
      .first()
      .click();
    await panel.locator(".test-report[data-outcome=ok]").waitFor();
    assert.match(
      await panel.locator(".audit-actions").innerText(),
      /Magpie 测试通过/,
    );
    assert.equal(await page.locator("article").count(), 1);
    assert.equal(await page.evaluate(() => window.requests.length), 3);
    await inspect("offline");
    assert.equal(
      await panel.locator(".test-report[data-outcome=ok]").count(),
      0,
    );
    assert.equal(await panel.locator(".test-channel:enabled").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      width,
      "discovery, recheck, protocols, names, credential separation, immediate selection, collaboration, reload, login isolation",
    );
    await page.close();
  }
} finally {
  await browser.close();
  await web.close();
}
