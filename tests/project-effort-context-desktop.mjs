// Run with AGENTSCHAT_TEST_EXE set to a separately built Windows executable.
// All CLI overrides and the receipts DB are scoped to the test process.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { fromClient, clientIds } from "../src/agents/engines.ts";
import { initialConfig, presets } from "../src/agents/projects/schema.ts";

const exe = path.resolve(process.env.AGENTSCHAT_TEST_EXE || "");
assert.ok(process.platform === "win32" && exe.endsWith(".exe") && fs.statSync(exe).isFile());
const powershell = cmd => execFileSync("pwsh.exe", ["-NoProfile","-NonInteractive","-Command",cmd],
  {windowsHide:true, encoding:"utf8", timeout:15000}).trim();
const idle = () => assert.equal(powershell('@(Get-Process -Name "AgentsChat*" -ErrorAction SilentlyContinue).Count'), "0");
idle();
const root = fs.mkdtempSync(path.join(os.tmpdir(),"agentschat-effort-"));
const local = name => path.join(root,name);
const shots = process.env.AGENTSCHAT_TEST_SHOTS;
if (shots) fs.mkdirSync(shots,{recursive:true});
for (const dir of ["web","temp","project"]) fs.mkdirSync(local(dir));
fs.writeFileSync(local("fixture-only"),"local");
const stub = local("cli.mjs");
const pictures = process.argv.includes("--pictures");
fs.copyFileSync(new URL("./fixtures/project-effort-cli.mjs",import.meta.url), stub);
if (pictures) {
  for (const dir of ["home/AppData/Local","home/AppData/Roaming"]) fs.mkdirSync(local(dir),{recursive:true});
  fs.mkdirSync(local("home/.gemini/antigravity-cli"),{recursive:true});
  fs.writeFileSync(local("home/.gemini/antigravity-cli/settings.json"), JSON.stringify({model:"gemini-pro-orchestrator-neon"}));
  fs.writeFileSync(local("picture-mode"),"fixture");
}
const clients = Object.fromEntries(clientIds.map(engine => [
  "AGENTSCHAT_" + engine.toUpperCase() + "_CLI",
  ["codex","antigravity"].includes(engine) || (pictures && engine==="claude") ? stub : local("unavailable.mjs"),
]));
const readRequests = () => fs.existsSync(local("requests.jsonl"))
  ? fs.readFileSync(local("requests.jsonl"),"utf8").trim().split(/\r?\n/).map(s => JSON.parse(s)) : [];
const tasksOnly = () => readRequests().filter(row => row.stage !== "segment");
const projectFiles = Array.from({length:9}, (_,i) => {
  const content = "示例 🧩 英文。\n".repeat(300);
  const start = Array.from(content).slice(0,2100).join("");
  const body = start + "FOCUS_MIDDLE_" + i + "\n" + content;
  const name = local("project/chapter-" + i + ".tex");
  fs.writeFileSync(name, body);
  return {name,body};
});
const button = (page,name) => page.getByRole("button",{name,exact:true});
const stored = (page,key) => page.evaluate(k => JSON.parse(localStorage.getItem("agentschat." + k)),key);
const phase = (page,value) => page.locator('.board[data-phase="' + value + '"]').waitFor({timeout:35000});
const runState = async page => (await stored(page,"rooms.2")).find(room => room.job)?.job;
const call = (page,name,args) => page.evaluate(({name,args}) => window.__TAURI_INTERNALS__.invoke(name,args),{name,args});
const seat = (page,id) => page.locator('.project-seat[data-order-item="' + id + '"] .seat-reasoning select');
const capture = async (page, name) => {
  if (shots) await page.screenshot({path:path.join(shots,name + ".png"),timeout:5000});
};

