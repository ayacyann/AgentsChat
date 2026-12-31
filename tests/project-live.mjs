import { mkdir, mkdtemp, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fromMagpie } from "../src/agents/engines.ts";
import { initialConfig, presets } from "../src/agents/projects/schema.ts";
import { liveHost, models } from "./live-host.mjs";

export async function projectFixture() {
  const sixMinutes = process.argv.includes("--six-minutes");
  const reminder = sixMinutes ? 360 : 2;
  const dir = path.resolve(
    ".dev/agent-lab",
    sixMinutes ? "project-live-six" : "project-live-short",
  );
  await mkdir(dir, { recursive: true });
  const root = await mkdtemp(path.join(dir, "site-"));
  await writeFile(path.join(root, "brief.txt"), "使用语义标签，兼顾键盘操作。");
  const task = (stage, model, title, reads = [], writes = [], after = []) => ({
    stage,
    model,
    title,
    goal: title,
    why: "按文件分工，避免并发冲突。",
    accept: "核对目标和实际产物。",
    reads,
    writes,
    after,
  });
  const tasks = [
    task(1, 1, "梳理展示内容与页面结构", ["brief.txt"]),
    task(2, 1, "实现页面结构与响应式样式", [], ["index.html"], [1]),
    task(2, 2, "实现页面交互脚本", [], ["app.js"], [1]),
    task(3, 2, "静态检查入口与引用"),
    task(4, 1, "复核交互与无障碍"),
    task(5, 1, "汇总交付说明"),
  ];
  const files = [
    {
      path: "index.html",
      content:
        '<!doctype html>\n<html lang="zh-CN">\n<head><title>消息展示</title></head>\n<body>\n  <main><h1>消息列表</h1></main>\n  <script src="app.js"></script>\n</body>\n</html>',
    },
    {
      path: "app.js",
      content:
        "const main = document.querySelector('main');\nmain.dataset.ready = 'true';",
    },
  ];
  let release,
    holdForStop = false;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const service = await liveHost(async ({ request, res, call, raw }) => {
    const prompt = request.messages.at(-1).content;
    if (prompt.includes("本次计划输入如下")) {
      return {
        parts: ['{"tasks":[', JSON.stringify(tasks).slice(1) + "}"],
        delay: 400,
      };
    }
    if (prompt === "滚动预览") {
      return {
        parts: [
          "正文第一行\n\n" + "输出\n\n".repeat(50) + "第一段末尾",
          "\n后续内容。",
        ],
        delay: 1600,
      };
    }
    if (prompt === "测试静默" || prompt.startsWith("连通性检查。")) {
      res.flushHeaders();
      return;
    }
    if (prompt === "再次对话") return { parts: ["新的回答"], delay: 50 };
    if (prompt === "单聊流式预览")
      return { parts: ["已收到问题", "，这是最终答案。"], delay: 1400 };
    const row = prompt.split("\n").find((s) => s.startsWith("本次任务 "));
    if (!row) throw Error("unexpected test prompt");
    const entry = JSON.parse(row.slice("本次任务 ".length));
    if (entry.stage !== 2) {
      const data = { summary: "本地检查已完成" };
      if (entry.stage === 4) data.approved = true;
      return { parts: [JSON.stringify(data)], delay: 90 };
    }
    const index = entry.model - 1;
    const summary = [
      "先确定导航和标题层级，再按窄屏布局检查页面。",
      "使用独立脚本绑定交互，保持页面结构不变。",
    ][index];
    const out = JSON.stringify({ summary, files: [files[index]] });
    const split = out.indexOf('content":"') + 10 + (index === 0 ? 94 : 43);
    const emit = (delta) =>
      res.write(
        "data: " +
          JSON.stringify({
            model: call.model,
            choices: [{ index: 0, delta }],
          }) +
          "\r\n\r\n",
      );
    res.writeHead(200, { "content-type": "text/event-stream" });
    emit({
      reasoning_content: "HIDDEN_TEST_FIELD",
      tool_calls: [{ id: "TOOL_INPUT_TEST" }],
    });
    emit({
      reasoning_summary: index
        ? "逐项检查交互行为。"
        : "先核对入口和依赖关系。",
    });
    emit({ content: out.slice(0, split) });
    if (holdForStop) return;
    await gate;
    if (!res.destroyed) {
      emit({ content: out.slice(split) });
      res.end("data: [DONE]\r\n\r\n");
    }
  });
  const workflow = presets.find((f) => f.id === "html-page");
  const routes = models.slice(0, 2).map((model, i) => ({
    ...fromMagpie("direct", model, "live-task-" + i, service.url + "/v1"),
    displayName: ["页面开发", "交互开发"][i],
    family: ["claude", "deepseek"][i],
  }));
  const config = {
    ...initialConfig(routes, workflow.id),
    permission: "full",
    accountLimit: 2,
    parallel: 2,
  };
  config.members.forEach((m) => {
    m.access = "full";
  });
  const project = { id: "web-test", name: "页面协作", path: root, config };
  const room = {
    id: "flow",
    mode: "team",
    lead: "primary",
    slots: {},
    rows: [],
    projectId: project.id,
    workflow,
  };
  const solo = {
    id: "solo",
    mode: "primary",
    lead: "primary",
    slots: { primary: routes[0] },
    rows: [],
  };
  async function run(call, inv, p) {
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(14000);
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    const phase = (s) =>
      p.locator('.board[data-phase="' + s + '"]').waitFor({ timeout: 18000 });
    const rooms = () =>
      p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.rooms.2")));
    const seed = async (list) => {
      await p.evaluate(
        ({ list, project, routes }) => {
          for (const [key, value] of Object.entries({
            "agentschat.projects.1": [project],
            "agentschat.routes": routes,
            "agentschat.rooms.2": list,
            "agentschat.active-room.1": list[0].id,
          }))
            localStorage.setItem(key, JSON.stringify(value));
        },
        { list, project, routes },
      );
      await p.reload();
    };
    const approveCandidates = async () => {
      const { spec } = (await rooms())[0].job;
      await p.getByRole("button", { name: /批准并执行/ }).click();
      if (spec.deliveryMode === "analyzeThenImplement") {
        await phase("implementationApproval");
        await click("授权实施");
      }
      if (["implement", "analyzeThenImplement"].includes(spec.deliveryMode)) await click("仅生成候选");
    };
    const shot = (selector, name) =>
      p.locator(selector).screenshot({
        path: path.join(dir, name + ".png"),
        animations: "disabled",
      });
    const set = async (interval, remind) => {
      await p.getByLabel("心跳检查间隔").fill(String(interval));
      await p.getByLabel("无新输出提醒").fill(String(remind));
      await click("保存设置");
    };
    try {
      await seed([
        room,
        { ...solo, rows: [{ role: "user", text: "检查会话切换" }] },
      ]);
      await p.locator("nav .monitor-trigger").click();
      assert.equal(await p.getByLabel("无新输出提醒").inputValue(), "360");
      assert.equal(await p.getByLabel("心跳检查间隔").inputValue(), "10");
      await shot("dialog.studio-sheet", "settings");
      await p.getByLabel("心跳检查间隔").fill("0");
      assert(
        await p
          .getByRole("button", { name: "保存设置", exact: true })
          .isDisabled(),
      );
      await set(10, reminder);
      await p.reload();
      await p
        .getByLabel("项目目标")
        .fill("实现消息展示页，拆分页面结构和交互脚本。");
      await click("生成计划");
      await phase("plan");
      const initial = (await rooms())[0].job;
      assert.equal(initial.view.cells.length, 6);
      await approveCandidates();
      const first = p.locator('.task-card[data-task="1"]');
      const second = p.locator('.task-card[data-task="2"]');
      await p
        .locator(".task-card[data-state=busy] > summary .output-hint")
        .nth(1)
        .waitFor({ state: "attached" });
      assert.equal(await p.locator(".task-card:not([open]) .task-live").count(), 0);
      for (const row of [first, second]) {
        if (!(await row.evaluate((el) => el.open)))
          await row.locator(":scope>summary").click();
      }
      await first.getByText(/先确定导航和标题层级/).waitFor();
      await second.getByText(/独立脚本绑定交互/).waitFor();
      assert.doesNotMatch(
        await first.innerText(),
        /独立脚本绑定交互|HIDDEN_TEST_FIELD|TOOL_INPUT_TEST/,
      );
      assert.doesNotMatch(
        await second.innerText(),
        /先确定导航和标题层级|HIDDEN_TEST_FIELD|TOOL_INPUT_TEST/,
      );
      assert.match(await first.innerText(), /先核对入口和依赖关系/);
      const id = initial.view.id;
      const read = () => call("flow_live", { id, known: [] });
      const frames = await read();
      const previous = frames.find((f) => f.slot === 2);
      const before = (await call("flow_status", { id })).version;
      // The two opening transports can still publish receipts. Drain them
      // before asserting that the held run returns an empty status response.
      async function stableStatus(known) {
        let result = await call("flow_status", { id, known });
        assert.equal(result.view.id, id);
        assert.ok(result.cursor && result.cursor !== known);
        for (let i = 0; i < 15; i++) {
          await pause(60);
          const next = await call("flow_status", { id, known: result.cursor });
          if (next === null) return result;
          assert.equal(next.view.id, id);
          assert.ok(next.cursor && next.cursor !== result.cursor);
          result = next;
        }
        assert.fail("unchanged status kept returning a full snapshot");
      }
      const initialStatus = await stableStatus("");
      assert(previous.outputAt);
      assert(!existsSync(path.join(root, "app.js")));
      assert.doesNotMatch(
        JSON.stringify(await rooms()),
        /先确定导航|doctype|逐项检查交互/,
      );
      assert.doesNotMatch(
        JSON.stringify(frames),
        /HIDDEN_TEST_FIELD|TOOL_INPUT_TEST/,
      );
      if (sixMinutes) {
        for (const elapsed of [60, 125, 175, 240, 300, 355]) {
          await pause(
            Math.max(0, previous.outputAt + elapsed * 1000 - Date.now()),
          );
          const frame = (await read()).find((f) => f.slot === 2);
          assert.equal(frame.outputAt, previous.outputAt);
          assert.equal(frame.mode, "http");
          assert(frame.checked > previous.checked);
          assert(!(await first.locator(".live-warning").isVisible()));
          console.log(
            "steady after",
            elapsed,
            "s",
            frame.checks,
            "checks",
            service.calls.length,
            "POSTs",
          );
        }
      }
      await first.locator(".live-warning").waitFor();
      if (sixMinutes) {
        assert(Date.now() - previous.outputAt >= 360000);
        assert.equal(service.calls.length, 4);
        console.log("360s reminder visible, two tasks continue");
        await shot('.task-card[data-task="1"]', "six-minutes");
      }
      await p.locator(".run-metrics .monitor-trigger").click();
      assert.equal(
        await p.getByLabel("无新输出提醒").inputValue(),
        String(reminder),
      );
      await set(1, 0);
      await first.locator(".live-warning").waitFor({ state: "hidden" });
      await first.getByRole("button", { name: "执行记录" }).click();
      await pause(1850);
      const current = (await read()).find((f) => f.slot === 2);
      assert(
        current.checks > previous.checks && current.checked > previous.checked,
      );
      assert.equal(current.outputAt, previous.outputAt);
      assert.equal((await call("flow_status", { id })).version, before);
      await first.locator(":scope>summary").click();
      await first.locator(":scope>summary").click();
      await first.locator(".task-live .live-content-body").filter({ hasText: "先确定导航和标题层级" }).waitFor();
      await shot('.task-card[data-task="1"]', "task");
      await shot('.task-group:has(.task-card[data-task="1"])', "parallel");
      await p.getByRole("button", { name: /调度记录/ }).click();
      await p.getByRole("button", { name: /^任务\s*6/ }).click();
      await first.locator(":scope>summary").click();
      await first.getByText(/先确定导航和标题层级/).waitFor();
      await p.locator("nav").getByText("检查会话切换", { exact: true }).click();
      await p.locator(".board").waitFor({ state: "detached" });
      await p
        .locator("nav")
        .getByText(/实现消息展示页/)
        .first()
        .click();
      await phase("working");
      if (!(await first.evaluate((el) => el.open)))
        await first.locator(":scope>summary").click();
      await first.getByText(/先确定导航和标题层级/).waitFor();
      assert.equal(service.calls.length, 4);
      assert.doesNotMatch(
        await first.innerText(),
        /独立脚本绑定交互|HIDDEN_TEST_FIELD|TOOL_INPUT_TEST/,
      );
      console.log("PASS switched rooms and reopened the task without replay");
      release();
      await phase("preview");
      assert.equal(service.calls.length, 7);
      const terminal = await stableStatus(initialStatus.cursor);
      assert.notEqual(terminal.cursor, initialStatus.cursor);
      assert.equal(terminal.view.status, "preview");
      assert.equal(await call("flow_status", { id, known: terminal.cursor }), null);
      assert.equal((await call("flow_status", { id })).peak, 2);
      assert(!existsSync(path.join(root, "index.html")));
      await p.getByRole("button", { name: /验收并应用/ }).click();
      await click("确认写入");
      await phase("done");
      for (const f of files)
        assert.equal(
          await readFile(path.join(root, f.path), "utf8"),
          f.content,
        );
      console.log(
        "PASS 6 tasks, 2 live channels, pre-approval isolation, heartbeat update and disabled reminder",
      );
      const old = structuredClone(initial);
      old.view.status = "failed";
      old.view.stage = 2;
      old.view.cells[1].state = "failed";
      old.view.cells[1].note = "客户端 170 秒未完成，已结束本次进程，未重试";
      old.view.ended = Date.now();
      await seed([{ ...room, job: old }]);
      await click("重新开始");
      await click("载入计划");
      await phase("plan");
      const replayed = await rooms();
      assert.equal(replayed.length, 1);
      assert.equal(replayed[0].id, room.id);
      assert.equal(replayed[0].job.restoredFrom, old.view.id);
      assert.equal(replayed[0].jobHistory.length, 1);
      assert.deepEqual(replayed[0].jobHistory[0], old);
      assert.equal(replayed[0].job.view.calls, 0);
      assert.equal(service.calls.length, 7);
      await click("放弃");
      if (await p.locator("dialog").isVisible()) await click("确认放弃");
      await phase("cancelled");
      console.log(
        "PASS old 170-second failure safely restored without calling any model",
      );
      holdForStop = true;
      await seed([room]);
      await p.getByLabel("项目目标").fill("检查两个任务仍在执行时能立刻停止。");
      await click("生成计划");
      await phase("plan");
      await approveCandidates();
      await p
        .locator(".task-card[data-state=busy] > summary .output-hint")
        .nth(1)
        .waitFor({ state: "attached" });
      for (let i = 0; i < 60 && service.calls.length < 11; i++)
        await pause(100);
      assert.equal(service.calls.length, 11);
      await click("暂停派发");
      await phase("paused");
      await click("继续执行");
      await phase("working");
      await click("停止");
      if (await p.locator("dialog").isVisible()) await click("确认放弃");
      await phase("cancelled");
      const stopped = service.calls.slice(-2);
      for (let i = 0; i < 40 && stopped.some((c) => !c.closed); i++)
        await pause(100);
      assert(stopped.every((c) => c.closed));
      assert.equal(service.calls.length, 11);
      for (const f of files)
        assert.equal(
          await readFile(path.join(root, f.path), "utf8"),
          f.content,
        );
      console.log(
        "PASS paused, resumed and stopped two open HTTP requests, unchanged files",
      );
      await p.setViewportSize({ width: 1280, height: 800 });
      await seed([solo]);
      const tests = p.locator(".connection-status button").first();
      await tests.click();
      const stopTest = p.getByRole("button", { name: "停止测试", exact: true });
      await stopTest.waitFor();
      for (let i = 0; i < 40 && service.calls.length === 11; i++)
        await pause(80);
      assert.equal(service.calls.length, 12);
      await stopTest.click();
      await p.getByText("测试已停止", { exact: true }).waitFor();
      for (let i = 0; i < 35 && !service.calls.at(-1).closed; i++)
        await pause(80);
      assert(service.calls.at(-1).closed);
      // Empty, unsent solo shells are not retained in room storage.
      assert.deepEqual((await rooms()).flatMap(room => room.rows), []);
      assert.equal(await p.getByLabel("输入消息").inputValue(), "");
      console.log(
        "PASS cancelled a pending connection test without adding a message",
      );
      const send = async (text) => {
        await p.getByLabel("输入消息").fill(text);
        await p.getByRole("button", { name: "发送", exact: true }).click();
      };
      await send("单聊流式预览");
      await p
        .locator(".chat-monitor .live-content-body")
        .filter({ hasText: "已收到问题" })
        .waitFor();
      await p
        .getByText(/这是最终答案/)
        .last()
        .waitFor();
      await p.locator(".chat-monitor").waitFor({ state: "hidden" });
      await send("滚动预览");
      const contents = p.locator(".chat-monitor .live-content-body");
      await contents.filter({ hasText: "第一段末尾" }).waitFor();
      await contents.evaluate((el) => {
        el.scrollTop = 0;
      });
      await p.getByRole("button", { name: "回到最新" }).click();
      await p.waitForFunction(() => {
        const box = document.querySelector(".chat-monitor .live-content-body");
        return (
          box &&
          box.scrollTop > 0 &&
          box.scrollTop + box.clientHeight >= box.scrollHeight - 3
        );
      });
      await p.locator(".chat-monitor").waitFor({ state: "hidden" });
      await send("测试静默");
      await p.locator('.chat-monitor [data-mode="http"]').waitFor();
      await click("停止生成");
      await p.locator(".chat-monitor").waitFor({ state: "hidden" });
      await send("再次对话");
      await p.getByText("新的回答", { exact: true }).waitFor();
      await p.setViewportSize({ width: 820, height: 600 });
      await p.locator("nav .monitor-trigger").click();
      await click("恢复默认");
      const bounds = await p.locator("dialog.studio-sheet").boundingBox();
      assert(
        bounds.x >= 0 &&
          bounds.y >= 0 &&
          bounds.x + bounds.width <= 821 &&
          bounds.y + bounds.height <= 601,
      );
      await p.getByLabel("直连 API 请求流式输出").uncheck();
      await click("保存设置");
      await p.reload();
      await p.locator("nav .monitor-trigger").click();
      assert(!(await p.getByLabel("直连 API 请求流式输出").isChecked()));
      await click("恢复默认");
      assert(await p.getByLabel("直连 API 请求流式输出").isChecked());
      console.log(
        "PASS follow latest, compact settings and stream toggle persistence",
      );
      assert.equal(await p.getByLabel("无新输出提醒").inputValue(), "360");
      await click("保存设置");
      assert.deepEqual(errors, []);
      console.log(
        "PASS solo partial, manual stop, owner released and 360s reset",
      );
    } catch (e) {
      await p
        .screenshot({
          path: path.join(dir, "failure.png"),
          animations: "disabled",
        })
        .catch(() => {});
      console.log(
        "Fixture calls",
        service.calls.length,
        "phase",
        await p
          .locator(".board")
          .getAttribute("data-phase", { timeout: 500 })
          .catch(() => "none"),
        errors,
      );
      throw e;
    }
  }
  return {
    host: service.url,
    run,
    close() {
      release();
      service.close();
    },
  };
}
