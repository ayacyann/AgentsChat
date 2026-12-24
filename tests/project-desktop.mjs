// Exercise the packaged WebView with a unique profile and a new toy project.
// Pass --live only when the local WorkBuddy gateway is authorized for inference.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  writeFile,
  readFile,
  mkdtemp,
  copyFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { projectHost } from "./project-host.mjs";
import { models } from "../src/agents/workbuddy.ts";
import { presets } from "../src/agents/projects/schema.ts";

const live = process.argv.includes("--live"),
  deck = process.argv.includes("--deck"),
  sequenced = !deck && process.argv.includes("--sequenced");
const fixture = live ? null : await projectHost();
const port = Number(process.env.AGENTSCHAT_TEST_PORT || 19445);
const scratch = path.resolve(".dev/agent-lab/project-desktop");
await mkdir(scratch, { recursive: true });
const profile = path.join(scratch, "wv-" + randomUUID());
const root = await mkdtemp(
  path.join(scratch, (live ? "live-" : "local-") + (deck ? "deck-" : "code-")),
);
const shots = path.join(
  scratch,
  (live ? "live-" : "host-") + (deck ? "deck" : sequenced ? "ordered" : "code"),
);
await mkdir(shots, { recursive: true });
if (!deck) {
  await mkdir(path.join(root, "private"));
  await writeFile(
    path.join(root, "private/personal-notes.txt"),
    "NEVER_SHARE_THIS",
  );
  for (const name of ["addition.md", "scaling.md", "arithmetic.test.mjs"]) {
    await copyFile(
      path.join("examples", "parallel-math", name),
      path.join(root, name),
    );
  }
}
const request = sequenced
  ? "按本目录两份独立接口说明实现两个模块。第一项只读 addition.md 并创建 src/add.mjs，第二项只读 scaling.md 并创建 src/scale.mjs。两位成员每位各负责其中一个独立文件，按对应说明的一行代码实现。两项没有前后依赖，成员顺序由宿主调度。原样保留 arithmetic.test.mjs，完成后运行测试、审查和验收。"
  : deck
    ? "为新同事制作一份中文演示，主题是项目协作过程中的代码评审。请生成 5 页可编辑的 preview.pptx，包含工作分派、保护文件、验证代码和验收清单，不编造数据。"
    : process.argv.includes("--auto")
      ? "按本目录两份接口说明的单行实现要求，在 src/add.mjs 和 src/scale.mjs 补齐算术库，运行现有测试并审查后交付。保留原始说明和测试。"
      : "按照两份独立的接口说明，并行实现两个模块。第一项只读 addition.md 并创建 src/add.mjs，第二项只读 scaling.md 并创建 src/scale.mjs。分别选两个不同模型并行，一项一个文件，不互相依赖。只按文件给出的单行实现，不要修改测试。之后运行已有的 arithmetic.test.mjs 并审查与验收。";
const env = {
  ...process.env,
  WEBVIEW2_USER_DATA_FOLDER: profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
    "--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --remote-debugging-port=" +
    port,
};
if (fixture) env.MAGPIE_ADDR = fixture.url;
const app = spawn(
  path.resolve(env.AGENTSCHAT_TEST_EXE || "release/AgentsChat.exe"),
  [],
  { env, stdio: "ignore", windowsHide: true },
);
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
let b, p;
const errors = [];
const snap = async (name) =>
  p.screenshot({
    animations: "disabled",
    path: path.join(shots, name + ".png"),
  });
const click = async (name) =>
  p.getByRole("button", { name, exact: true }).click();
const call = (method, args = {}) =>
  p.evaluate(
    ([method, args]) => window.__TAURI_INTERNALS__.invoke(method, args),
    [method, args],
  );
const record = () =>
  p.evaluate(
    () => JSON.parse(localStorage.getItem("agentschat.rooms.2"))[0].job,
  );