async function launch(test) {
  idle();
  const listener = net.createServer();
  await new Promise((ok,fail) => listener.once("error",fail).listen(0,"127.0.0.1",ok));
  const port = listener.address().port;
  await new Promise(ok => listener.close(ok));
  const child = spawn(exe,[],{windowsHide:true, stdio:"ignore", env:{
    ...process.env, ...clients, WEBVIEW2_USER_DATA_FOLDER:local("web"),
    ...(pictures && {
      HOME:local("home"),USERPROFILE:local("home"),
      LOCALAPPDATA:local("home/AppData/Local"),APPDATA:local("home/AppData/Roaming"),
    }),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port=" + port +
      " --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-background-timer-throttling",
    TMP:local("temp"), TEMP:local("temp"), MAGPIE_ADDR:"http://127.0.0.1:1",
    MAGPIE_KEY:"", MAGPIE_API_KEY:"",
  }});
  let browser, page, connectionError;
  try {
    console.log("Isolated EXE PID",child.pid,"port",port);
    for (let n = 0; n < 100 && !browser; n++) {
      await delay(250);
      assert.equal(child.exitCode,null);
      try { browser = await chromium.connectOverCDP("http://127.0.0.1:" + port,{timeout:2000}); }
      catch (e) { connectionError = String(e).split("\n")[0]; }
    }
    assert.ok(browser,"missing WebView2 " + (connectionError || ""));
    page = browser.contexts()[0].pages()[0];
    assert.ok(page);
    page.setDefaultTimeout(20000);
    await page.waitForFunction(() => window.__TAURI_INTERNALS__?.invoke && !!document.querySelector(".shell"));
    assert.match(page.url(), /^https?:\/\/tauri\.localhost\//);
    await page.locator("aside .recheck:enabled").first().waitFor({timeout:90000});
    await test(page);
  } catch (error) {
    if (page) {
      await capture(page,"desktop-error").catch(()=>{});
      console.error("Desktop diagnostics",await page.locator(".project-error,.phase-msg,.run-actions,.conversation-queue,.problem").allTextContents().catch(()=>[]));
    }
    console.error("Synthetic calls",readRequests());
    throw error;
  } finally {
    await browser?.close().catch(()=>{});
    if (child.exitCode === null) {
      try { powershell("[void](Get-Process -Id " + child.pid + " -ErrorAction Stop).CloseMainWindow()"); } catch {}
    }
    for (let n = 0; n < 40 && child.exitCode === null; n++) await delay(125);
    if (child.exitCode === null) child.kill();
    await delay(1000);
    idle();
  }
}

const flow = presets.find(f => f.id === "general");
const routes = [
  fromClient("codex","gpt-synthetic","fixture-lead"),
  fromClient("antigravity","gemini-synthetic-medium","fixture-analyst"),
  fromClient("codex","gpt-synthetic-review","fixture-review"),
];
const project = {id:randomUUID(), name:"合成文档", path:local("project"), config:initialConfig(routes,flow.id)};
project.config.members.forEach((m,i) => { m.label = ["规划员","资料员","复核员"][i]; m.access = "read"; });
const room = {id:randomUUID(), draftProjectId:project.id, mode:"team",lead:"primary",slots:{},rows:[],workflow:flow};
async function change(page, id, effort) {
  const drop = seat(page,id);
  assert.ok(await drop.isEnabled());
  await drop.selectOption(effort);
  await page.waitForFunction(({id, effort}) => {
    const config = JSON.parse(localStorage.getItem("agentschat.projects.1"))[0].config;
    const select = document.querySelector('.project-seat[data-order-item="' + id + '"] select[aria-label^="思考等级"]');
    return config.members.find(m => m.route.id === id)?.reasoning === effort &&
      select && !select.disabled && select.value === effort;
  },{id,effort});
}
async function observeExtraction(page,id) {
  const card = page.locator('.task-card[data-task="0"]');
  const frame = async () => (await call(page,"flow_live",{id,known:[]})).find(f => f.slot===1);
  try {
    await page.waitForFunction(() => document.querySelector('.task-card[data-task="0"] .live-segment')?.textContent.includes("正在提取第 1/"));
    if (!await card.evaluate(node => node.open)) await card.locator(":scope > summary").click();
    const meter = card.locator(".live-segment[role=status]");
    await meter.waitFor();
    // Route discovery can also probe while opening. Sample the child
    // process only once it is connected and its own check has arrived.
    await card.locator('.task-live[data-mode="cli"] .live-head button').filter({hasText:/心跳 \d+/}).waitFor();
    const a = await frame();
    assert.equal(a.progress.phase,"extract");
    assert.ok(a.progress.total>1 && a.progress.index===1 && a.checked>0 && a.mode==="cli");
    await delay(4100); // Beyond the 1 s check + 2.5 s stale threshold.
    const b = await frame();
    assert.deepEqual(a.progress,b.progress);
    assert.ok(b.checked>a.checked && b.checks>a.checks && b.revision>a.revision);
    assert.equal(b.round,a.round);
    assert.equal(b.text + b.summary,"");
    assert.equal(b.chars,0);
    assert.ok(!(await card.locator(".live-warning").count()));
    assert.doesNotMatch(await card.innerText(),/待确认运行状态|心跳待确认|等待模型返回正文|已校对资料|<AC-START/);
    const footer = await card.locator(".live-foot span").innerText();
    assert.match(footer,/^分段处理中/);
    assert.doesNotMatch(footer,/0 字/);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride",{width:820,height:620,deviceScaleFactor:1,mobile:false});
      await meter.scrollIntoViewIfNeeded();
      assert.ok(await meter.evaluate(el => el.scrollWidth<=el.clientWidth+1 && el.closest(".board").scrollWidth<=el.closest(".board").clientWidth+1));
      await capture(page,"segment-heartbeat");
    } finally {
      await cdp.send("Emulation.clearDeviceMetricsOverride");
      await cdp.detach();
    }
    console.log("PASS same segment advances real child probes without public deltas", a.checked, b.checked, a.checks, b.checks);
    await button(page,"暂停派发").click();
    await phase(page,"paused");
  } finally {
    fs.unlinkSync(local("hold-extraction"));
  }
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="0"] .live-segment')?.textContent.includes("已核对 1/"));
  const idle = await frame();
  assert.equal(idle.progress.settled,true);
  const requests = readRequests().length;
  await delay(3900);
  const still = await frame();
  assert.equal(still.checked,idle.checked);
  assert.equal(still.checks,idle.checks);
  assert.equal(readRequests().length,requests);
  assert.doesNotMatch(await card.innerText(),/待确认运行状态|等待心跳|心跳待确认|客户端进程运行中/);
  assert.match(await card.locator(".live-head").innerText(),/等待下一步/);
  await card.locator(".live-segment").evaluate(el => el.scrollIntoView({block:"center"}));
  await capture(page,"between-packets");
  await button(page,"继续执行").click();
  await phase(page,"working");
  console.log("PASS pause between packets retains the verified count without inventing heartbeats");
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="0"] .live-segment')?.textContent.includes("正在汇总"));
  assert.match(await card.locator(".live-segment").innerText(),/段已核对，正在汇总/);
}

