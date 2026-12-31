// Two WebView2 processes never share a live profile. This test launches
// the previous application first when AGENTSCHAT_LEGACY_EXE is set.
import { checkBreaks } from "./composer-keys.mjs";
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile, mkdtemp, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fromMagpie } from "../src/agents/engines.ts";
import { agentContextKey, getSpec, initialConfig, presets } from "../src/agents/projects/schema.ts";
import { models } from "../src/agents/workbuddy.ts";
import { projectHost } from "./project-host.mjs";
import { taskOnly } from "../src/agents/projects/recovery.ts";

const exe = path.resolve(
  process.env.AGENTSCHAT_TEST_EXE || "release/AgentsChat.exe",
);
const legacy = path.resolve(process.env.AGENTSCHAT_LEGACY_EXE || exe);
const basePort = Number(process.env.AGENTSCHAT_TEST_PORT ?? 19742);
const scratch = path.resolve(process.env.AGENTSCHAT_TEST_SHOTS || ".dev/agent-lab/recovery-desktop");
await mkdir(scratch, { recursive: true });
const profile = await mkdtemp(path.join(scratch, "profile-"));
const root = await mkdtemp(path.join(scratch, "project-"));
const example = "mode: demo\napi_key: NEVER_SHARE_THIS_VALUE\n";
await writeFile(path.join(root, "config.yaml"), example);
await writeFile(path.join(root, "brief.txt"), "网页上应有一个标题。");
const workflow = presets.find((f) => f.id === "html-page");
const service = await projectHost();
service.state.mode = "recovery";
const routes = models.map((model, i) =>
  fromMagpie("direct", model, "saved-" + i, service.url + "/v1"),
);
const config = {
  ...initialConfig(routes, workflow.id),
  permission: "full",
  accountLimit: 2,
};
config.members.forEach((m) => (m.access = "full"));
const project = { id: "local", name: "网站项目", path: root, config };
const room = {
  id: "original-room",
  mode: "team",
  lead: "primary",
  slots: {},
  rows: [],
  projectId: project.id,
  workflow,
};
const goal = "根据现有项目完成网页、交互脚本及检查。";
let app,
  browser,
  p,
  port = basePort;
const errors = [];
const click = (name) => p.getByRole("button", { name, exact: true }).click();
const state = (phase) =>
  p.locator('.board[data-phase="' + phase + '"]').waitFor({ timeout: 22000 });
const ipc = (name, data = {}) =>
  p.evaluate(
    ([name, data]) => window.__TAURI_INTERNALS__.invoke(name, data),
    [name, data],
  );
const rooms = () =>
  p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.rooms.2")));
const job = async () => (await rooms()).find((t) => t.id === room.id).job;