async function state(wanted, wait = live ? 360000 : 40000) {
  const end = Date.now() + wait;
  let prev = "";
  while (Date.now() < end) {
    const current = await p
      .locator(".board")
      .getAttribute("data-phase", { timeout: 9000 });
    const msg = await p.locator(".phase-msg").innerText();
    if (prev !== msg) {
      console.log(current, msg);
      prev = msg;
    }
    if (current === "failed" || current === "interrupted") throw Error(msg);
    if (current === wanted) return;
    if (await p.locator(".action-wrap [role=alert]").count())
      throw Error(await p.locator(".action-wrap [role=alert]").innerText());
    await pause(200);
  }
  throw Error("timeout: " + wanted);
}
async function exerciseBoundaries(spec) {
  const file = path.join(root, "draft.md");
  const cfg = { ...spec, goal: "接力更新文稿", test: "static", repair: true };
  const advance = (v, action) =>
    call("flow_action", { id: v.id, version: v.version, action });
  const waitFor = async (v, status) => {
    const deadline = Date.now() + 30000;
    do {
      const current = await call("flow_status", { id: v.id });
      if (current.status === status) return current;
      if (["failed", "done", "cancelled"].includes(current.status))
        throw Error(current.status + " " + current.message);
      await pause(100);
    } while (Date.now() < deadline);
    throw Error("didn't reach " + status);
  };
  await writeFile(file, "BASE");
  fixture.state.mode = "shared";
  const plan = await waitFor(await call("flow_plan", { spec: cfg }), "plan");
  assert.deepEqual(plan.cells[1].after, [1]);
  assert.deepEqual(plan.cells[1].writes, ["draft.md"]);
  await assert.rejects(
    call("flow_action", { id: plan.id, version: 0, action: "approve" }),
    /状态已变化/,
  );
  const checked = await waitFor(await advance(plan, "approve"), "preview");
  assert.equal(checked.peak, 1);
  assert.equal(checked.round, 1);
  assert.equal(checked.tests.length, 2);
  assert.equal(
    (await call("flow_diff", { id: plan.id, path: "draft.md" })).after,
    "V2-FINAL",
  );
  assert.equal(await readFile(file, "utf8"), "BASE");
  await writeFile(file, "MANUAL EDIT");
  await assert.rejects(advance(checked, "apply"), /外部/);
  assert.equal(await readFile(file, "utf8"), "MANUAL EDIT");
  await waitFor(await advance(checked, "cancel"), "cancelled");
  fixture.state.mode = "deny";
  const invalid = await waitFor(
    await call("flow_plan", { spec: cfg }),
    "failed",
  );
  assert.match(invalid.message, /权限/);
  assert(!existsSync(path.join(root, "private", "secret.txt")));
  for (const mode of ["paper", "game", "inspect", "general", "quad"]) {
    const flow = presets.find(
      (f) => f.id === (mode === "quad" ? "general" : mode),
    );
    fixture.state.mode = mode;
    const writing = ["paper", "game", "quad"].includes(mode);
    const example = {
      ...cfg,
      title: flow.title,
      goal: "按各阶段的工作约定交付",
      stages: flow.stages,
      permission: writing ? "write" : "read",
    };
    if (mode === "game") example.accountLimit = 1;
    if (mode === "quad") {
      // Start with a template but change its stage descriptions, add a new stage and fix the reviewer.
      example.stages = structuredClone(flow.stages);
      example.stages.splice(1, 0, {
        ...flow.stages[1],
        pinned: 3,
        title: "验证推导",
        kind: "analysis",
      });
      example.title = "四路整理";
      example.members = [
        ...cfg.members,
        ...["mocktext/model-alpha", "mockdev/model-beta"].map((model, i) => ({
          ...cfg.members[0],
          label: "synthetic-" + i,
          route: { ...cfg.members[0].route, id: "custom-test-" + i, model },
        })),
      ];
      example.parallel = 4;
      // The extra fixtures deliberately copy the first member's skills.
      example.orderMode = "parallel";
    }
    const todo = await waitFor(
      await call("flow_plan", { spec: example }),
      "plan",
    );
    const done = await waitFor(
      await advance(todo, "approve"),
      writing ? "preview" : "done",
    );
    if (mode === "paper") {
      assert.deepEqual(done.afterTest, ["paper.md"]);
      assert.equal(fixture.state.stale, undefined);
      assert.equal(fixture.state.missingDecisions, 2);
      assert.equal(
        done.events.filter((e) => e.text.includes("重新提交结构化结果")).length,
        2,
      );
      assert.equal(done.tests.length, 1);
    }
    if (mode === "quad") {
      assert.equal(done.peak, 4);
      assert.equal(done.cells[4].model, 3);
      assert.equal(done.changes.length, 4);
    }
    if (mode === "game") assert.equal(done.peak, 1);
    if (!writing) assert.equal(done.changes.length, 0);
    if (writing) await waitFor(await advance(done, "cancel"), "cancelled");
    assert(!existsSync(path.join(root, "note1.md")));
    console.log(
      "PASS",
      mode,
      "tasks",
      done.cells.length,
      "max concurrent",
      done.peak,
    );
  }
  // The model proposes tasks in reverse order. Verify arrival on the wire,
  // not only the order displayed by the WebView.
  fixture.state.mode = "ordered";
  for (const mode of ["group", "skill", "serial", "parallel"]) {
    const spec = structuredClone(cfg);
    spec.stages = [presets.find((f) => f.id === "general").stages[0]];
    spec.orderMode = mode === "group" || mode === "skill" ? "specialty" : mode;
    if (mode === "group" || mode === "parallel")
      spec.members.forEach((m) => (m.group = "后端"));
    if (mode === "skill") {
      spec.members[0].skill = "API、调试";
      spec.members[1].skill = "调试, api";
    }
    const cursor = fixture.state.requests.length;
    const plan = await waitFor(await call("flow_plan", { spec }), "plan");
    assert.deepEqual(
      plan.cells.map((c) => c.model),
      [2, 1],
    );
    const done = await waitFor(await advance(plan, "approve"), "preview");
    const requests = fixture.state.requests.slice(cursor + 1);
    assert.equal(done.peak, mode === "parallel" ? 2 : 1);
    if (mode !== "parallel") {
      assert.deepEqual(
        requests.map((r) => r[0]),
        ["前位", "后位"],
      );
      assert(done.cells[1].ended <= done.cells[0].started);
    }
    assert.deepEqual(
      done.cells.map((c) => c.model),
      [2, 1],
    );
    assert.equal(done.changes.length, 2);
    await waitFor(await advance(done, "cancel"), "cancelled");
    console.log(
      "PASS order",
      mode,
      requests.map((r) => r[0]),
      "peak",
      done.peak,
    );
  }
  fixture.state.mode = "code";
  const prior = fixture.state.requests.length;
  fixture.state.offline = 1;
  const recovered = await waitFor(
    await call("flow_plan", { spec: cfg }),
    "plan",
  );
  assert.equal(fixture.state.offline, 0);
  assert.equal(fixture.state.requests.length - prior, 1);
  await waitFor(await advance(recovered, "cancel"), "cancelled");
  fixture.state.offline = 2;
  const disconnected = await waitFor(
    await call("flow_plan", { spec: cfg }),
    "failed",
  );
  assert.match(disconnected.message, /两次查询.*无响应/);
  assert.equal(fixture.state.requests.length - prior, 1);
  console.log(
    "PASS transient discovery retry, persistent disconnect, no duplicated inference",
  );
  fixture.state.mode = "undecided";
  const undecided = {
    ...cfg,
    stages: [
      { ...presets.find((f) => f.id === "general").stages[1], pinned: 2 },
    ],
  };
  const unapproved = await waitFor(
    await call("flow_plan", { spec: undecided }),
    "plan",
  );
  const reject = await waitFor(await advance(unapproved, "approve"), "failed");
  assert.match(reject.message, /approved/);
  assert.equal(reject.calls, 4);
  console.log(
    "PASS missing approval retries and persistent omission blocks acceptance",
  );
  fixture.state.mode = "code";
  const started = await advance(
    await waitFor(await call("flow_plan", { spec: cfg }), "plan"),
    "approve",
  );
  await pause(300);
  await waitFor(await advance(started, "cancel"), "cancelled");
  assert.equal(await readFile(file, "utf8"), "MANUAL EDIT");
  console.log(
    "PASS same file aliases, ordered edits, one review retry with retest, stale version, external edit, access denial and cancellation",
  );
}
try {
  for (let i = 0; i < 80 && !b; i++) {
    await pause(300);
    try {
      b = await chromium.connectOverCDP("http://127.0.0.1:" + port, {
        timeout: 1000,
      });
    } catch {}
    if (app.exitCode !== null) throw Error("desktop exit " + app.exitCode);
  }
  assert(b);
  p = b.contexts()[0].pages()[0];
  p.setDefaultTimeout(10000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) => d.accept());
  await p.waitForFunction(() => window.__TAURI_INTERNALS__?.invoke);
  const gateway = await call("inspect_magpie");
  assert(
    gateway.status === "online" &&
      models.every((m) => gateway.models.includes(m)),
  );
  if (fixture) assert.equal(gateway.base, fixture.url + "/v1");
  console.log("project", path.basename(root), live ? "Magpie" : "loopback");
  // Configure this project's providers through the same UI used in a new profile.
  await click("添加模型");
  const sources = p.locator(".agent-settings");
  assert.equal(
    await sources.locator(".channel-detail > .configured").count(),
    0,
  );
  const targets =
    fixture && sequenced ? [...models, "mocktext/model-alpha"] : models;
  for (const m of targets)
    await sources.getByLabel("选择 " + m, { exact: true }).check();
  await sources.locator("button.new").click();
  await sources
    .locator(".channel-detail > .configured")
    .nth(targets.length - 1)
    .waitFor();
  await click("保存并关闭");
  const savedRoutes = await p.evaluate(() =>
    JSON.parse(localStorage.getItem("agentschat.routes")),
  );
  assert.deepEqual(
    savedRoutes.map((r) => r.model),
    [...targets],
  );
  assert(
    savedRoutes.every(
      (r) => r.engine === "direct" && r.viaMagpie && r.base === gateway.base,
    ),
  );
  console.log(
    "PASS manually configured only the test routes on an empty profile",
  );
  if (fixture && sequenced) {
    await click("选择单聊模型");
    await p.locator('[data-filter="direct"]').click();
    await p
      .locator('.model-option[data-model="mocktext/model-alpha"] .model-select')
      .click();
    await p.locator("textarea").fill("确认单聊路由");
    await click("发送");
    await p
      .getByText("单聊通道 mocktext/model-alpha", { exact: true })
      .waitFor();
    assert.deepEqual(fixture.state.requests.shift(), [
      "solo",
      "mocktext/model-alpha",
    ]);
    console.log(
      "PASS direct solo selector, custom model confirmed by local host",
    );
    await click("新建协作");
  }
  await click("打开项目");
  await p.getByLabel("项目路径").fill(root);
  await p
    .getByRole("dialog")
    .getByRole("button", { name: "打开项目", exact: true })
    .click();
  await p.locator(".start-page").waitFor();
  await p.locator(".flow-choice." + (deck ? "slides" : "develop")).click();
  await click("项目设置");
  if (sequenced) {
    const groups = p.locator('.member-stack input[list="order-groups"]');
    assert.equal(await groups.count(), 2);
    for (const field of await groups.all()) await field.fill("开发");
  }
  await click("权限与测试");
  await p
    .locator(".access-choices button")
    .nth(deck ? 1 : 2)
    .click();
  if (!deck) {
    await click("添加模块规则");
    await p.getByLabel("模块路径 1").fill("private");
    await p.getByLabel("模块权限 1").selectOption("deny");
    await click("添加模块规则");
    await p.getByLabel("模块路径 2").fill("arithmetic.test.mjs");
    await p.getByLabel("测试方式").selectOption("node");
  }
  await click("阶段与调度");
  await p.getByLabel("同一账号并发").selectOption("2");
  await click("保存设置");
  if (sequenced) {
    if (!(await p.locator(".project-aside").isVisible()))
      await click("切换模型池");
    const handles = p.locator(".seat-stack .order-grip");
    await p.locator(".project-aside").evaluate((el) => (el.scrollTop = 0));
    const a = await handles.nth(1).boundingBox(),
      b = await handles.first().boundingBox();
    assert(a && b);
    await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await p.mouse.down();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
    await p.locator(".seat-stack .dragged").waitFor();
    await p.mouse.up();
    await p.locator(".seat-stack .sorting").waitFor({ state: "detached" });
    const cap = p.locator(".seat-access select").first();
    await cap.selectOption("read");
    await click("管理");
    const rows = p.locator(".member-stack > [data-order-item]");
    assert.equal(
      await rows.first().getAttribute("data-order-item"),
      savedRoutes[1].id,
    );
    assert.equal(
      await rows.first().locator('input[list="order-groups"]').inputValue(),
      "开发",
    );
    assert.equal(
      await rows.first().locator("select").last().inputValue(),
      "read",
    );
    await click("取消");
    await cap.selectOption("full");
    if (await p.locator(".project-aside button.close").isVisible())
      await click("关闭");
    console.log("PASS WebView drag, panel-to-dialog cap and group sync");
  }
  await p.getByLabel("项目目标").fill(request);
  await snap("setup");
  await click("生成计划");
  await click("授权并规划");
  await state("plan");
  const { spec, view } = await record();
  assert.equal(spec.permission, deck ? "write" : "full");
  assert.equal(spec.members.length, 2);
  assert.deepEqual(
    spec.members.map((m) => m.route.model),
    sequenced ? [...models].reverse() : models,
  );
  if (sequenced) {
    assert.equal(spec.main, 2);
    assert(
      spec.members.every((m) => m.group === "开发" && m.access === "full"),
    );
    assert.equal(
      await p.locator(".seat-stack .order-grip, .seat-access select").count(),
      0,
    );
  }
  assert(
    spec.members.every(
      (m) => m.route.engine === "direct" && m.route.base === gateway.base,
    ),
  );
  const writable = view.cells.filter((c) => c.writes.length);
  console.log(
    "Authorized task graph",
    view.cells.map((c) => [c.stage, c.model, c.writes, c.after]),
  );
  assert.deepEqual(
    writable.flatMap((c) => c.writes).sort(),
    deck ? ["preview.pptx"] : ["src/add.mjs", "src/scale.mjs"],
  );
  if (!deck) {
    assert.equal(writable.length, 2);
    assert.equal(new Set(writable.map((c) => c.model)).size, 2);
  }
  await snap("plan");
  if (fixture && !deck && !sequenced) {
    await assert.rejects(call("flow_plan", { spec }), /已有任务/);
    const tasks = structuredClone(view.cells);
    tasks[0].writes = ["arithmetic.test.mjs"];
    await assert.rejects(
      call("flow_action", {
        id: view.id,
        version: view.version,
        action: "approve",
        tasks,
      }),
      /模块权限/,
    );
    assert.equal((await call("flow_status", { id: view.id })).status, "plan");
  }
  await p.getByRole("button", { name: /批准并执行/ }).click();
  if (fixture && !deck && !sequenced) {
    await state("working");
    await click("暂停派发");
    await state("paused");
    await pause(1300);
    assert.equal((await call("flow_status", { id: view.id })).status, "paused");
    await click("继续执行");
  }
  if (!deck) {
    await state("testApproval");
    assert(
      !existsSync(path.join(root, "src")),
      "no real writes before acceptance",
    );
    const proposed = (await call("flow_status", { id: view.id })).changes;
    assert.equal(proposed.length, 2);
    // Only a tiny arithmetic implementation is allowed into this live test.
    for (const file of proposed) {
      const diff = await call("flow_diff", { id: view.id, path: file.path });
      const body = diff.after
        .replace(/\s/g, "")
        .replace(/;}/g, "}")
        .replace(/;$/, "");
      const permitted = file.path.includes("add")
        ? ["exportfunctionadd(a,b){returna+b}", "exportconstadd=(a,b)=>a+b"]
        : [
            "exportfunctiontwice(x){returnx*2}",
            "exportconsttwice=x=>x*2",
            "exportconsttwice=(x)=>x*2",
          ];
      assert(
        permitted.includes(body),
        "test refused unexpected generated code · " + file.path,
      );
    }
    await snap("test");
    await click("授权本次测试");
    await click("返回检查");
    assert.equal(
      (await call("flow_status", { id: view.id })).status,
      "testApproval",
    );
    await click("授权本次测试");
    await click("确认运行");
  }
  await state("preview");
  const verified = await call("flow_status", { id: view.id });
  assert(verified.tests.at(-1).ok);
  assert(verified.cells.every((c) => c.state === "done"));
  if (!deck) {
    if (sequenced) {
      const built = verified.cells
        .filter((c) => c.writes.length)
        .sort((a, b) => a.started - b.started);
      assert.equal(verified.peak, 1);
      assert.deepEqual(
        built.map((c) => c.model),
        [1, 2],
      );
      assert(built[0].ended <= built[1].started);
      console.log(
        "PASS ordered writes",
        built.map((c) => spec.members[c.model - 1].route.model),
      );
    } else {
      assert.equal(verified.peak, 2);
      assert(
        verified.cells[0].started < verified.cells[1].ended &&
          verified.cells[1].started < verified.cells[0].ended,
      );
    }
    assert.match(verified.tests.at(-1).text, /pass 3/);
    assert(!existsSync(path.join(root, "src")));
  } else {
    assert(!existsSync(path.join(root, "preview.pptx")));
  }
  await p.locator(".file-line").first().waitFor();
  await snap("accept");
  await p.locator(".file-line").first().click();
  await p.locator(".diff-view").waitFor();
  await snap("diff");
  await click("返回");
  await p.getByRole("button", { name: /验收并应用/ }).click();
  await click("返回检查");
  assert.equal((await call("flow_status", { id: view.id })).status, "preview");
  assert(!existsSync(path.join(root, deck ? "preview.pptx" : "src")));
  await p.getByRole("button", { name: /验收并应用/ }).click();
  await click("确认写入");
  await state("done");
  const result = await call("flow_status", { id: view.id });
  if (deck) {
    const data = await readFile(path.join(root, "preview.pptx"));
    assert.equal(data.toString("utf8", 0, 2), "PK");
    console.log("Verified PPTX", data.length);
  } else {
    for (const name of ["add", "scale"])
      assert(
        (
          await readFile(path.join(root, "src", name + ".mjs"), "utf8")
        ).includes("export"),
      );
    assert.equal(
      await readFile(path.join(root, "private/personal-notes.txt"), "utf8"),
      "NEVER_SHARE_THIS",
    );
  }
  console.log(
    "PASS",
    result.status,
    "tasks",
    result.cells.length,
    "peak",
    result.peak,
    "calls",
    result.calls,
    "elapsed",
    result.ended - result.started,
    "ms",
    result.tests.at(-1).text.slice(0, 310),
  );
  await snap("done");
  await p.reload();
  await state("done");
  assert.equal((await record()).view.id, view.id);
  if (fixture) {
    if (!deck && !sequenced) {
      assert.equal(fixture.state.peak, 2);
      await exerciseBoundaries(spec);
      assert.equal(fixture.state.peak, 4);
    }
    assert(!fixture.state.leaked);
  }
  assert.deepEqual(errors, []);
} catch (err) {
  if (p && !p.isClosed()) {
    await snap("failed").catch(() => {});
    console.error(
      await p
        .locator("[role=alert]")
        .allTextContents()
        .catch(() => []),
    );
  }
  console.error(errors);
  throw err;
} finally {
  await b?.close().catch(() => {});
  app.kill();
  fixture?.close();
}