async function exercise(page) {
  assert.ok(!(await stored(page,"projects.1"))?.length,"refusing to touch a populated profile");
  await page.evaluate(({project,routes,room}) => {
    localStorage.setItem("agentschat.monitor.1",JSON.stringify({interval:1,stream:true,remind:360}));
    for (const [k,v] of Object.entries({"projects.1":[project],"routes":routes,"rooms.2":[room],"active-room.1":room.id}))
      localStorage.setItem("agentschat." + k, JSON.stringify(v));
  },{project,routes,room});
  await page.reload();
  await page.locator(".project-aside .recheck:enabled").waitFor();
  const lead = seat(page,"fixture-lead");
  const analyst = seat(page,"fixture-analyst");
  await button(page,"配置").click();
  const input = page.getByLabel("输入上下文 Token 上限");
  assert.equal(await input.inputValue(),"");
  for (const invalid of ["0","-1","1.5","4294967296"]) {
    await input.fill(invalid);
    assert.equal(await input.getAttribute("aria-invalid"),"true");
    assert.ok(await button(page,"保存设置").isDisabled());
  }
  await input.fill("4500");
  await button(page,"保存设置").click();
  await page.locator("nav footer").getByRole("button",{name:"设置",exact:true}).click();
  const limit=page.getByLabel("最大回退次数",{exact:true});
  assert.equal(await limit.inputValue(),"2");
  assert.equal(await input.inputValue(),"4500");
  await limit.fill("5");
  await capture(page,"task-preferences");
  await button(page,"保存设置").click();
  await page.reload();
  await page.locator(".project-aside .recheck:enabled").waitFor();
  await page.getByLabel("项目目标").fill("AC_OFFLINE_FIXTURE 核对合成资料，保持只读");
  await button(page,"生成计划").click();
  await phase(page,"planning");
  assert.ok(await lead.isDisabled());
  await phase(page,"plan");
  const before = await runState(page);
  assert.equal(before.spec.contextTokenLimit,4500);
  assert.equal(before.spec.maxRollback,5);
  assert.equal(before.view.maxRollback,5,"Rust uses the saved scheduling preference on a new run");
  await page.locator("nav footer").getByRole("button",{name:"设置",exact:true}).click();
  assert.equal(await limit.inputValue(),"5");
  await limit.fill("2");
  await button(page,"保存设置").click();
  assert.equal((await stored(page,"projects.1"))[0].config.maxRollback,2);
  assert.equal((await runState(page)).view.maxRollback,5,"an existing plan keeps its authorized snapshot");
  console.log("PASS scheduling through preferences, profile reload and immutable native plan");
  await change(page,"fixture-lead","low");
  await change(page,"fixture-analyst","xhigh");
  await change(page,"fixture-review","medium");
  const selected = await runState(page);
  assert.equal(selected.view.id,before.view.id);
  assert.deepEqual(selected.spec,before.spec);
  assert.deepEqual(selected.view.cells,before.view.cells);
  assert.deepEqual(selected.view.agentContext,before.view.agentContext);
  assert.equal(await page.locator(".project-seat .seat-access").count(),0);
  assert.equal(tasksOnly().length,1);
  const args = {id:before.view.id, member:2, routeId:"fixture-analyst", reasoning:"low"};
  await assert.rejects(call(page,"flow_reasoning",{...args,version:before.view.version}),/状态已变化/);
  await assert.rejects(call(page,"flow_reasoning",{...args,reasoning:"max",version:selected.view.version}),/不支持/);
  await capture(page,"waiting");
  const follow = page.getByLabel("继续与主控对话");
  await follow.fill("AC_REVISION_FIXTURE 保持原分工");
  await follow.press("Enter");
  await page.waitForFunction(() => document.querySelector(".seat-reasoning select")?.disabled);
  await page.waitForFunction(() => document.querySelector(".phase-msg")?.textContent.includes("重新生成计划"));
  await page.locator(".seat-reasoning select:enabled").first().waitFor();
  assert.equal(await analyst.inputValue(),"xhigh");
  fs.writeFileSync(local("hold-reread"),"1");
  fs.writeFileSync(local("hold-extraction"),"1");
  await button(page,"批准并执行 3 项任务").click();
  await phase(page,"working");
  assert.ok(await lead.isDisabled() && await analyst.isDisabled());
  const active = await call(page,"flow_status",{id:args.id});
  await assert.rejects(call(page,"flow_reasoning",{...args,version:active.version}),/任务正在进行/);
  await observeExtraction(page,args.id);
  await page.waitForFunction(() => {
    const job = JSON.parse(localStorage.getItem("agentschat.rooms.2")).find(t => t.job).job;
    return job.view.usage.some(row => row.purpose === "read" && row.result === "pending");
  });
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="0"] .live-segment')?.textContent.includes("复用已核对"));
  await button(page,"暂停派发").click();
  await phase(page,"paused");
  const paused = await call(page,"flow_status",{id:args.id});
  assert.ok(await lead.isDisabled());
  await assert.rejects(call(page,"flow_reasoning",{...args,version:paused.version}),/任务正在进行/);
  fs.unlinkSync(local("hold-reread"));
  await page.locator(".seat-reasoning select:enabled").first().waitFor();
  const drained = await call(page,"flow_status",{id:args.id});
  assert.equal(drained.status,"paused");
  await change(page,"fixture-lead","minimal");
  assert.equal((await runState(page)).view.snapshotId,drained.snapshotId);
  assert.equal(tasksOnly().length,4);
  await button(page,"继续执行").click();
  await phase(page,"done");
  const job = await runState(page);
  const calls = tasksOnly();
  const segments = readRequests().filter(row => row.stage === "segment");
  const analyzed = segments.filter(row => row.protocol === "agy");
  assert.ok(analyzed.length>1 && analyzed.every(row => row.effort === "xhigh"));
  assert.ok(segments.some(row => row.protocol === "codex-app-server" && row.effort === "minimal"));
  for (let i=0;i<9;i++) assert.ok(analyzed.some(row => row.matches.includes(String(i))),"missing file " + i);
  assert.deepEqual(calls.map(x => [x.protocol,x.effort,x.stage]),[
    ["codex-app-server","high",0],["codex-app-server","low",0],
    ["agy","xhigh",1],["agy","xhigh",1],["codex-exec","medium",2],["codex-app-server","minimal",3],
  ]);
  assert.ok(calls[1].continuation && !calls[0].continuation);
  assert.ok(calls[2].compressed && !calls[2].focused);
  assert.equal(calls[2].model,"gemini-synthetic");
  assert.ok(calls[3].reread && calls[3].focused);
  assert.ok(calls[4].review && calls[4].upstream && calls[5].upstream);
  assert.equal(job.view.usage.length,6+segments.length);
  assert.equal(job.view.calls,readRequests().length);
  assert.equal(job.view.usage.filter(row => row.purpose === "segment").length,segments.length);
  assert.ok(job.view.events.some(e => e.text.includes("汇总标记均已核对")));
  assert.ok(job.view.usage.every(row => row.estimatedInputTokens > 0 && row.estimatedInputTokens <= 4500));
  assert.ok(job.view.events.some(e => e.text.includes("输入上下文已自动压缩")));
  assert.equal(job.view.rollbackCount,0);
  assert.equal(job.view.cells[1].review.decision,"findings");
  assert.deepEqual(job.view.cells[0].gaps,["未提供原始测量记录，误差待核验"]);
  assert.match(job.view.summary,/FIXTURE_RESULT_FINAL[\s\S]*误差待核验[\s\S]*附录缺少实验条件/);
  assert.ok(!JSON.stringify(job.view.agentContext).includes("已校对资料"));
  assert.equal(await page.locator(".live-segment:visible").count(),0);
  assert.equal(await page.locator('.task-card .state').filter({hasText:"已交付 · 有缺口"}).count(),2);
  const findings = page.locator('details[aria-label="已交付报告中的材料缺口"]');
  await findings.locator("summary").click();
  assert.equal(await findings.locator("li:visible").count(),2);
  await capture(page,"missing-evidence");
  console.log("PASS complete transport, targeted supplement, two audit findings, no retries, no private notes");
  console.log("PASS pending plan, revision, busy guard, authorized reread, pause, edit, resume, protocol arguments and completion",
    job.view.usage.map(row => [row.purpose,row.beforeCompression,row.estimatedInputTokens]));
  await change(page,"fixture-lead","xhigh");
  assert.deepEqual((await runState(page)).view,job.view);
  const toggle = page.getByRole("button",{name:/关键前置检查/});
  assert.match(await toggle.innerText(),/通过 9\/9/);
  assert.equal(await toggle.getAttribute("aria-expanded"),"false");
  await toggle.focus();
  await toggle.press("Space");
  assert.equal(await page.locator(".precondition-panel li:visible").count(),9);
  await capture(page,"expanded");
  await toggle.press("Enter");
  assert.equal(await page.locator(".precondition-panel li:visible").count(),0);
  await capture(page,"collapsed");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride",{width:820,height:620,deviceScaleFactor:1,mobile:false});
  await toggle.click();
  assert.equal(await page.locator(".precondition-panel li:visible").count(),9);
  const overflow = await toggle.evaluate(e => {
    const board = e.closest(".board");
    if (board.scrollWidth <= board.clientWidth + 1 && e.scrollWidth <= e.clientWidth + 1) return [];
    const right = board.getBoundingClientRect().left + board.clientWidth;
    return [board,...board.querySelectorAll("*")].filter(node =>
      node.clientWidth && (node.getBoundingClientRect().right > right + 1 || node.scrollWidth > node.clientWidth + 1)
    ).map(node => [node.localName,node.getAttribute("class"),node.clientWidth,node.scrollWidth,
      Math.round(node.getBoundingClientRect().right-right),getComputedStyle(node).overflowX]);
  });
  if (overflow.length) console.log("Narrow layout diagnostics",overflow.slice(0,35));
  assert.ok(await toggle.evaluate(e => e.scrollWidth <= e.clientWidth + 1 && e.closest(".board").scrollWidth <= e.closest(".board").clientWidth + 1));
  await capture(page,"narrow");
  const first = job.view.cells[0];
  assert.deepEqual(first.responses.map(record => record.kind), ["read", "reply"]);
  // The worker appends verified gaps to the supplied summary before saving
  // both copies. The shorter live preview must not hide this evidence.
  assert.equal(first.output,"FIXTURE_RESULT_A\n\n材料缺口（待核验）\n- 未提供原始测量记录，误差待核验");
  assert.equal(first.responses[1].text, first.output);
  const card = page.locator('.task-card[data-task="0"]');
  if (!await card.evaluate(el => el.open)) await card.locator(":scope > summary").click();
  const output = card.locator(".task-live .live-content-body");
  await output.waitFor({state:"visible"});
  assert.match(await output.innerText(),/FIXTURE_RESULT_A[\s\S]*材料缺口（待核验）[\s\S]*未提供原始测量记录，误差待核验/);
  assert.equal((await card.innerText()).split("FIXTURE_RESULT_A").length - 1,1);
  assert.equal(await card.locator(".agent-response-history").count(),0,
    "a supplemental read is an event and the final reply belongs above");
  const logButton = card.locator(".live-foot button, .saved-task-output .task-execution-log > summary")
    .filter({hasText:"执行记录"});
  await logButton.click();
  const entries = card.locator(".task-log-events > details");
  assert.equal(await entries.count(),1);
  await entries.locator(":scope > summary").click();
  assert.match(await entries.locator(".rendered-markdown").innerText(),/chapter-4\.tex.*2100/);
  assert.ok(await card.evaluate(el => [el,el.closest(".board"),el.querySelector(".task-log-events")]
    .every(node => node.scrollWidth<=node.clientWidth+1)));
  await entries.evaluate(el => el.scrollIntoView({block:"center"}));
  await capture(page,"narrow-history");
  assert.deepEqual((await runState(page)).view.cells[0].responses,first.responses);
  console.log("PASS real WebView displays one final answer and keeps the supplemental read in the execution log");
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await cdp.detach();
  console.log("PASS terminal unlocked, collapsed summary and 9 items, Enter/Space, pointer and narrow layout");
}