function assertRestoredPlan(cells, original) {
  assert.equal(cells.length, original.length);
  assert.equal(new Set(cells.map(c => c.taskId)).size, original.length);
  for (const [i, saved] of original.entries()) {
    const cell = cells[i];
    assert.match(cell.taskId, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
    // Keep every original field, including a task ID if it already existed.
    // Missing fields in a pre-upgrade save may only acquire these defaults.
    assert.deepEqual(cell, {
      taskId: cell.taskId, highRisk:false, independentRequired:false, criteria:[],
      checkpoints:0, corrections:0, repairs:0, evidence:null, review:null,
      ...saved,
    });
  }
}
const capture = (name) =>
  p.screenshot({
    path: path.join(scratch, name + ".png"),
    animations: "disabled",
  });
const seed = async (list, pr = project) => {
  // The IPC bridge can be ready before React commits the initial empty
  // session. A late first save must not overwrite the synthetic fixture.
  await p.waitForFunction(() => document.querySelector(".shell") &&
    localStorage.getItem("agentschat.rooms.2") !== null &&
    localStorage.getItem("agentschat.active-room.1") !== null, undefined, { polling: 100 });
  await p.evaluate(
    ({ pr, list, routes }) => {
      for (const [key, value] of Object.entries({
        "agentschat.projects.1": [pr],
        "agentschat.routes": routes,
        "agentschat.rooms.2": list,
        "agentschat.active-room.1": list[0].id,
      }))
        localStorage.setItem(key, JSON.stringify(value));
    },
    { pr, list, routes: pr.config.members.map(m => m.route) },
  );
  await p.reload();
};
async function open(binary) {
  const debug = ++port;
  app = spawn(binary, [], {
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...process.env,
      MAGPIE_ADDR: service.url,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --remote-debugging-port=" +
        debug,
    },
  });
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
  for (let i = 0; i < 80 && !browser; i++) {
    await pause(200);
    if (app.exitCode !== null)
      throw Error("test process exited " + app.exitCode);
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:" + debug, {
        timeout: 800,
      });
    } catch {}
  }
  assert(browser);
  // When reconnecting a restarted WebView, its provisional blank page
  // can be replaced before the application receives the Tauri bridge.
  for (let i = 0; i < 180 && !p; i++) {
    p = browser.contexts()[0].pages().find(page => /^https?:\/\/tauri\.localhost\//.test(page.url()));
    if (!p) await pause(100);
  }
  assert(p, "missing Tauri application page in the isolated profile");
  p.setDefaultTimeout(18000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.waitForFunction(() => !!window.__TAURI_INTERNALS__?.invoke, undefined, { polling: 100 });
  assert.equal((await ipc("inspect_magpie")).base, service.url + "/v1");
}
async function close() {
  if (!app) return;
  if (browser) {
    await browser.close();
    browser = undefined;
  }
  if (app.exitCode === null) {
    const ended = once(app, "exit");
    app.kill();
    await ended;
  }
  // A child WebView2 can outlive its host. Opening the same temporary
  // profile too early reuses the old browser (and its previous CDP port).
  // Wait for this test's profile only and never stop a browser process.
  if (process.platform === "win32") {
    execFileSync("pwsh.exe",["-NoProfile","-NonInteractive","-Command",`
      $ErrorActionPreference = 'Stop'
      $limit = [DateTime]::UtcNow.AddSeconds(12)
      while (Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:TEST_WEBVIEW_PROFILE,[StringComparison]::OrdinalIgnoreCase) }) {
        if ([DateTime]::UtcNow -ge $limit) { throw 'The isolated WebView2 profile is still busy' }
        Start-Sleep -Milliseconds 120
      }
    `],{windowsHide:true,env:{...process.env,TEST_WEBVIEW_PROFILE:profile},timeout:20000});
  }
  app = undefined;
  p = undefined;
}

// Exercise two real new app processes with no in-memory run or workspace in
// common. The old user confirmation must not authorize a same-length replacement.
async function restartEvidence() {
  const dir = await mkdtemp(path.join(scratch, "evidence-"));
  const target = path.join(dir, "version.txt");
  await writeFile(target, "BASE");
  const spec = {
    projectId: "version-project", roomId: "version-room", root:dir,
    goal:"生成四个字符并重新核对", title:"候选重验", main:1,
    parallel:2,accountLimit:1,permission:"full",rules:[],test:"static",repair:true,maxRollback:1,
    stages:[
      {kind:"build",title:"写入候选",access:"write"},
      {kind:"test",title:"测试候选",access:"read"},
      {kind:"review",title:"独立复核",access:"read"},
      {kind:"summary",title:"验收小结",access:"read"},
    ],members:config.members,
  };
  async function until(run, wanted) {
    for (let i=0; i<200; i++) {
      const v=await ipc("flow_status",{id:run.id});
      if (v.status===wanted) return v;
      if (["needsAction","failed","done","cancelled"].includes(v.status))
        throw Error(v.status+" "+v.message+" "+JSON.stringify(v.failures));
      await pause(100);
    }
    throw Error("missing phase "+wanted);
  }
  const action=(v,action,snapshotId=v.snapshotId)=>ipc("flow_action",{id:v.id,version:v.version,snapshotId,action});
  const after=v=>ipc("flow_diff",{id:v.id,path:"version.txt"}).then(d=>d.after);
  service.state.mode="snapshot";
  service.state.version="AAAA";
  const plan=await until(await ipc("flow_plan",{spec}),"plan");
  const a=await until(await action(plan,"approve"),"preview");
  // A separate project exercises a masked writer and an actual process
  // boundary without changing the evidence or request counts for version.txt.
  const folder = await mkdtemp(path.join(scratch, "protected-"));
  const guarded = path.join(folder,"example.mjs");
  const source = 'const example = "mode: demo\\napi_key: NEVER_SHARE_THIS_VALUE\\n";\r\nconst n = 1;\r\n';
  await writeFile(guarded,source);
  const local = {...spec,projectId:"protected-project",roomId:"protected-room",root:folder,
    goal:"修改示例中的常量",stages:spec.stages.map((s,i)=>i ? {...s,access:"full"} : s)};
  const tasks = a.cells.map(taskOnly);
  tasks[0] = {...tasks[0],reads:["example.mjs"],writes:["example.mjs"]};
  const restore = () => ipc("flow_restore_plan",{spec:local,tasks});
  const readAction = (v, id) => ({id:v.id,version:v.version,action:"approve",readGrants:id?[id]:[]});
  const ask = async (v, oldId) => {
    const response = await p.evaluate(args => window.__TAURI_INTERNALS__.invoke("flow_action",args)
      .then(() => null, error => error), readAction(v,oldId));
    assert(response?.fileAccess, "missing read challenge");
    assert(!JSON.stringify(response).includes("NEVER_SHARE_THIS"));
    assert.equal(response.fileAccess[0].items.length, 1);
    return response.fileAccess[0].items[0].grant;
  };
  const protectedPlan = await restore();
  const oldId = await ask(protectedPlan);
  const runMasked = (plan, id) => ipc("flow_action",readAction(plan,id)).then(v=>until(v,"preview"));
  const originalRun = await runMasked(protectedPlan,oldId);
  const maskedDiff = await ipc("flow_diff",{id:originalRun.id,path:"example.mjs"});
  assert.match(maskedDiff.before,/api_key: AC_MASK@/);
  assert.equal(maskedDiff.after,maskedDiff.before.replace("n = 1","n = 2"));
  assert(!JSON.stringify([maskedDiff,originalRun]).includes("NEVER_SHARE_THIS"));
  assert.equal(await readFile(guarded,"utf8"),source);
  assert.equal(await after(a),"AAAA");
  assert(a.tests[0].current && a.tests[0].ok && a.cells[2].review.independent);
  assert.equal(await readFile(target,"utf8"),"BASE");
  await close();
  await open(exe);
  const before=service.state.requests.length;
  service.state.version="BBBB";
  const restarted=await ipc("flow_resume",{spec,tasks:a.cells.map(taskOnly),previous:a});
  // This path goes directly into execution. An unrelated pending message
  // on the new run must stay actionable even as the old one disappears.
  const record=(run,text)=>({
    id:"local-"+run.id,time:Date.now(),text,status:"unknown",
    target:{projectId:spec.projectId,roomId:spec.roomId,runId:run.id,nextPlan:false},
  });
  const noticeKey="agentschat.pending-project-messages."+spec.roomId;
  const notices=[record(a,"历史本地留言"),record(restarted,"本轮本地留言")];
  await p.evaluate(([k,v])=>localStorage.setItem(k,JSON.stringify(v)),[noticeKey,notices]);
  await seed([{
    ...room,id:spec.roomId,projectId:spec.projectId,jobHistory:[{spec,view:a}],
    job:{spec,view:restarted,restoredFrom:a.id},
  }],{...project,id:spec.projectId,path:dir});
  const currentNotice=p.locator(".conversation-queue-item");
  await currentNotice.filter({hasText:"本轮本地留言"}).waitFor();
  assert.equal(await currentNotice.count(),1);
  assert.doesNotMatch(await p.locator(".conversation-queue").innerText(),/历史本地留言|原轮追加/);
  assert.equal(await p.locator(".historical-round-body").count(), 0);
  await p.locator(".historical-round > summary").first().click();
  await p.locator(".historical-round .user-message").filter({hasText:"历史本地留言"}).waitFor();
  assert.equal(await p.locator(".historical-round .user-message").filter({hasText:"历史本地留言"}).count(),1);
  await capture("pending-current-only");
  console.log("PASS direct resume keeps only the current notice and moves the old message to history");
  const b=await until(restarted,"preview");
  assert.equal(b.sourceRunId,a.id);
  assert.deepEqual(a.cells.map(c=>c.taskId),b.cells.map(c=>c.taskId));
  assert.equal(await after(b),"BBBB");
  assert.notEqual(b.snapshotId,a.snapshotId);
  assert.equal(b.tests.length,2);
  assert(!b.tests[0].current && b.tests[1].current && b.tests[1].ok);
  assert.equal(b.tests[0].evidence.evidenceId,a.tests[0].evidence.evidenceId);
  assert.equal(b.tests[1].evidence.snapshotId,b.snapshotId);
  assert.equal(service.state.requests.length,before+4);
  for (const [i,cell] of b.cells.entries()) {
    assert.notEqual(cell.evidence.evidenceId,a.cells[i].evidence.evidenceId);
    assert.equal(cell.evidence.runId,b.id);
    assert.equal(cell.responses[0].accepted,false);
  }
  await assert.rejects(action(a,"apply"),/离线/);
  for (const op of ["preview_write","apply"]) await assert.rejects(action(b,op,a.snapshotId),/候选版本已变化/);
  assert.equal(await readFile(target,"utf8"),"BASE");
  const done=await until(await action(b,"apply"),"done");
  assert.equal(done.acceptedSnapshot,b.snapshotId);
  assert.equal(await readFile(target,"utf8"),"BBBB");
  console.log("PASS restart A to B, complete re-review and re-test, prior preview/write rejected, only B applied");

  const count = service.state.requests.length;
  const resumed = await ipc("flow_resume",{spec:local,tasks:originalRun.cells.map(taskOnly),previous:originalRun});
  assert.equal(resumed.status,"plan");
  assert.equal(resumed.calls,0);
  assert.equal(resumed.sourceRunId,originalRun.id);
  const freshId = await ask(resumed, oldId);
  assert.notEqual(freshId,oldId);
  assert.equal(service.state.requests.length,count);
  const candidate = await runMasked(resumed,freshId);
  assert.deepEqual(service.state.protectedEdits,[true,true]);
  assert(!service.state.leaked);
  const external = source.replace("NEVER_SHARE_THIS_VALUE","NEVER_SHARE_THIS_OTHER");
  await writeFile(guarded,external);
  await assert.rejects(action(candidate,"apply"),/前置检查|外部改动/);
  assert.equal(await readFile(guarded,"utf8"),external);
  await writeFile(guarded,source);
  const checked = await ipc("flow_status",{id:candidate.id});
  const written = await until(await action(checked,"apply"),"done");
  assert.equal(await readFile(guarded,"utf8"),source.replace("n = 1","n = 2"));
  assert(!JSON.stringify(await ipc("flow_diff",{id:written.id,path:"example.mjs"})).includes("NEVER_SHARE_THIS"));
  console.log("PASS protected writer, fresh receipt after process restart, no automatic request, hidden-field conflict and byte-exact commit");

  // A lost reply to a follow-up must never create a second successor, even
  // when the process holding the first successor has gone away.
  const origin={runId:b.id,messageId:"successor-message",sentAt:1700000000040,message:"再次核对"};
  const next={origin,spec:{...spec,goal:"用户追加要求：\n"+origin.message}};
  const successor=await until(await ipc("flow_plan",next),"plan");
  const revise={id:successor.id,projectId:spec.projectId,roomId:spec.roomId,
    messageId:"revision-message",sentAt:origin.sentAt+10,message:"不要更改文件范围"};
  await ipc("flow_message",revise);
  const sent=service.state.requests.length;
  await close();
  await open(exe);
  const saved=await ipc("flow_receipt",revise);
  assert.equal(saved.runId,successor.id);
  assert.equal(saved.sentAt,revise.sentAt);
  assert.equal(saved.status,"applied");
  const linked=await ipc("flow_receipt",{...revise,id:b.id,messageId:origin.messageId});
  assert.equal(linked.successor,successor.id);
  await assert.rejects(ipc("flow_plan",next),/离线/);
  await assert.rejects(ipc("flow_message",revise),/离线/);
  assert.equal(service.state.requests.length,sent);
  assert.equal(await readFile(target,"utf8"),"BBBB");
  console.log("PASS durable original-plan and successor receipts after exit, no extra calls or writes");
}

// Eight read-only steps. Corrupt only the final seal of step 3. The first
// two results must survive all attempts, even when the lead cannot fix it.
async function verifyPaperRecovery() {
  const flow=presets.find(f=>f.id==="paper");
  const pr={...project,config:initialConfig(routes,flow.id)};
  const spec=getSpec(pr,flow,"核对隔离样本中的三处代号",{},room.id);
  const pad="The amber glass has eight sides and the bay has seven shells.\n".repeat(1400);
  const material="LANTERN_938\n"+pad+"MINT_472\n"+pad+"SAIL_615\n";
  await writeFile(path.join(root,"material.txt"),material);
  const titles=["列清单","拟定规则","长文核对","检查说明","整理结果","列出风险","独立复核","最终汇总"];
  const tasks=titles.map((title,i)=>({
    title,stage:[1,2,2,3,4,4,5,6][i],model:i===7?1:2,reads:i===2?["material.txt"]:[],
    writes:[],after:i?[i]:[],goal:"分析合成材料",accept:"附上依据",why:"只读",enabled:true,access:"read",
  }));
  service.state.mode="paper-repair";
  for (const rejectLead of [false,true]) {
    service.state.rejectLead=rejectLead;
    const offset=service.state.requests.length;
    const view=await ipc("flow_restore_plan",{spec,tasks});
    await seed([{...room,workflow:flow,job:{spec,view}}],pr);
    await state("plan");
    await p.getByRole("button",{name:/批准并执行 8 项任务/}).click();
    await state(rejectLead?"partial":"done");
    const run=(await job()).view;
    const calls=service.state.requests.slice(offset);
    assert.equal(run.calls,calls.length);
    assert.equal(run.rollbackCount,2);
    assert(run.mainTakeover);
    assert.deepEqual(run.cells.map(t=>t.attempt),[1,1,rejectLead ? 5 : 4,1,1,1,1,1]);
    assert.deepEqual(run.cells.map(t=>t.model),[2,2,1,1,1,1,1,1]);
    const merges=calls.filter(c=>c.title==="merge");
    assert.deepEqual(merges.map(c=>c.model),[models[1],models[1],models[1],models[0],...(rejectLead ? [models[0]] : [])]);
    for (const c of merges) assert.deepEqual(c.found,["LANTERN_938","MINT_472","SAIL_615"]);
    assert.deepEqual(calls.filter(c=>c.title!=="part"&&c.title!=="merge").map(c=>c.title),
      titles.filter((_,i)=>i!==2));
    assert(calls.slice(calls.indexOf(merges[2])+1).every(c=>c.model===models[0]));
    assert(!run.summary.includes("DISCARDED_MERGE")&&!service.state.leaked);
    assert(!run.filesApplied);
    assert.equal(await readFile(path.join(root,"material.txt"),"utf8"),material);
    assert.match(run.summary,/最终汇总的合成结果/);
    if (rejectLead) {
      assert.equal(run.cells[2].state,"failed");
      assert.match(run.summary,/列清单的合成结果/);
      assert.match(run.summary,/未完成与待核验/);
      await p.getByRole("region",{name:"阶段交付报告",exact:true}).waitFor();
      await p.getByRole("button",{name:"继续执行",exact:true}).waitFor();
      await p.getByRole("button",{name:"重新开始",exact:true}).waitFor();
      const time=p.locator("[data-elapsed-ms]");
      const stopped=await time.getAttribute("data-elapsed-ms");
      await pause(1300);
      assert.equal(await time.getAttribute("data-elapsed-ms"),stopped);
      await capture("paper-partial");
      // Restore only the verified prefix. Unverified downstream answers
      // must be recomputed and may be reassigned by the user.
      const before=service.state.requests.length;
      service.state.rejectLead=false;
      await click("继续执行");
      assert(await p.getByLabel("恢复任务模型 2",{exact:true}).isDisabled());
      await p.getByLabel("恢复任务模型 5",{exact:true}).selectOption("2");
      await click("载入计划");
      await state("plan");
      assert.equal(service.state.requests.length,before);
      await click("批准并执行 6 项任务");
      await state("done");
      const renewed=(await job()).view;
      assert.equal(renewed.rollbackCount,2);
      assert.equal(renewed.sourceRunId,view.id);
      assert.equal(renewed.cells[2].output,"LANTERN_938 MINT_472 SAIL_615");
      assert(renewed.cells.every(c=>c.state==="done"));
      const follow=service.state.requests.slice(before);
      assert(!follow.some(c=>titles.slice(0,2).includes(c.title)));
      assert.deepEqual(follow.filter(c=>c.title===titles[4]).map(c=>c.model),[models[1]]);
      assert(!service.state.leaked);
      console.log("PASS partial to verified completion, six fresh tasks, explicit reassignment");
    } else {
      assert.equal(run.cells[2].output,"LANTERN_938 MINT_472 SAIL_615");
      assert(run.cells.every(c=>c.state==="done"));
    }
    console.log("PASS 8-step paper, 2 repairs and lead dispatch, intact inputs,",run.status,calls.length);
  }
}

// A stored terminal job has no live transport after a restart. Exercise that
// path on a separate, synthetic copy without replaying any model operation.
async function verifySavedReplies() {
  const before=service.state.requests.length;
  const saved=(await rooms()).find(r=>r.id===room.id);
  const view=saved.job.view;
  assert.equal(view.status,"done");
  view.id=crypto.randomUUID();
  const cell=view.cells[2];
  const end=cell.ended;
  const latest="第三次完整结论\n\n"+Array.from({length:34},(_,i)=>(i+1)+". 复核隔离记录").join("\n")+"\n\n完整结论末尾";
  const make=(kind,attempt,text)=>({kind,attempt,time:end-3+attempt,model:"历史样本",text,accepted:false});
  const replies=[
    make("history",1,"首轮材料核对记录"),
    make("reply",2,"第二次核对结果\n\n**保留的旧细节**"),
    make("runtime",2,"模型通道曾暂停"),
    {...make("reply",3,latest),evidence:cell.evidence,accepted:true},
  ];
  Object.assign(cell,{attempt:3,output:latest,responses:replies});
  await seed([saved],{...project,config:initialConfig(routes,saved.workflow.id)});
  await state("done");
  await p.setViewportSize({width:820,height:620});
  const card=p.locator('.task-card[data-task="2"]');
  const past=card.locator(".agent-response-history");
  const entries=past.locator(":scope > details");
  const open=async()=>{
    await p.locator(".run-tabs button").first().click();
    if (!await card.evaluate(el=>el.open)) await card.locator(":scope > summary").click();
    const out=card.locator(".saved-task-output .live-content-body");
    await out.waitFor();
    assert.match(await out.innerText(),/第三次完整结论[\s\S]*完整结论末尾/);
    assert.ok(await out.evaluate(el=>el.scrollHeight>el.clientHeight));
    assert.equal((await card.innerText()).split("第三次完整结论").length-1,1);
    assert.equal(await entries.count(),2);
    assert.match(await entries.first().innerText(),/第二次核对结果/);
    assert.doesNotMatch(await past.textContent(),/第三次完整结论|模型通道曾暂停/);
  };
  await open();
  await entries.first().locator("summary").press("Enter");
  assert.equal(await entries.first().locator(".rendered-markdown strong").innerText(),"保留的旧细节");
  await entries.last().locator("summary").click();
  assert.equal(await entries.last().locator(".rendered-markdown").innerText(),"首轮材料核对记录");
  await past.evaluate(el=>el.scrollIntoView({block:"center"}));
  assert.ok(await past.evaluate(el=>[el,el.closest(".board")].every(n=>n.scrollWidth<=n.clientWidth+1)));
  await capture("only-past-replies");
  await card.locator(".task-execution-log > summary").click();
  assert.match(await card.locator(".task-log-events").innerText(),/模型通道曾暂停/);
  await p.reload();
  await state("done");
  await open();
  assert.deepEqual((await job()).view.cells[2].responses,replies);
  assert.equal(service.state.requests.length,before);
  console.log("PASS WebView2 latest-only output, two expandable past replies and a separate execution event across reload");
}

async function verifyContinuity() {
  service.state.mode="continuity";
  const flow=presets.find(f=>f.id==="general");
  const pr={...project,config:initialConfig(routes,flow.id)};
  const context=Object.fromEntries(pr.config.members.slice(0,2).map((m,i)=>[
    agentContextKey(m),[{time:100+i,role:"assistant",agent:m.label,model:m.route.model,
      text:i?"MEMORY_B_ONLY":"MEMORY_A_ONLY"}],
  ]));
  const spec=getSpec(pr,flow,"隔离的资料汇总",context,room.id);
  const tasks=["已核对项","资料整理","复审","定稿"].map((title,i)=>({
    title,stage:[1,1,2,3][i],model:[1,2,2,1][i],reads:[],writes:[],after:i?[i]:[],
    goal:"只读合成样本",accept:"给出结果",why:"已选模型",enabled:true,access:"read",
  }));
  const waitForApproval=async()=>p.getByRole("button",{name:/批准并执行/}).click();
  const current=async()=> (await rooms())[0].job;
  const elapsed=async()=>Number(await p.locator("[data-elapsed-ms]").getAttribute("data-elapsed-ms"));
  for(const mode of ["switch","restart","offline","stale","refresh","intact"]) {
    const changed = mode==="stale" || mode==="refresh";
    const allowRefresh = mode==="refresh" || mode==="intact";
    const before=service.state.requests.length;
    if(changed || allowRefresh) {
      await writeFile(path.join(root,"continue-guard.txt"), "BEFORE");
      tasks[0].reads=["continue-guard.txt","brief.txt"];
    }
    service.state.outages=mode==="switch"?2:1;
    const view=await ipc("flow_restore_plan",{spec,tasks});
    await seed([{...room,workflow:flow,job:{spec,view}}],pr);
    await state("plan");
    await waitForApproval();
    await state("needsAction");
    const timer=await elapsed();
    assert(timer>0);
    await pause(1650);
    assert.equal(await elapsed(),timer);
    assert.equal(service.state.requests.length,before+2);
    const report=p.getByRole("region",{name:"阶段交付报告",exact:true});
    assert.match(await report.innerText(),/已核对项的合成结果/);
    assert.match(await report.innerText(),/未完成与待核验/);
    await report.locator("summary").click();
    assert(!(await report.locator(".stage-report-content").isVisible()));
    await report.locator("summary").click();
    assert(!await p.locator(".live-chat-state").getByText("进行中",{exact:true}).count());
    if(mode==="switch") {
      await p.setViewportSize({width:820,height:620});
      // Verify the copy action without altering the system clipboard.
      await p.evaluate(()=>Object.defineProperty(navigator,"clipboard",{
        configurable:true, value:{writeText:async t=>{window.testCopy=t;}},
      }));
      await click("复制报告");
      assert.equal(await p.evaluate(()=>window.testCopy),(await current()).view.summary);
      await p.locator(".board").evaluate(el=>el.scrollTo({top:1e7,behavior:"instant"}));
      const footerAction=p.locator(".run-actions").getByRole("button",{name:"继续执行",exact:true});
      assert(await footerAction.evaluate(e=>{
        const r=e.getBoundingClientRect();
        return r.bottom<=innerHeight && r.y>innerHeight/2 &&
          e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }));
      await capture("bottom-action-820");
      await click("继续执行");
      const pick=p.getByLabel("继续任务模型 2",{exact:true});
      const review=p.getByRole("dialog",{name:"继续执行 · 核对分工"});
      const back=await review.getByRole("button",{name:"返回",exact:true}).boundingBox();
      const confirm=await review.getByRole("button",{name:"确认继续执行",exact:true}).boundingBox();
      assert(back.x+back.width<confirm.x && Math.abs(back.y+back.height/2-confirm.y-confirm.height/2)<1);
      await pick.selectOption("1");
      await click("返回");
      await footerAction.click();
      assert.equal(await pick.inputValue(),"2");
      await p.keyboard.press("Escape");
      await review.waitFor({state:"hidden"});
      assert.equal(service.state.requests.length,before+2);
      await footerAction.click();
      assert.equal(await p.getByLabel("继续任务模型 1",{exact:true}).count(),0);
      assert(await p.getByLabel("继续任务模型 4",{exact:true}).isDisabled());
      await pick.selectOption("1");
      await pick.scrollIntoViewIfNeeded();
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await capture("continue-820");
      await click("确认继续执行");
      await p.waitForFunction(()=>JSON.parse(localStorage.getItem("agentschat.rooms.2"))[0].job.view.cells[1].attempt===2);
      await state("needsAction");
      assert((await elapsed())>=timer);
      await click("继续执行");
      await pick.selectOption("2");
      await click("确认继续执行");
      await state("done");
      const calls=service.state.requests.slice(before);
      assert.deepEqual(calls.slice(1,4),[
        ["资料整理",models[1],false,true],["资料整理",models[0],true,false],["资料整理",models[1],false,true],
      ]);
      assert.equal(calls.length,6);
      assert.equal((await current()).view.cells[0].attempt,1);
      assert.equal(await report.count(),0);
      await p.setViewportSize({width:1400,height:880});
    } else if(mode==="restart") {
      await click("重新开始");
      await click("确认重新开始");
      await p.getByLabel("恢复任务模型 2",{exact:true}).selectOption("1");
      await click("载入计划");
      await state("plan");
      assert.equal(service.state.requests.length,before+2);
      const newPlan=await current();
      assert.notEqual(newPlan.view.id,view.id);
      assert.equal(newPlan.view.cells[1].model,1);
      assert.deepEqual(Object.keys(newPlan.view.agentContext).sort(),Object.keys(context).sort());
      await waitForApproval();
      await state("done");
      assert.equal(service.state.requests.length,before+6);
    } else {
      await close();
      await open(exe);
      await state("interrupted");
      assert.equal(await elapsed(),timer);
      await click("继续执行");
      assert(await p.getByLabel("恢复任务模型 1",{exact:true}).isDisabled());
      await p.getByLabel("恢复任务模型 2",{exact:true}).selectOption("1");
      await click("载入计划");
      await state("plan");
      assert.equal(service.state.requests.length,before+2);
      await p.getByRole("button",{name:"批准并执行 3 项任务",exact:true}).waitFor();
      const refresh=p.getByRole("checkbox",{name:/允许按原分工重跑/});
      assert.equal(await refresh.isChecked(),false);
      if(changed) await writeFile(path.join(root,"continue-guard.txt"), "AFTER!");
      if(allowRefresh) {
        await refresh.check();
        await p.getByRole("button",{name:"批准并执行最多 4 项任务",exact:true}).waitFor();
        assert.equal(service.state.requests.length,before+2);
      }
      if(mode==="stale") {
        const version=(await current()).view.version;
        const draft=p.getByLabel("继续与主控对话",{exact:true});
        await draft.fill("未发送的复核草稿");
        await waitForApproval();
        const notice=p.getByRole("alert").filter({hasText:"未重复调用模型"});
        await notice.waitFor();
        assert.match(await notice.innerText(),/continue-guard\.txt/);
        assert.doesNotMatch(await notice.innerText(),/brief\.txt/);
        await p.getByRole("button",{name:"批准并执行 4 项任务",exact:true}).waitFor();
        assert.equal(await refresh.count(),0);
        assert.equal(await p.getByRole("button",{name:"改为从头执行",exact:true}).count(),0);
        const revised=(await current()).view;
        assert.equal(revised.status,"plan");
        assert.ok(revised.version>version);
        assert.deepEqual(revised.reusableTaskIds,[]);
        assert.equal(revised.cells[1].model,1);
        assert.equal(revised.calls,0);
        assert.equal(await draft.inputValue(),"未发送的复核草稿");
        await assert.rejects(ipc("flow_action",{id:revised.id,version,action:"approve",tasks:null}),/任务状态已变化/);
        await click("查看重跑原因 · 任务 1");
        assert.match(await p.locator('[data-task="0"] .rerun-reason').innerText(),/continue-guard\.txt/);
        await capture("revised-approval");
        await p.reload();
        await state("plan");
        await notice.waitFor();
        assert.equal(await draft.inputValue(),"未发送的复核草稿");
        assert.equal(service.state.requests.length,before+2);
      }
      await waitForApproval();
      await state("done");
      assert.equal(service.state.requests.length,before+(changed?6:5));
      assert.equal(service.state.requests.slice(before).filter(q=>q[0]==="已核对项").length,changed?2:1);
      if(changed) assert.equal(await readFile(path.join(root,"continue-guard.txt"),"utf8"),"AFTER!");
      if(mode==="refresh") assert.ok((await current()).view.events.some(e=>e.text.includes("获准重跑")));
      assert.equal(await p.locator(".rerun-notice").count(),0);
      assert.equal((await current()).view.sourceRunId,view.id);
    }
    assert(!service.state.leaked);
    console.log("PASS WebView2 timing, report and recovery",mode);
  }
}

const phase = (kind, access = "read", parallel = false) => ({
  kind, title: kind, access, instruction: "按阶段核对合成记录", parallel, pinned: kind === "summary" ? 1 : 0,
});
const item = (title, stage, model, reads = [], writes = [], after = []) => ({
  title, stage, model, reads, writes, after, enabled: true, goal: "核对并完成合成记录",
  accept: "满足本轮交付要求", why: "合成样本分工",
});

// A reviewer escalates after ten files are written. Check both a live retry
// and a new process without any of the prior native approvals or file backups.
async function verifyWrittenRecheck(restart, budget = false, upgrade = false) {
  const dir = await mkdtemp(path.join(scratch,"written-"));
  const pr = { ...project, path: dir };
  const spec = {
    ...getSpec(pr,workflow,"生成项目说明和回归测试",{},room.id),
    stages: [phase("analysis","read",true),phase("build","write",true),phase("test","full"),
      phase("review"),phase("summary")], deliveryMode:"implement",
  };
  service.state.mode = "lead-completion";
  service.state.escalateReview = !budget;
  const contents = service.state.contents = {};
  await mkdir(path.join(dir,"tests"));
  const unrelated = upgrade ? "// The previous runner automatically discovers this file.\n"
    : "throw Error('must not run during targeted verification');\n";
  await writeFile(path.join(dir,"unrelated.test.mjs"),unrelated);
  const tasks = Array.from({length:4},(_,i)=>item("核对需求 "+i,1,1));
  for (let i=0; i<3; i++) {
    const source = "tests/acceptance-"+i+".test.mjs";
    let text = "import test from 'node:test';\nimport assert from 'node:assert/strict';\n";
    const criteria = Array.from({length:3},(_,j)=>{
      const name = "missing-field-"+i+"-"+j;
      const input = (21+i+j)+" * 2", expected = String((21+i+j)*2);
      text += "test('"+name+"',()=>assert.equal("+input+", "+expected+"));\n";
      return {caseName:name, source, input, expected, required:true};
    });
    contents[source] = text;
    const writes = [source];
    for (let k=0; k<(i===2 ? 3 : 2); k++) {
      const file = "artifact-"+i+"-"+k+".txt";
      contents[file] = "approved content "+i+" "+k+"\n";
      writes.push(file);
    }
    tasks.push({...item("完成交付 "+i,2,1,[],writes,[1,2,3,4]), criteria, independentRequired:true});
  }
  tasks.push(item("测试证据",3,1,[],[],[5,6,7]),
    item("独立审查",4,2,Object.keys(contents),[],[5,6,7,8]),item("交付",5,1,[],[],[9]));
  if (budget) {
    // Reserve enough material for the first eight tasks to consume 62 of
    // 64 physical requests at the current 144 KiB transport boundary.
    const files = [];
    for (const size of [455000,455000,455000,455000,190000]) {
      const name = "analysis-"+files.length+".txt";
      await writeFile(path.join(dir,name),"A small lamp with three blue bulbs. ".repeat(14000).slice(0,size));
      files.push(name);
    }
    for (const entry of tasks.slice(0,3)) entry.reads=files.slice(0,4);
    tasks[3].reads=[...files.slice(0,3),files[4]];
    tasks[8].reads=[...tasks[8].reads.slice(0,8),...files.slice(0,2)];
    spec.maxRollback=0;
  }
  const draft = await ipc("flow_restore_plan",{spec,tasks});
  const ready = await ipc("flow_acceptance",{
    id:draft.id,version:draft.version,tasks:draft.cells.map(taskOnly),test:"node",supplement:false,
  });
  const view = await ipc("flow_action",{id:ready.id,version:ready.version,action:"approve_write",tasks:null});
  await seed([{...room,job:{spec,view}}],pr);
  await p.locator('.board[data-phase="testApproval"]').waitFor({timeout:budget?90000:22000});
  await click("授权本次测试");
  if (!upgrade) {
    const scope = p.getByRole("dialog");
    assert.match(await scope.innerText(),/-- <本轮反例文件>/);
    await scope.getByText("本轮测试文件 · 3 个",{exact:true}).click();
    for (const name of Object.keys(contents).filter(p=>p.endsWith(".test.mjs")))
      await scope.getByText(name,{exact:true}).waitFor();
    assert.doesNotMatch(await scope.innerText(),/unrelated\.test/);
  }
  await click("确认运行");
  await state("needsAction");
  const written = (await job()).view;
  assert(written.previewWritten && !written.filesApplied);
  assert.equal(written.changes.length,10);
  assert.equal(written.tests[0].verifiedCases.length,9);
  if (budget) {
    assert.equal(written.calls,62);
    assert.equal(written.cells[8].state,"failed");
    assert.equal(written.usage.at(-1).sent,false);
    assert(written.resolutionActions.includes("continueBudget"));
    assert.match(await p.locator('.resolution-panel .proof summary').first().innerText(),/调用额度不足/);
    await capture("written-before-budget-resume");
    // A held run opens Changes & tests. The task cards mount on the task tab.
    await p.locator(".run-tabs button").first().click();
    const row = p.locator('.task-card[data-task="8"]');
    await row.scrollIntoViewIfNeeded();
    assert.match(await row.locator("summary .state").first().innerText(),/本批未派发/);
    await row.getByText("待核验",{exact:true}).waitFor();
    assert.doesNotMatch(await row.innerText(), /未采纳的输出|需修复阻断项/);
    await capture("written-budget-task");
  } else assert.equal(written.cells[8].review.decision,"escalate");
  assert.equal(written.cells[9].attempt,0);
  service.state.escalateReview = false;
  const versions = async () => Promise.all(Object.keys(contents).map(async name => {
    const {ino,mtimeNs} = await stat(path.join(dir,name),{bigint:true});
    return [ino,mtimeNs];
  }));
  const original = await versions();
  const unchanged = async () => {
    for(const [name,content] of Object.entries({...contents,"unrelated.test.mjs":unrelated}))
      assert.equal(await readFile(path.join(dir,name),"utf8"),content);
    assert.deepEqual(await versions(),original);
  };
  await unchanged();
  const count = service.state.requests.length;
  if (!restart) {
    await click("继续执行");
    await p.getByRole("dialog").waitFor();
    assert.equal(await p.locator(".continue-review select").count(),2);
    if (budget) {
      assert.equal(await p.getByLabel("继续任务模型 9",{exact:true}).inputValue(),"2");
      await capture("written-confirm-budget");
    }
    await click("确认继续执行");
    await state("preview");
    const completed = (await job()).view;
    assert(completed.previewWritten && !completed.filesApplied);
    assert.equal(completed.tests.length,1);
    assert(completed.tests[0].ok && completed.tests[0].current);
    assert.equal(completed.cells[8].attempt,2);
    assert(completed.cells[8].review.independent && completed.cells[8].review.decision==="pass");
    assert.equal(completed.cells[9].attempt,1);
    assert.equal(service.state.requests.length,count+completed.calls-written.calls);
    if (budget) {
      assert(completed.mainTakeover && completed.calls>64);
      assert(completed.cells.slice(0,8).every(c=>c.attempt===1));
      assert.equal(completed.callLimit,126);
    } else assert.equal(completed.calls-written.calls,2);
    await unchanged();
    await click("验收已写入的 10 个文件");
    await click("确认验收");
    await state("done");
    assert((await job()).view.filesApplied);
    await unchanged();
    console.log("PASS WebView2 live rejected review continued to acceptance without replaying writers, tests or rewriting 10 files,",written.calls,"->",completed.calls);
    return;
  }
  await close();
  await open(exe);
  await state("interrupted");
  await capture("interrupted-with-files");
  await click("复验已写入文件");
  await state("plan");
  const recheck = (await job()).view;
  assert.notEqual(recheck.id,written.id);
  assert.equal(recheck.cells.length,6);
  assert.equal(recheck.cells.filter(c=>c.writes.length).length,0);
  assert.equal(recheck.cells.flatMap(c=>c.criteria??[]).filter(c=>c.required).length,9);
  assert.equal(recheck.tests.length,0);
  assert.equal(recheck.cells[4].model,2);
  await click("确认本轮测试方式");
  await p.getByRole("button",{name:"批准并执行 6 项任务",exact:true}).waitFor();
  assert.equal(service.state.requests.length,count);
  await click("批准并执行 6 项任务");
  await state("testApproval");
  await click("授权本次测试");
  assert.match(await p.getByRole("dialog").innerText(),/-- <本轮反例文件>/);
  await capture("scoped-node-confirmation");
  await click("确认运行");
  await state("done");
  const result = (await job()).view;
  assert.equal(result.tests.length,1);
  assert.ok(result.tests[0].current && result.tests[0].ok);
  assert.equal(result.tests[0].verifiedCases.length,9);
  assert(result.cells[4].review.independent);
  assert.equal(result.cells[4].review.decision,"pass");
  assert.equal(result.cells[5].model,1);
  assert(result.cells.every(c=>c.state==="done" && c.attempt===1));
  assert.deepEqual(result.changes,[]);
  assert(!result.filesApplied);
  assert.equal(service.state.requests.length,count+6);
  const previous = (await rooms()).find(r=>r.id===room.id).jobHistory.find(j=>j.view.id===written.id);
  assert(previous.view.previewWritten && !previous.view.filesApplied && previous.view.status==="interrupted");
  assert.equal(previous.view.changes.length,10);
  await unchanged();
  await capture("rechecked-written");
  console.log("PASS WebView2 interrupted 10-file delivery, 9 verified cases, fresh review and report; no rewrites",upgrade?"after upgrade":"after restart");
}

// Real WebView2 + the packaged Rust scheduler. Only a local HTTP fixture
// supplies model replies. Node actually executes the synthetic failed test.
// Long history with a nearly full reference leaves an unrealistically small
// space for a model's receipts if only the history is split.
async function verifyDeliveryCapacity(before) {
  const dir = await mkdtemp(path.join(scratch,"capacity-"));
  const flow = presets.find(f=>f.id==="general");
  const pr = {...project, path:dir, config:initialConfig(routes,flow.id)};
  const ref = "unit abc 015 ".repeat(10300)+"REFERENCE_END";
  const past = "HISTORY_BEGIN "+"早先记录".repeat(7800)+" HISTORY_END";
  await writeFile(path.join(dir,"ref.txt"),ref);
  const m = pr.config.members[1];
  const key = agentContextKey(m);
  const history = {[key]:[{time:100,role:"assistant",agent:m.label,model:m.route.model,text:past}]};
  const spec = {...getSpec(pr,flow,"读取参考并汇总资料",history,room.id),repair:false,
    stages:[phase("analysis"),phase("summary")]};
  const tasks = [item("资料提取",1,2,["ref.txt"]),item("汇总",2,1,[],[],[1])];
  service.state.mode = "delivery-capacity";
  const draft = await ipc("flow_restore_plan",{spec,tasks});
  let view = await ipc("flow_action",{id:draft.id,version:draft.version,action:"approve",tasks:null});
  for (let i=0;i<450 && view.status==="working";i++) {
    await pause(100);
    view = await ipc("flow_status",{id:draft.id});
  }
  const sent = service.state.requests;
  const parts = sent.filter(r=>r.part);
  console.log("capacity",before?"before":"after",view.status,view.message,view.cells[0].note,
    Buffer.byteLength(ref),Buffer.byteLength(past),sent.map(r=>[r.part?"part":r.final?"final":"task",r.bytes]));
  assert.equal(view.agentContext[key][0].text,past,"archived history remains intact");
  assert.equal(await readFile(path.join(dir,"ref.txt"),"utf8"),ref);
  assert(sent.every(r=>r.bytes<=144*1024));
  if (before) {
    assert.equal(view.status,"needsAction");
    assert.match(view.cells[0].note,/分段完整性核对失败/);
  } else {
    assert.equal(view.status,"done");
    assert(parts.length>=2 && !parts.some(r=>r.reduction));
    assert.deepEqual(sent.find(r=>r.final)?.signs,["HISTORY_BEGIN","HISTORY_END","REFERENCE_END"]);
    assert.match(view.summary,/HISTORY_BEGIN HISTORY_END REFERENCE_END/);
    assert(view.usage.some(u=>u.beforeCompression>u.estimatedInputTokens));
  }
  console.log("PASS delivery capacity",before?"reproduced legacy failure":"preserved all references");
}

// A full-access read still goes through masking. Corrupting a TypeScript
// match declaration in the test copy fails the whole file before assertions.
async function verifyScannerCopy(before) {
  const dir = await mkdtemp(path.join(scratch,"scanner-"));
  const scanner = "export function scan(text: string) {\n"+
    "  const strings = /abc/g;\n  let token: RegExpExecArray | null;\n  let n=0;\n"+
    "  while ((token = strings.exec(text))) {\n    n+=token[0].length;\n  }\n  return n;\n}\n";
  const sample = "import test from 'node:test';\nimport assert from 'node:assert/strict';\n"+
    "import {scan} from './sample.ts';\ntest('match scanner',()=>assert.equal(scan('abc abc'),6));\n";
  await writeFile(path.join(dir,"sample.ts"),scanner);
  await writeFile(path.join(dir,"sample.test.mjs"),sample);
  await writeFile(path.join(dir,"sample.yaml"),example);
  const spec = {...getSpec({...project,path:dir},workflow,"核对合成扫描器",{},room.id),
    repair:false, test:"node",stages:[phase("analysis","full"),phase("test","full"),phase("summary")]};
  const tasks = [item("只读核对",1,1,["sample.ts","sample.test.mjs","sample.yaml"]),
    item("核对运行",2,1,[],[],[1]),item("汇总",3,1,[],[],[2])];
  service.state.mode = "lead-completion";
  const draft = await ipc("flow_restore_plan",{spec,tasks});
  const action = (v,action) => ipc("flow_action",{id:v.id,version:v.version,snapshotId:v.snapshotId,action,tasks:null});
  const wait = async v => {
    for(let i=0;i<180 && v.status==="working";i++){
      await pause(80);
      v = await ipc("flow_status",{id:v.id});
    }
    return v;
  };
  const approval = await wait(await action(draft,"approve"));
  assert.equal(approval.status,"testApproval",approval.message);
  const end = await wait(await action(approval,"test"));
  assert.equal(end.tests.length,1);
  const proof = end.tests[0];
  assert(!proof.skipped);
  assert.equal(proof.ok,!before,proof.text);
  assert.equal(await readFile(path.join(dir,"sample.ts"),"utf8"),scanner);
  assert.equal(await readFile(path.join(dir,"sample.yaml"),"utf8"),example);
  assert(!service.state.leaked && !JSON.stringify(end).includes("NEVER_SHARE_THIS_VALUE"));
  if (before) assert.match(proof.text,/sample\.test\.mjs/);
  else {
    assert.match(proof.text,/match scanner/);
    assert.equal(end.status,"done",end.message);
  }
  console.log("PASS delivery scanner",before?"reproduced file failure":"ran real Node test",end.status,proof.ok,
    proof.text.split("\n").filter(l=>/SyntaxError|sample\.test\.mjs|match scanner/.test(l)).slice(0,4));
}

async function verifyDeliveryChoice(variant) {
  const dir = await mkdtemp(path.join(scratch,"delivery-"+variant+"-"));
  const independently = ["lead","previous","review"].includes(variant);
  const auditor = fromMagpie("direct","mockdev/model-beta","saved-audit",service.url+"/v1");
  const members = independently ? initialConfig([...routes,auditor],workflow.id).members.map(m=>({...m,access:"full"}))
    : config.members;
  const pr = { ...project, path:dir, config:{...config,members} };
  const spec = {
    ...getSpec(pr,workflow,"生成合成说明与测试",{},room.id),
    stages:[phase("analysis"),phase("build","write"),phase("test","full"),phase("review"),phase("summary")],
    deliveryMode:"implement", maxRollback:1,
  };
  const source = "tests/math.test.mjs";
  const title = "missing-field";
  const valid = "import test from 'node:test';\nimport assert from 'node:assert/strict';\n"+
    "test('missing-field',()=>assert.equal(21 * 2, 42));\n";
  const broken = valid.replace("21 * 2,", "21 * 2 + 1,");
  const original = "ORIGINAL_DELIVERY_TEXT\n";
  const written = "CANDIDATE_DELIVERY_TEXT\n";
  const output = path.join(dir,"result.txt");
  const testPath = path.join(dir,source);
  await mkdir(path.join(dir,"tests"));
  await writeFile(output, original);
  const contents = {"result.txt":written,[source]:variant==="review"?valid:broken};
  const tasks = [
    item("只读分析",1,1),
    {...item("修正合成内容",2,independently?2:1,["result.txt"],Object.keys(contents),[1]), independentRequired:true,
      criteria:[{caseName:title,source,input:"21 * 2",expected:"42",required:true}]},
    item("检查测试结果",3,1,[],[],[2]),
    item("复核测试与内容",4,independently?3:2,Object.keys(contents),[],[2,3]),
    item("说明交付情况",5,1,[],[],[4]),
  ];
  const serviceState = service.state;
  const firstCall = serviceState.requests.length;
  const requestsFor = title => serviceState.requests.slice(firstCall).filter(r => r.title===title).map(r => r.model);
  Object.assign(serviceState,{mode:"lead-completion",contents,escalateReview:variant==="review",invalidReport:false,
    rejectRepair:false,reportDelay:0,deliveryFacts:undefined});
  const preview = variant==="keep" || variant==="previous" || variant==="external";
  const draft = await ipc("flow_restore_plan",{spec,tasks});
  const ready = await ipc("flow_acceptance",{id:draft.id,version:draft.version,tasks:draft.cells.map(taskOnly),test:"node",supplement:false});
  const view = await ipc("flow_action",{id:ready.id,version:ready.version,action:preview?"approve_write":"approve",tasks:null});
  await seed([{...room,job:{spec,view}}],pr);
  await state("testApproval");
  const button = (name) => p.getByRole("dialog").getByRole("button",{name,exact:true});
  const authorize = async () => { await click("授权本次测试"); await click("确认运行"); };
  const early = ["skip","cancelReport","invalidReport"].includes(variant);
  if (!early) {
    await authorize();
    await state("needsAction");
  }
  const waiting = (await job()).view;
  assert.equal(waiting.previewWritten, preview);
  assert.equal(waiting.changes.length,2);
  assert.equal(waiting.tests.length,early?0:1);
  if (variant==="review") {
    assert.equal(waiting.tests[0].ok,true);
    assert.equal(waiting.cells[3].review.decision,"escalate");
  } else if (!early) {
    assert(!waiting.tests[0].ok && waiting.tests[0].current);
    assert.equal(waiting.cells[1].attempt,1, "no implicit writer retry");
    assert.equal(waiting.cells[2].attempt,0,"no paid test interpretation before user choice");
    assert.deepEqual(requestsFor("检查测试结果"),[]);
  }
  const calls = serviceState.requests.length;
  assert.equal(await readFile(output,"utf8"),preview?written:original);
  const openChoice = async () => {
    await click("交付与继续");
    const modal = p.getByRole("dialog",{name:"交付与继续"});
    await modal.waitFor();
    const fits = await modal.evaluate(node => [node,...node.querySelectorAll(".sheet-content,.delivery-option,.delivery-summary")].every(el => el.scrollWidth <= el.clientWidth + 1));
    assert(fits,"delivery dialog should fit the viewport");
    return modal;
  };
  const originalSize = await p.evaluate(() => ({width:innerWidth,height:innerHeight}));
  if (variant==="lead") await p.setViewportSize({width:820,height:540});
  const modal = await openChoice();
  if (variant==="lead") {
    const allVisible = await modal.evaluate(el => {
      const body = el.querySelector(".sheet-content").getBoundingClientRect();
      return [...el.querySelectorAll(".delivery-option > button")].every(button => {
        const r = button.getBoundingClientRect();
        return r.top >= body.top-1 && r.bottom <= body.bottom+1;
      });
    });
    await capture("delivery-compact");
    assert(allVisible,"the minimum window must show all three primary choices");
  }
  const useLocal = () => modal.getByRole("checkbox").uncheck();
  if (variant==="skip") {
    await useLocal();
    await modal.getByText("核对 2 个文件的差异").click();
    await button("result.txt").click();
    await p.getByRole("dialog",{name:"result.txt"}).waitFor();
    await button("返回").click();
    assert.equal(await modal.getByRole("checkbox").isChecked(),false,"diff keeps local report choice");
    await button("仅交付报告").click();
  } else if (variant==="exitReport") {
    serviceState.reportDelay = 6000;
    await button("写入当前修改").click();
    await state("reporting");
    for(let i=0;i<75 && !serviceState.deliveryFacts;i++) await pause(20);
    assert(serviceState.deliveryFacts);
    await p.waitForFunction(() => JSON.parse(localStorage.getItem("agentschat.rooms.2"))[0].job.view.status==="reporting");
    const localReport = (await job()).view.summary;
    await close();
    await open(exe);
    await state("partial");
    const restored = (await job()).view;
    assert.match(restored.message,/主控摘要中断/);
    assert.equal(restored.summary,localReport);
    assert(!restored.deferredDelivery.byLead && !restored.deliveryOptions);
    assert(restored.filesApplied && !restored.acceptedSnapshot);
    assert.equal(await readFile(output,"utf8"),written);
    assert.equal(await readFile(testPath,"utf8"),broken);
    assert.equal(serviceState.requests.length,calls+1);
    console.log("PASS summary interrupted after write, recovered the local report without resending");
    return;
  } else if (variant==="cancelReport") {
    serviceState.reportDelay = 2200;
    await button("仅交付报告").click();
    await state("reporting");
    for(let i=0;i<75 && !serviceState.deliveryFacts;i++) await pause(20);
    assert(serviceState.deliveryFacts);
    await click("直接使用本机报告");
  } else if (variant==="invalidReport") {
    serviceState.invalidReport = true;
    await button("仅交付报告").click();
  } else if (variant==="write") {
    await capture("delivery-options");
    assert(waiting.deliveryOptions.leadTasks.includes(2));
    assert(waiting.deliveryOptions.independent.includes(4));
    await button("写入当前修改").click();
  } else if (variant==="review") {
    assert(waiting.deliveryOptions.writeCurrent);
    assert(waiting.deliveryOptions.independent.includes(4));
    await useLocal();
    await button("写入当前修改").click();
  } else if (variant==="keep") {
    const before = await stat(output,{bigint:true});
    await useLocal();
    await button("保留当前写入").click();
    await state("partial");
    const after = await stat(output,{bigint:true});
    assert.equal(after.ino,before.ino);
    assert.equal(after.mtimeNs,before.mtimeNs);
  } else if (variant==="external" || variant==="conflict") {
    await writeFile(output,"EXTERNAL_MODIFICATION");
    await useLocal();
    await button(preview?"保留当前写入":"写入当前修改").click();
    await modal.getByRole("alert").waitFor();
    assert.match(await modal.innerText(),/变化|外部修改|未写入/);
    assert.equal(existsSync(testPath),preview);
    await button("仅交付报告").click();
  } else if (variant==="lead" || variant==="previous") {
    assert.deepEqual(requestsFor("修正合成内容"),[models[1]]);
    serviceState.rejectRepair = variant==="previous";
    if (!serviceState.rejectRepair) contents[source] = valid;
    assert(waiting.deliveryOptions.leadTasks.includes(2));
    await button("授权主控继续").click();
    if (variant==="lead") {
      await p.setViewportSize(originalSize);
      await state("testApproval");
      const again = (await job()).view;
      assert(again.mainTakeover);
      assert.equal(again.cells[0].attempt,1,"does not replay accepted analysis");
      assert.equal(again.cells[1].attempt,2);
      assert.equal(again.cells[1].model,spec.main);
      // The initial member handles both files together. During rework the
      // two writes are batched separately and both must go to the lead.
      assert.deepEqual(requestsFor("修正合成内容"),[models[1],models[0],models[0]]);
      assert.equal(again.tests.length,1,"requires fresh test consent");
      assert(!again.tests[0].current);
      await authorize();
      await state("preview");
      const done = (await job()).view;
      assert(done.tests.length===2 && done.tests[1].ok && done.tests[1].current);
      assert.deepEqual(done.tests[1].verifiedCases,["missing-field"]);
      assert(done.cells[3].review.independent && done.cells[3].review.decision==="pass");
      assert.deepEqual(requestsFor("复核测试与内容"),["mockdev/model-beta"]);
      await click("验收并应用 2 个文件");
      await click("确认写入");
      await state("done");
      assert.equal(await readFile(testPath,"utf8"),valid);
      assert.equal(await readFile(output,"utf8"),written);
      console.log("PASS delivery lead repaired a failed Node test, freshly authorized, independent review, accepted two files");
      return;
    }
    await p.getByRole("button",{name:"交付与继续",exact:true}).waitFor();
    await state("needsAction");
    const rejected = (await job()).view;
    assert.equal(rejected.deliveryOptions.previous.snapshotId,waiting.snapshotId);
    assert.equal(rejected.changes.length,0);
    assert.equal(await readFile(output,"utf8"),original);
    await openChoice();
    await modal.getByText("核对 2 个文件的差异").click();
    await button("result.txt").click();
    await p.getByText("返工前候选 · 未验收",{exact:true}).waitFor();
    await button("返回").click();
    await useLocal();
    await capture("delivery-previous");
    await button("写入返工前版本").click();
  }
  await state("partial");
  await pause(350);
  const end = (await job()).view;
  const wrote = ["write","keep","previous","review"].includes(variant);
  const conflict = ["external","conflict"].includes(variant);
  const reportCall = ["write","invalidReport","cancelReport"].includes(variant);
  assert.equal(end.filesApplied,wrote);
  assert(!end.previewWritten && !end.acceptedSnapshot && !end.deliveryOptions);
  assert.equal(end.deferredDelivery.previous,variant==="previous");
  assert.equal(end.deferredDelivery.byLead,variant==="write");
  assert.equal(end.tests.length,early?0:1);
  if (early) assert.match(end.summary,/未授权，未运行/);
  else assert.match(end.summary,/未通过/);
  if (reportCall) {
    assert.equal(end.usage.at(-1).purpose,"delivery-report");
    assert(!serviceState.deliveryFacts.includes("CANDIDATE_DELIVERY_TEXT"));
    assert(!serviceState.deliveryFacts.includes("ORIGINAL_DELIVERY_TEXT"));
  }
  if (variant!=="previous") assert.equal(serviceState.requests.length,calls+(reportCall?1:0));
  if (variant==="write") {
    assert.match(end.summary,/合成核验尚未完成/);
    assert.match(end.summary,/missing-field/);
    await p.getByText("已写入当前修改 · 未验收",{exact:true}).first().waitFor();
    await capture("delivery-written");
  }
  if (variant==="cancelReport") {
    await pause(2400);
    assert.equal((await job()).view.summary,end.summary,"late summary must not replace a local report");
  }
  assert.equal(await readFile(output,"utf8"),conflict?"EXTERNAL_MODIFICATION":wrote?written:original);
  assert.equal(existsSync(testPath),wrote||preview);
  if (wrote) assert.equal(await readFile(testPath,"utf8"),contents[source]);
  await assert.rejects(ipc("flow_action",{id:end.id,version:waiting.version,snapshotId:waiting.snapshotId,
    action:"deliver_write_local",tasks:null}));
  if (variant==="skip") {
    // The old per-plan Node choice must not spoil the read-only receipt
    // and must not itself authorize tests on a new native plan.
    const restored = await ipc("flow_restore_plan",{spec,tasks:end.cells.map(taskOnly),previous:end,
      reuseTaskIds:end.reusableTaskIds});
    assert.equal(restored.reusableTaskIds.length,1);
    assert(!restored.caseTest);
    await ipc("flow_action",{id:restored.id,version:restored.version,action:"save",tasks:null});
    assert.equal(serviceState.requests.length,calls);
  }
  if (variant==="write") {
    await close();
    await open(exe);
    await state("partial");
    assert.equal((await job()).view.summary,end.summary);
    await p.getByRole("button",{name:"复验已写入文件",exact:true}).waitFor();
    await click("复验已写入文件");
    await state("plan");
    const recheck = (await job()).view;
    assert(recheck.cells.length>0 && recheck.cells.every(c=>!c.writes.length && !c.attempt));
    assert.equal(recheck.tests.length,0);
    assert.equal(await readFile(output,"utf8"),written);
    await click("暂存计划");
    await state("saved");
    assert.equal(serviceState.requests.length,calls+1);
  }
  console.log("PASS delivery choice",variant,end.status,end.deferredDelivery.disposition,end.tests.length,"tests");
}

async function verifyBudget() {
  const dir = await mkdtemp(path.join(scratch,"budget-"));
  const pr = { ...project, path:dir };
  const spec = {
    ...getSpec(pr,workflow,"核对多组合成记录并汇总",{},room.id),
    stages:[phase("analysis","read",true),phase("summary")],parallel:1,maxRollback:0,
  };
  service.state.mode = "lead-completion";
  const files = ["one.txt","two.txt"];
  for (const file of files)
    await writeFile(path.join(dir,file),("Sample of a handoff between two approved members.\n").repeat(7200));
  const tasks = Array.from({length:12},(_,i)=>item("核对长材料 "+(i+1),1,2,files,[],i?[i]:[]));
  tasks.push(item("交付最终汇总",2,1,[],[],[12]));
  const before=service.state.requests.length;
  const view=await ipc("flow_restore_plan",{spec,tasks});
  await seed([{...room,job:{spec,view}}],pr);
  await state("plan");
  await click("批准并执行 13 项任务");
  await p.locator('.board[data-phase="needsAction"]').waitFor({timeout:90000});
  const held=(await job()).view;
  assert(held.calls>50 && held.calls<=64,held.message);
  assert.equal(held.calls,service.state.requests.length-before);
  assert.equal(held.cells.at(-1).attempt,0);
  const blocked=held.cells.findIndex(c=>c.state==="failed");
  assert(blocked>0 && blocked<12);
  assert(held.resolutionActions.includes("continueBudget"));
  assert(held.usage.some(r=>r.result==="rejected" && !r.sent && r.budgetReason));
  await click("继续执行");
  const dialog=p.getByRole("dialog");
  assert.match(await dialog.innerText(),/剩余额度不足/);
  assert.equal(await p.getByLabel("继续任务模型 "+(blocked+1),{exact:true}).inputValue(),"1");
  await capture("continue-budget");
  assert.equal(service.state.requests.length, before+held.calls);
  await click("确认继续执行");
  await p.locator('.board[data-phase="done"]').waitFor({timeout:90000});
  const result=(await job()).view;
  assert(result.mainTakeover);
  assert.equal(result.callLimit,held.calls+64);
  assert.equal(result.calls,service.state.requests.length-before);
  assert(result.calls>64 && result.calls<=result.callLimit);
  assert(result.cells.slice(0,blocked).every(c=>c.attempt===1 && c.model===2));
  assert(result.cells.slice(blocked).every(c=>c.state==="done" && c.model===1));
  assert(result.cells[blocked].attempt===2);
  assert.equal(result.cells.at(-1).attempt,1);
  assert.deepEqual(result.usage.slice(0,held.usage.length),held.usage);
  assert.match(result.summary,/核对完成/);
  assert(!service.state.leaked);
  await capture("continued-delivery");
  console.log("PASS WebView2 request allowance with explicit confirmation,",held.calls,"->",result.calls,
    "sent requests, retained",blocked,"deliveries and completed the rest under lead");
}

async function verifyExistingRecovery() {
  await open(legacy);
  await seed([room]);
  await p.getByLabel("项目目标").fill(goal);
  await click("生成计划");
  await state("plan");
  const initial = await job();
  assert.equal(initial.view.cells.length, 6);
  assert.equal(service.state.requests.length, 1);
  await p.reload();
  await state("plan");
  await close();

  // The old application itself marks the history as interrupted. No
  // fabricated job state is needed to reproduce the user's screenshot.
  await open(legacy);
  await state("interrupted");
  assert.equal((await job()).view.id, initial.view.id);
  await capture("old-offline");
  await close();
  await open(exe);
  await state("interrupted");
  // A lost delivery receipt belongs to the original run even when its
  // editable plan is restored in a new process. Never re-queue the text.
  const pendingKey = "agentschat.pending-project-messages." + room.id;
  const pending = {
    id: "isolated-missing-receipt-" + initial.view.id,
    text: "合成待核对指导", time: Date.now(), status: "unknown",
    target: {runId:initial.view.id,projectId:project.id,roomId:room.id,nextPlan:false},
  };
  await p.evaluate(([key,entry]) => localStorage.setItem(key, JSON.stringify([entry])),[pendingKey,pending]);
  await p.reload();
  await state("interrupted");
  const toggle = p.locator(".queue-disclosure");
  assert.equal(await toggle.getAttribute("aria-expanded"),"true");
  await capture("recover");
  await p.locator(".action-wrap").screenshot({
    path: path.join(scratch, "action.png"),
    animations: "disabled",
  });
  await click("恢复原计划");
  await state("plan");
  const recovered = await job();
  assert.notEqual(recovered.view.id, initial.view.id);
  assert.equal(await toggle.getAttribute("aria-expanded"),"false");
  await toggle.click();
  assert.match(await p.locator(".conversation-queue-item").innerText(),/原轮.*合成待核对指导/);
  assert.equal(await p.getByRole("button", { name: "核对状态" }).count(), 0);
  await p.locator(".conversation-queue-item small").filter({hasText:/尚无可核验|原轮|离线/}).waitFor();
  await toggle.press("Enter");
  assert.equal(await toggle.getAttribute("aria-expanded"),"false");
  const kept = await p.evaluate(key => JSON.parse(localStorage.getItem(key)),pendingKey);
  assert.equal(kept.length,1);
  assert.equal(kept[0].id,pending.id);
  assert.equal(kept[0].target.runId,initial.view.id);
  assert.equal(kept[0].status,"unknown");
  assert.equal(service.state.requests.length,1);
  await capture("pending-after-restore");
  console.log("PASS restored plan folds original pending notice without dropping or replaying its message");
  assert.equal(recovered.view.calls, 0);
  assertRestoredPlan(recovered.view.cells, initial.view.cells);
  assert.equal(recovered.view.tests.length,0);
  assert.equal(recovered.view.changes.length,0);
  assert.equal(recovered.view.acceptedSnapshot,"");
  assert(!recovered.view.filesApplied);
  assert(!recovered.view.previewWritten);
  assert.equal((await rooms()).length, 1);
  assert.equal(service.state.requests.length, 1);
  await assert.rejects(ipc("flow_plan", { spec: recovered.spec }), /已有任务/);
  await capture("review");
  console.log(
    "PASS", legacy===exe ? "same-profile restart" : "cross-version upgrade",
    "six original tasks, fresh evidence, no model requests, locked until approval",
  );
  await p.getByLabel("任务权限 1", { exact: true }).selectOption("read");
  await p.getByRole("button", { name: /批准并执行/ }).click();
  if (recovered.spec.deliveryMode === "implement") await click("仅生成候选");
  await p.locator(".scope-blocked").waitFor();
  assert.equal(await toggle.count(), 1, "rejected approval must not consume the old notice");
  await p.locator(".scope-choice").getByRole("button", { name:"移除", exact:true }).click();
  assert.equal(await p.locator(".scope-choice[data-choice=remove]").count(), 1);
  assert.equal(await readFile(path.join(root, "config.yaml"),"utf8"),example);
  const first = p.locator('.task-card[data-task="0"]');
  await first.locator(".plan-task-toggle").click();
  await first.locator(".scope-editor summary").click();
  await p
    .getByLabel("执行要求 1", { exact: true })
    .fill("只参考说明文件，保留导航层次。");
  await p.getByLabel("任务模型 4", { exact: true }).selectOption("1");
  assert.deepEqual((await job()).draft[0].reads, ["brief.txt"]);
  await p.reload();
  await state("plan");
  assert.equal((await job()).draft[3].model, 1);
  await close();
  await open(exe);
  await state("interrupted");
  await click("恢复原计划");
  await state("plan");
  const finalPlan = await job();
  assert.deepEqual(finalPlan.view.cells[0].reads, ["brief.txt"]);
  assert.equal(finalPlan.view.cells[0].goal, "只参考说明文件，保留导航层次。");
  assert.equal(finalPlan.view.cells[3].model, 1);
  assert.equal(service.state.requests.length, 1);
  assert.equal(finalPlan.view.calls, 0);
  assert.equal(finalPlan.draft, undefined);
  const restoredToggle = p.locator(".queue-disclosure");
  assert.equal(await restoredToggle.count(), 1, "restoring twice without executing still preserves the notice");
  await restoredToggle.click();
  assert.equal(await restoredToggle.getAttribute("aria-expanded"), "true");
  const assertRetired = async () => {
    assert.equal(await p.locator(".conversation-queue").count(), 0, "no folded bar after restart");
    assert.equal(await p.getByRole("button", { name: "核对状态" }).count(), 0);
    assert.equal(await p.locator(".board > .live-collaboration .user-message")
      .filter({hasText:pending.text}).count(), 0, "old text is not a new turn");
    await p.locator(".historical-round").evaluateAll(rounds => rounds.forEach(round => { round.open = true; }));
    await p.waitForFunction(() => Array.from(document.querySelectorAll(".historical-round"))
      .every(round => round.querySelector(".historical-round-body")));
    assert.equal(await p.locator(".historical-round .user-message")
      .filter({hasText:pending.text}).count(), 1, "unconfirmed text survives once in the original round");
    const records = await p.evaluate(key => JSON.parse(localStorage.getItem(key)), pendingKey);
    assert.deepEqual(records.map(m => [m.id,m.target.runId,m.status,m.text]),
      [[pending.id,initial.view.id,"archived",pending.text]]);
  };
  await p.getByRole("button", { name: /批准并执行/ }).click();
  if (finalPlan.spec.deliveryMode === "implement") await click("仅生成候选");
  await state("working");
  await assertRetired();
  await capture("pending-cleared-working");
  if (finalPlan.spec.deliveryMode === "analyzeThenImplement") {
    await state("implementationApproval");
    await assertRetired();
    assert(!existsSync(path.join(root, "index.html")) && !existsSync(path.join(root, "app.js")));
    await click("授权实施");
    await click("仅生成候选");
  }
  await state("preview");
  await assertRetired();
  assert(!existsSync(path.join(root, "index.html")));
  assert(!existsSync(path.join(root, "app.js")));
  assert.equal(service.state.requests.filter(([t]) => t === "plan").length, 1);
  assert.equal(service.state.requests.length, 7);
  assert.equal(service.state.leaked, false);
  await p.getByRole("button", { name: /验收并应用/ }).click();
  await click("确认写入");
  await state("done");
  await assertRetired();
  assert.match(
    await readFile(path.join(root, "index.html"), "utf8"),
    /Local fixture/,
  );
  assert.match(
    await readFile(path.join(root, "app.js"), "utf8"),
    /dataset.ready/,
  );
  assert.equal(await readFile(path.join(root, "config.yaml"), "utf8"), example);
  console.log(
    "PASS protected file excluded, manual edits after restart, 6 tasks, separate final acceptance",
  );
  await capture("recovered-done");
  await close();
  await open(exe);
  await state("done");
  await assertRetired();
  assert.equal(service.state.requests.length, 7);
  await capture("pending-cleared-reopened");
  console.log("PASS active restart removes the original notice, no replay or duplicate after preview, completion and relaunch");

  // A background tab can discover an expired lease before the user visits
  // it. Pre-0.5.4 sessions could put the main model in the second position.
  const old = structuredClone(initial);
  old.spec.main = 2;
  old.spec.members.reverse();
  old.spec.stages.forEach((s) => {
    if (s.pinned) s.pinned = 3 - s.pinned;
  });
  old.view.cells.forEach((c) => (c.model = 3 - c.model));
  await seed([
    { ...room, id: "other" },
    { ...room, job: old },
  ]);
  await p.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("agentschat.rooms.2"))[1]?.job?.view
        .status === "interrupted",
  );
  assert.equal((await job()).view.offlineFrom, "plan");
  const previous = p.locator(
    '.project-entry[data-room="original-room"] .project-room',
  );
  assert.match(await previous.getAttribute("title"), /可恢复/);
  await p
    .locator('.project-entry[data-room="original-room"] .room-flow')
    .filter({ hasText: /可恢复/ })
    .waitFor();
  await previous.click();
  await state("interrupted");
  await click("恢复原计划");
  await state("plan");
  assert.equal((await job()).spec.main, 1);
  assertRestoredPlan((await job()).view.cells, initial.view.cells);
  const held = (await job()).view;
  await p.locator('.task-card[data-task="1"] .plan-task-toggle').click();
  await p.locator('.task-card[data-task="1"] .scope-editor summary').click();
  await p
    .getByLabel("执行要求 2", { exact: true })
    .fill("调整设置后继续，保留当前计划。");
  await click("暂存计划");
  await state("saved");
  await p.reload();
  await state("saved");
  assert.equal((await job()).draft[1].goal, "调整设置后继续，保留当前计划。");
  assert.equal(
    (
      await ipc("flow_action", {
        id: held.id,
        version: held.version,
        action: "approve",
      })
    ).status,
    "saved",
  );
  await click("项目设置");
  await click("取消");
  await click("恢复原计划");
  await state("plan");
  assert.equal(
    (await job()).view.cells[1].goal,
    "调整设置后继续，保留当前计划。",
  );
  assert.notEqual((await job()).view.id, held.id);
  assert.equal(service.state.requests.length, 7);
  const discard = async () => {
    await click("放弃");
    await click("确认放弃");
    await state("cancelled");
  };
  await discard();
  console.log(
    "PASS background tab, old lead at #2, original assignments, save, stale approval refused, restore after reload",
  );

  // No replay of work or grants from a previously running session. Keep
  // the old record and require a deliberate choice for every removed route.
  const partial = structuredClone(initial);
  partial.view.status = "interrupted";
  partial.view.cells[0].state = "done";
  partial.view.cells[0].attempt = 1;
  partial.view.stage = 2;
  partial.view.ended = Date.now();
  const pr = structuredClone(project);
  pr.config.members.splice(1, 1);
  pr.config.permission = "read";
  await seed([{ ...room, job: partial }], pr);
  await state("interrupted");
  await click("按原计划重跑");
  const load = p.getByRole("button", { name: "载入计划", exact: true });
  assert(await load.isDisabled());
  assert.match(
    await p
      .getByLabel("恢复任务模型 2", { exact: true })
      .locator('option[value="1"]')
      .innerText(),
    /只读/,
  );
  await capture("remap");
  for (const [i, cell] of partial.view.cells.entries()) {
    const pick = p.getByLabel("恢复任务模型 " + (i + 1), { exact: true });
    if (cell.model === 2) {
      assert.equal(await pick.inputValue(), "0");
      await pick.selectOption("1");
    }
  }
  await load.click();
  await state("plan");
  const updated = await rooms();
  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, room.id);
  assert.deepEqual(updated[0].jobHistory.at(-1), partial);
  assert.equal(service.state.requests.length,7);
  const fresh = updated[0].job;
  assert.equal(fresh.restoredFrom, partial.view.id);
  assert.equal(fresh.spec.permission, "read");
  assert.equal(fresh.view.calls, 0);
  assert.equal(fresh.view.tests.length, 0);
  assert.equal(fresh.view.changes.length, 0);
  assert(
    fresh.view.cells.every(
      (c) => c.model === 1 && c.state === "pending" && !c.attempt,
    ),
  );
  assert.ok(await p.getByRole("button", { name: /批准并执行/ }).isDisabled());
  await p.locator(".permission-warning").filter({ hasText: "当前权限为只读" }).first().waitFor();
  await assert.rejects(ipc("flow_action", {
    id: fresh.view.id, version: fresh.view.version, action: "approve",
  }), /无写权限|权限不足|只读/);
  assert.equal(service.state.requests.length, 7);
  await discard();
  console.log(
    "PASS same-room replay with original history, missing model reassignment, current read-only access enforced",
  );

  await seed([{ ...room, id: "keytest" }]);
  const goalBox = p.getByLabel("项目目标");
  await goalBox.fill("试用");
  await p.getByRole("button", { name: "生成计划" }).click({ trial: true });
  await checkBreaks(goalBox);
  await goalBox.fill("第一行");
  await goalBox.press("Control+Enter");
  await goalBox.pressSequentially("Hello");
  await goalBox.press("Shift+Enter");
  await goalBox.pressSequentially("Web");
  assert.equal(await goalBox.inputValue(), "第一行\nHello\nWeb");
  assert.equal(service.state.requests.length, 7);
  await goalBox.press("Enter");
  await state("plan");
  const keyboardPlan=(await rooms())[0].job;
  assert.equal(keyboardPlan.spec.goal, "第一行\nHello\nWeb");
  assert.equal(keyboardPlan.view.calls,1);
  assert.equal(service.state.requests.length,8);
  await discard();
  console.log(
    "PASS WebView2 Enter / Shift+Enter / Ctrl+Enter, selection, undo, length, IME events and one plan before approval",
  );
  service.state.mode = "keyboard";
  for (const mode of ["primary", "team"]) {
    const primary = routes[0],
      secondary = routes[1];
    await seed([
      {
        id: "chat-" + mode,
        mode,
        lead: "primary",
        slots: mode === "team" ? { primary, secondary } : { primary },
        rows: [],
      },
    ]);
    const sent = service.state.requests.length;
    const box = p.getByLabel("输入消息");
    await box.fill("检查授权");
    await p.getByLabel("发送", { exact: true }).click({ trial: true });
    await checkBreaks(box);
    await box.fill("第一行第二行第三行");
    await box.evaluate((el) => el.setSelectionRange(3, 3));
    await box.press("Shift+Enter");
    await box.evaluate((el) => el.setSelectionRange(7, 7));
    await box.press("Control+Enter");
    const text = "第一行\n第二行\n第三行";
    assert.equal(await box.inputValue(), text);
    assert.equal(service.state.requests.length, sent);
    await box.press("Enter");
    if (mode === "team")
      await p
        .locator("article em")
        .getByText("定稿", { exact: true })
        .waitFor();
    else
      await p
        .getByText("已收到换行测试 " + primary.model, { exact: true })
        .waitFor();
    assert.equal(await box.inputValue(), "");
    const expected =
      mode === "team" ? [primary, secondary, primary] : [primary];
    assert.deepEqual(
      service.state.requests.slice(sent),
      expected.map((r) => ["message", r.model, text]),
    );
    assert.equal((await rooms())[0].rows[0].text, text);
    console.log(
      "PASS WebView2",
      mode,
      "one submission preserves all three lines",
    );
  }
  await restartEvidence();
  await verifyContinuity();
  await verifyPaperRecovery();
  await verifySavedReplies();
}