async function restart(page) {
  await phase(page,"done");
  assert.equal(await page.locator('details[aria-label="已交付报告中的材料缺口"] li').count(),2);
  assert.match((await runState(page)).view.summary,/附录缺少实验条件/);
  assert.equal((await runState(page)).spec.contextTokenLimit,4500);
  assert.equal(await seat(page,"fixture-lead").inputValue(),"xhigh");
  assert.equal(await seat(page,"fixture-analyst").inputValue(),"xhigh");
  await button(page,"配置").click();
  const input = page.getByLabel("输入上下文 Token 上限");
  assert.equal(await input.inputValue(),"4500");
  await input.fill("");
  await button(page,"保存设置").click();
  const follow = page.getByLabel("继续与主控对话");
  await follow.fill("AC_OFFLINE_FIXTURE 检查无上限输入");
  await follow.press("Enter");
  await phase(page,"plan");
  await button(page,"批准并执行 3 项任务").click();
  await phase(page,"done");
  const job = await runState(page);
  assert.equal(job.spec.contextTokenLimit,undefined);
  const calls = tasksOnly().slice(6);
  assert.equal(calls.length,5);
  assert.equal(calls[0].effort,"xhigh");
  assert.ok(calls[1].length > 40000 && calls[1].complete && !calls[1].compressed);
  assert.ok(calls[2].reread && calls[2].complete && !calls[2].compressed);
  assert.ok(calls[4].complete);
  assert.equal(job.view.calls,5);
  for (const file of projectFiles) assert.equal(fs.readFileSync(file.name,"utf8"),file.body);
  console.log("PASS restart, next-round effort, clearing budget, complete nine-file payloads, no extra dispatch",
    calls.map(c => c.length));
  // Change only this fixture's archived view. Check how a legacy record with
  // an unfinished last cell and mixed prerequisites is presented on reload.
  await page.evaluate(() => {
    const key = "agentschat.rooms.2";
    const rooms = JSON.parse(localStorage.getItem(key));
    const {view} = rooms.find(item => item.job).job;
    view.status = "cancelled";
    view.cells[0].state = "busy";
    view.preconditions[0].status = "unknown";
    view.preconditions[1].status = "failed";
    view.preconditions[2].status = "candidate";
    localStorage.setItem(key,JSON.stringify(rooms));
  });
  await page.reload();
  await phase(page,"cancelled");
  await receiptNotices(page);
  const mixed = page.getByRole("button",{name:/关键前置检查/});
  assert.equal(await mixed.getAttribute("aria-expanded"),"true");
  assert.match(await mixed.innerText(),/通过 6\/9 · 待生成 1 · 未通过 1 · 未知 1/);
  await mixed.click();
  assert.equal(await mixed.getAttribute("aria-expanded"),"false");
  assert.match(await mixed.innerText(),/未通过 1 · 未知 1/);
  await change(page,"fixture-lead","none");
  assert.equal(tasksOnly().length,11);
  console.log("PASS mixed checks default open and stay legible when collapsed, cancelled history editable without sends");

  await follow.fill("AC_OFFLINE_FIXTURE 仅核对隔离计划");
  await follow.press("Enter");
  await phase(page,"plan");
  assert.equal(readRequests().at(-1).effort,"none");
  await button(page,"放弃").click();
  await button(page,"确认放弃").click();
  await phase(page,"cancelled");
  await page.locator(".seat-reasoning select:enabled").first().waitFor();
  await change(page,"fixture-lead","high");
  assert.equal(tasksOnly().length,12);
  await button(page,"配置").click();
  await input.fill("1");
  await button(page,"保存设置").click();
  await follow.fill("AC_OFFLINE_FIXTURE 单个 Token 无法放入完整指令");
  await follow.press("Enter");
  await phase(page,"failed");
  const rejected = await runState(page);
  assert.match(rejected.view.message,/自动压缩.*提高或清空/);
  assert.equal(rejected.view.calls,0);
  assert.equal(rejected.view.usage.length,1);
  assert.equal(rejected.view.usage[0].sent,false);
  assert.equal(rejected.view.usage[0].result,"rejected");
  await change(page,"fixture-lead","medium");
  assert.equal(tasksOnly().length,12);
  console.log("PASS real cancelled plan and local rejection selectable, impossible budget has zero outgoing calls");

  const solo = {id:randomUUID(), mode:"primary", lead:"primary", slots:{primary:routes[0]},
    rows:[{text:"AC_SOLO_HISTORY"}]};
  await page.evaluate(solo => {
    const key = "agentschat.rooms.2";
    localStorage.setItem(key,JSON.stringify([solo,...JSON.parse(localStorage.getItem(key))]));
    localStorage.setItem("agentschat.active-room.1",JSON.stringify(solo.id));
  },solo);
  await page.reload();
  const effort = page.getByLabel("单聊思考等级",{exact:true});
  await page.locator("aside .recheck:enabled").first().waitFor();
  await effort.selectOption("xhigh");
  assert.ok(await page.getByLabel("单聊通道",{exact:true}).isDisabled());
  const single = page.getByLabel("输入消息",{exact:true});
  await single.fill("AC_SOLO_FIXTURE");
  await single.press("Enter");
  await page.locator(".solo-reasoning select:disabled").waitFor();
  await page.getByText(/AC_SOLO_REPLY/).first().waitFor();
  await effort.selectOption("low");
  assert.equal(tasksOnly().length,13);
  assert.deepEqual(readRequests().at(-1),{
    stage:"solo",model:"gpt-synthetic",protocol:"codex-app-server",effort:"xhigh",prior:true,
  });
  await page.reload();
  await page.locator(".solo-reasoning select:enabled").waitFor();
  assert.equal(await effort.inputValue(),"low");
  assert.equal((await stored(page,"projects.1"))[0].config.members[0].reasoning,"medium");
  assert.equal((await stored(page,"rooms.2")).find(t => t.id === solo.id).slots.primary.id,routes[0].id);
  console.log("PASS solo history, idle effort switch, locked channel, busy guard and project isolation");
  await partialWrite(page);
  await guardScenarios(page);
}

async function receiptNotices(page) {
  const initial = readRequests().length;
  const job = await runState(page);
  const key = "pending-project-messages." + room.id;
  const entry = {id:randomUUID(),time:Date.now(),text:"合成待核消息",status:"unknown",
    target:{projectId:project.id,roomId:room.id,runId:job.view.id,nextPlan:true}};
  await page.evaluate(({key,entry}) => localStorage.setItem("agentschat."+key,JSON.stringify([entry])),{key,entry});
  await page.reload();
  await phase(page,"cancelled");
  const toggle = page.locator(".queue-disclosure");
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"),"true");
  await toggle.focus();
  await toggle.press("Space");
  assert.equal(await page.locator(".conversation-queue-item:visible").count(),0);
  assert.equal((await stored(page,key))[0].id,entry.id);
  await page.reload();
  await phase(page,"cancelled");
  assert.equal(await toggle.getAttribute("aria-expanded"),"false");
  await toggle.press("Enter");
  assert.equal(await button(page,"核对状态").count(),0);
  await page.waitForFunction(key => !!JSON.parse(localStorage.getItem("agentschat."+key))[0].error,key);
  assert.equal((await stored(page,key))[0].status,"unknown");
  await capture(page,"queue-unknown");
  // An unresolved old round remains inspectable, but begins folded as
  // soon as the active restored plan has a different run ID.
  const old = {...entry,target:{...entry.target,runId:randomUUID()}};
  await page.evaluate(({key,old}) => localStorage.setItem("agentschat."+key,JSON.stringify([old])),{key,old});
  await page.reload();
  await phase(page,"cancelled");
  assert.equal(await toggle.getAttribute("aria-expanded"),"false");
  await toggle.click();
  assert.match(await page.locator(".conversation-queue-item").innerText(),/原轮.*合成待核消息/);
  await toggle.click();
  await capture(page,"queue-folded");
  assert.equal(readRequests().length,initial);
  assert.equal((await stored(page,key))[0].text,entry.text);
  console.log("PASS fold, reopen, interrupted/old receipts, keyboard, restart, no replay");
}