try {
  if (process.argv.includes("--delivery-capacity")) {
    const before = process.argv.includes("--legacy-capacity");
    await open(before ? legacy : exe);
    await verifyDeliveryCapacity(before);
    await verifyScannerCopy(before);
  } else if (process.argv.includes("--delivery-choice")) {
    await open(exe);
    const only = process.argv.find(arg => arg.startsWith("--scenario="))?.slice(11);
    for (const variant of only ? only.split(",") :
      ["skip","write","keep","external","conflict","invalidReport","cancelReport","lead","previous","review","exitReport"]) {
      await verifyDeliveryChoice(variant);
    }
  } else if (process.argv.includes("--upgrade-written")) {
    assert.notEqual(legacy,exe,"provide an earlier build with implementation support");
    await open(legacy);
    await verifyWrittenRecheck(true,false,true);
  } else {
    if (!process.argv.includes("--lead-completion")) await verifyExistingRecovery();
    else await open(exe);
    await verifyWrittenRecheck(false);
    await verifyWrittenRecheck(false,true);
    await verifyWrittenRecheck(true);
    await verifyBudget();
  }
  assert.deepEqual(errors, []);
} catch (e) {
  if (p && !p.isClosed()) {
    await capture("failed").catch(() => {});
    console.error(
      await p
        .locator(".phase-msg,[role=alert]")
        .allTextContents()
        .catch(() => []),
    );
  }
  console.error(errors);
  throw e;
} finally {
  await close();
  service.close();
}