async function guardScenarios(page) {
  const file="new-context.txt";
  const content=Array.from({length:9000},(_,i) => {
    const row = Array.from({length:6},(_,k) => 100000 + i*7+k).join("|");
    return [0,4500,8999].includes(i) ? "<<<fresh="+(i+1)+">>>\n"+row : row;
  }).join("\n");
  fs.writeFileSync(local("project/"+file),content);
  for (const [index,cap] of [[0,undefined],[2,undefined],[0,42000]]) {
    const spec = {
      projectId:project.id, roomId:randomUUID(),root:project.path,goal:"AC_CODEX_WIRE",
      title:"Codex 传输边界",main:1,parallel:1,accountLimit:1,permission:"read",
      repair:false,rules:[],test:"static",contextTokenLimit:cap,
      stages:[{title:"只读核对",kind:"analysis",access:"read",parallel:false}],
      members:[{label:"合成资料员",skill:"核对",access:"read",route:routes[index],reasoning:"high"}],
    };
    const task = {title:"核对测试代号",stage:1,model:1,goal:spec.goal,accept:"确认全部三处",why:"隔离",
      reads:[file],writes:[],after:[],access:"read"};
    const start=readRequests().length;
    const {id,version}=await call(page,"flow_restore_plan",{spec,tasks:[task]});
    let v=await call(page,"flow_action",{id,version,action:"approve"});
    for (let i=0; i<360 && v.status==="working";i++) {
      await delay(125);
      v=await call(page,"flow_status",{id});
    }
    const sent=readRequests().slice(start);
    assert.equal(v.status,"done",v.message);
    assert.equal(v.calls,sent.length);
    assert.equal(v.summary,"1/4501/9000");
    assert.ok(sent.every(row=>row.protocol===(index===0?"codex-app-server":"codex-exec")));
    if (!cap) {
      assert.equal(sent.length,1);
      assert.equal(sent[0].stage,"full");
      assert.ok(sent[0].bytes>=Buffer.byteLength(content) && sent[0].bytes>144*1024);
      assert.deepEqual(sent[0].marks,["1","4501","9000"]);
    } else {
      assert.ok(sent.filter(row=>row.stage==="segment").length>1);
      assert.equal(sent.at(-1).stage,"merge");
      assert.ok(v.usage.every(row=>row.estimatedInputTokens>0 && row.estimatedInputTokens<=cap));
    }
    assert.equal(fs.readFileSync(local("project/"+file),"utf8"),content);
    console.log("PASS Codex wire",sent[0].protocol,cap||"no cap",sent.length,sent[0].bytes,v.summary);
  }
  for (const scenario of ["BAD","CLIENT","TAIL","CANCEL","OK","BAD_AUTO","CLIENT_AUTO","TAIL_AUTO"]) {
    const automatic = scenario.endsWith("_AUTO");
    const spec = {
      projectId:project.id,roomId:randomUUID(),root:project.path,goal:"AC_GUARD_"+scenario,
      title:"分段完整性",main:1,parallel:1,accountLimit:1,permission:"read",
      repair:automatic || ["CANCEL","OK"].includes(scenario),maxRollback:2,
      rules:[],test:"static",stages:[{title:"只读核对",kind:"analysis",access:"read",parallel:false}],
      members:[{label:"资料员",skill:"核对",access:"read",route:routes[1],reasoning:"high",responseLimit:5000}],
    };
    const task={title:"只读提取",stage:1,model:1,goal:spec.goal,accept:"完整",why:"隔离",
      reads:[file],writes:[],after:[],access:"read"};
    const before=readRequests().length;
    const {id,version}=await call(page,"flow_restore_plan",{spec,tasks:[task]});
    let view=await call(page,"flow_action",{id,version,action:"approve"});
    let cancelled=false;
    for(let i=0; i<(automatic ? 720 : 240) && ["working","stopping"].includes(view.status); i++) {
      if(scenario==="CANCEL" && !cancelled && readRequests().length>before) {
        await call(page,"flow_action",{id,version:view.version,action:"cancel"});
        cancelled=true;
      }
      await delay(125);
      view=await call(page,"flow_status",{id});
    }
    const requests=readRequests().slice(before);
    assert.ok(requests.length>0 && requests.filter(x=>x.stage==="segment").every(x=>x.bytes<=144*1024));
    assert.equal(view.changes.length,0);
    if(scenario==="CANCEL"){
      assert.equal(view.status,"cancelled");
      assert.equal(requests.length,1);
    } else if(scenario==="OK") {
      assert.equal(view.status,"done",view.message);
      assert.deepEqual(requests.at(-1).marks,["1","4501","9000"]);
      assert.equal(requests.at(-1).advice,true);
      assert.equal(view.summary,"首"+"超".repeat(6305)+"尾");
      assert.equal(view.cells[0].output,view.summary);
      assert.equal(view.calls,requests.length);
      assert.ok(view.usage.every(x=>x.sent && x.result==="ok"));
      assert.ok(view.events.some(x=>x.text.includes("汇总标记均已核对")));
      assert.ok(!JSON.stringify(view.agentContext).includes("已校对资料"));
    } else {
      assert.equal(view.status,"needsAction",view.message);
      assert.notEqual(view.cells[0].state,"done");
      assert.equal(view.usage.at(-1).result,"failed");
      assert.match(view.failures[0].detail,/分段完整性核对失败|报告输入或回复被截断/);
      assert.ok(view.summary.includes("阶段交付报告") && !view.summary.includes("超".repeat(10)));
      assert.equal(view.activeSince,0);
      assert.ok(view.resolutionActions.includes("continue"));
      assert.equal(view.rollbackCount,automatic ? 2 : 0);
      assert.equal(view.mainTakeover,automatic);
      assert.equal(view.cells[0].attempt,automatic ? 4 : 1);
      assert.equal(view.calls,requests.length);
      if (automatic) {
        assert.equal(view.resolved.length,3);
        assert.equal(requests.filter(x=>x.stage==="merge").length,scenario==="TAIL_AUTO" ? 4 : 0);
        if(scenario==="TAIL_AUTO") {
          assert.equal(requests.length,7,"same model should only repeat the failed final merge");
          assert.equal(view.events.filter(e=>e.text.includes("复用已核对的分段记录")).length,3);
        } else assert.equal(requests.length,4);
      } else {
        assert.equal(requests.filter(x=>x.stage==="merge").length,scenario==="TAIL" ? 1 : 0);
        if (scenario!=="TAIL") assert.equal(requests.length,1);
      }
      await call(page,"flow_action",{id,version:view.version,action:"cancel"});
    }
    assert.equal(fs.readFileSync(local("project/"+file),"utf8"),content);
    console.log("PASS guard",scenario,view.status,requests.length);
  }
}

async function partialWrite(page) {
  const file = "write-sample.txt";
  const sample = local("project/" + file);
  const segment = "章节🧩\n".repeat(420);
  const original = "ALPHA_VISIBLE\n" + segment + "MIDDLE_RETAIN\n" + segment;
  fs.writeFileSync(sample,original);
  const spec = {
    projectId:project.id,roomId:randomUUID(),root:project.path,goal:"AC_PARTIAL_WRITE",title:"隔离的局部替换",
    main:1,parallel:1,accountLimit:1,permission:"write",repair:false,rules:[],test:"static",
    contextTokenLimit:1800,stages:[
      {title:"合成修改",kind:"build",access:"write",parallel:false},
      {title:"审查",kind:"review",access:"read",parallel:false},
    ],
    members:routes.slice(0,2).map((route,i) => ({
      label:"成员" + i,skill:"核对",access:i ? "read" : "write",route,reasoning:"low",
    })),
  };
  const tasks = spec.stages.map(({title},i) => ({
    title, stage:i+1, model:i+1, goal:title, accept:"保留未展示的正文",why:"隔离",
    reads:[],writes:i ? [] : [file],after:i ? [1] : [],
  }));
  const plan = await call(page,"flow_restore_plan",{spec,tasks});
  assert.equal(plan.status,"plan");
  const id = plan.id;
  const start = readRequests().length;
  let view = await call(page,"flow_action",{id,version:plan.version,action:"approve"});
  for (let i=0;i<120 && view.status === "working";i++) {
    await delay(150);
    view = await call(page,"flow_status",{id});
  }
  assert.equal(view.status,"needsAction",view.message);
  assert.equal(view.cells[0].corrections,1);
  const all = readRequests().slice(start);
  const attempts = all.filter(row => row.stage !== "segment");
  assert.deepEqual(attempts.map(item => item.correction),[false,true]);
  assert.ok(attempts.every(item => item.stage === "partial-write" && item.visible && item.hidden && item.compressed));
  const diff = await call(page,"flow_diff",{id,path:file});
  assert.equal(diff.before,original);
  assert.equal(diff.after,original.replace("ALPHA_VISIBLE","BETA_UPDATED"));
  assert.ok(all.some(row => row.candidate));
  assert.match(view.failures[0].detail,/分段完整性核对失败/);
  assert.equal(view.usage.at(-1).purpose,"segment");
  assert.equal(view.usage.at(-1).sent,true);
  assert.equal(view.usage.at(-1).result,"failed");
  const change = await call(page,"flow_reasoning",{id,version:view.version,member:1,routeId:routes[0].id,reasoning:"medium"});
  assert.equal(change.reasoningOverrides[routes[0].id],"medium");
  assert.equal(change.snapshotId,view.snapshotId);
  assert.deepEqual(change.cells,view.cells);
  const cancelled = await call(page,"flow_action",{id,version:change.version,action:"cancel"});
  assert.equal(cancelled.status,"cancelled");
  assert.equal(fs.readFileSync(sample,"utf8"),original);
  console.log("PASS partial overwrite refused, precise edit preserves hidden text, full review evidence protected, no disk write");
}

try {
  if (process.argv.includes("--delivery")) {
    const { verifyDelivery } = await import("./project-delivery-desktop.mjs");
    await verifyDelivery({launch,project,routes,room,local,stored,phase,capture,readRequests,button,runState});
  } else if (process.argv.includes("--external")) {
    const { verifyExternal } = await import("./project-external-desktop.mjs");
    await verifyExternal({launch,call,project,routes,room,local,stored,phase,capture,readRequests,button,runState});
  } else if (pictures) {
    const { verifyDesktopPictures } = await import("./project-pictures-desktop.mjs");
    await verifyDesktopPictures({launch,call,project,routes,room,local,stored,phase,capture,readRequests});
  } else {
    await launch(exercise);
    await launch(restart);
  }
} finally {
  if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith("agentschat-effort-"))
    await fs.promises.rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:500});
}
