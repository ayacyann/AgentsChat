// Exercise the packaged WebView with a unique profile and a new toy project.
// Pass --live only when the local WorkBuddy gateway is authorized for inference.
import { checkBreaks } from "./composer-keys.mjs";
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
import { initialConfig, presets } from "../src/agents/projects/schema.ts";
import { fromMagpie } from "../src/agents/engines.ts";

const live = process.argv.includes("--live"),
  diagnostic = process.argv.includes("--diagnostic"),
  deck = process.argv.includes("--deck"),
  web = process.argv.includes("--web"),
  sequenced = process.argv.includes("--sequenced");
assert([diagnostic, deck, web, sequenced].filter(Boolean).length <= 1);
const artifact = deck ? "preview.pptx" : web ? "index.html" : null;
const template = diagnostic
  ? "program-test"
  : web
    ? "html-page"
    : deck
      ? "slides"
      : "develop";
const fixture = live ? null : await projectHost();
if (fixture && (diagnostic || web)) fixture.state.mode = template;
const port = Number(process.env.AGENTSCHAT_TEST_PORT || 19445);
const scratch = path.resolve(process.env.AGENTSCHAT_TEST_SHOTS || ".dev/agent-lab/project-desktop");
await mkdir(scratch, { recursive: true });
const profile = path.join(scratch, "wv-" + randomUUID());
const root = await mkdtemp(
  path.join(
    scratch,
    (live ? "live-" : "local-") +
      (diagnostic ? "diagnosis-" : web ? "web-" : deck ? "deck-" : "code-"),
  ),
);
const shots = path.join(
  scratch,
  (live ? "live-" : "host-") +
    (diagnostic
      ? "diagnosis"
      : web
        ? "web"
        : deck
          ? "deck"
          : sequenced
            ? "ordered"
            : "code"),
);
await mkdir(shots, { recursive: true });
const testScopeBlock = fixture && !artifact && !diagnostic && !sequenced;
const localConfig = "mode: demo\r\napi_key: NEVER_SHARE_THIS_VALUE\r\n";
if (testScopeBlock) {
  await writeFile(path.join(root, "config.yaml"), localConfig);
  await writeFile(path.join(root, "second.yaml"), "password: NEVER_SHARE_THIS_DEMO\n");
  await writeFile(path.join(root, "unsupported.txt"), "blocked\0fixture\n");
}
if (!artifact) {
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
const incorrect = "export const twice = (x) => x + 2;\n";
if (diagnostic) {
  await mkdir(path.join(root, "src"));
  await writeFile(
    path.join(root, "src/add.mjs"),
    "export const add = (a,b) => a + b;\n",
  );
  await writeFile(path.join(root, "src/scale.mjs"), incorrect);
}
const request = diagnostic
  ? "只读测试已有的算术模块。每阶段一项。请在梳理用例和定位缺陷时读取 arithmetic.test.mjs、src/add.mjs 和 src/scale.mjs，使用现有 Node 测试的真实证据。报告写明三项测试中通过与失败的数量、具体出错的函数、输入、期望与实得值及建议，控制在 240 字内。不修复、不写文件。"
  : sequenced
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
    if (current === wanted) return;
    if (current === "failed" || current === "interrupted") throw Error(msg);
    if (await p.locator(".action-wrap [role=alert]").count())
      throw Error(await p.locator(".action-wrap [role=alert]").innerText());
    await pause(200);
  }
  throw Error("timeout: " + wanted);
}
async function exerciseRepairs(base) {
  const spec = {
    projectId: randomUUID(), roomId: randomUUID(), root, goal: "并行实现并局部修订", title: "局部返工",
    main: 1, parallel: 2, accountLimit: 2, permission: "full", maxRollback:1, repair:true,
    rules: [{path:"private",access:"deny"}], test: "static",
    stages: [{kind:"build",title:"实现",access:"write",parallel:true},
      {kind:"test",title:"测试",access:"read"}, {kind:"review",title:"复核",access:"read"},
      {kind:"summary",title:"汇总",access:"read"}],
    members: models.slice(0,2).map((model,i) => ({
      label:"成员" + i, skill:"核对", access:"full",
      route:{ id:"fixture-" + i, engine:"direct", viaMagpie:true, base, model, auth:"none" },
    })),
  };
  const action = (v, action) => call("flow_action", {id:v.id,version:v.version,snapshotId:v.snapshotId,action});
  async function until(v, wanted) {
    for (let i=0; i<170; i++) {
      const current = await call("flow_status",{id:v.id});
      if (current.status === wanted) return current;
      if (["needsAction","failed","done","preview"].includes(current.status))
        throw Error(current.status + " " + current.message + " " + current.summary);
      await pause(100);
    }
    throw Error("timeout " + wanted);
  }
  if (process.argv.includes("--pulse")) {
    fixture.state.mode="pulse";
    for (const mode of ["normal","disabled","pause"]) {
      await call("monitor_config",{interval:10,stream:true,report:mode==="disabled"?0:180});
      const start=fixture.state.requests.length;
      const plan=await until(await call("flow_plan",{spec}),"plan");
      const work=await action(plan,"approve");
      if (mode==="pause") {
        for(let i=0;i<60 && !fixture.state.requests.slice(start).some(r=>r[0]==="pulse");i++) await pause(50);
        assert(fixture.state.requests.slice(start).some(r=>r[0]==="pulse"));
        const paused=await action(await call("flow_status",{id:plan.id}),"pause");
        await pause(900);
        await action(paused,"resume");
      }
      const result=await until(work,mode==="normal"?"preview":"needsAction");
      const calls=fixture.state.requests.slice(start).filter(r=>r[0]==="pulse").length;
      assert.equal(calls,mode==="disabled"?0:1);
      assert.equal(result.checkpointCalls,calls);
      assert.equal(result.calls,result.usage.filter(r=>r.sent).length);
      assert.equal(result.usage.filter(r=>r.purpose==="checkpoint" && r.tokens===null).length,calls);
      assert.equal(new Set(result.usage.map(r=>r.callId)).size,result.calls);
      assert(result.usage.filter(r=>r.purpose==="execute").every(r=>r.targets[0]?.taskId));
      assert.equal(result.cells[0].attempt,mode==="normal"?2:1);
      assert.equal(result.conversation.filter(t=>t.text==="CHECKPOINT_GUIDANCE").length,mode==="normal"?1:0);
      assert(!JSON.stringify(result.agentContext).includes("仍在执行，已持续"));
      await action(result,"cancel");
      console.log("PASS event review",mode);
    }
    return;
  }
  if (process.argv.includes("--review")) {
    fixture.state.mode="independent";
    spec.agentContext={"成员1::fixture-1":[{time:123,role:"user",text:"TRIAL_DIALOG"}]};
    for(const pinned of [false,true]) {
      spec.stages[2].pinned=pinned?2:0;
      const plan = await until(await call("flow_plan",{spec}),"plan");
      const tasks=plan.cells.map((t,i)=>({...t,independentRequired:i===2}));
      const held=await until(await call("flow_action",{id:plan.id,version:plan.version,action:"approve",tasks}),"needsAction");
      assert.equal(held.failures[0].kind,"independentReview");
      assert.equal(held.cells[2].review.independent,false);
      assert.equal(held.resolutionActions.includes("reviewer-1"),!pinned);
      const reassign={id:held.id,version:held.version,snapshotId:held.snapshotId,action:"reviewer-1",taskIds:[]};
      if(pinned) {
        await assert.rejects(call("flow_resolve",reassign),/不能/);
        await action(held,"cancel");
      } else {
        const result=await until(await call("flow_resolve",reassign),"preview");
        assert(result.cells[2].review.independent);
        assert.equal(result.cells[2].model,1);
        assert.equal(result.cells[0].attempt,1);
        assert.equal(result.cells[2].attempt,2);
        assert.equal(result.tests.length,1);
        assert.equal(result.snapshotId,held.snapshotId);
        assert.deepEqual(result.blockers,[]);
        await action(result,"cancel");
      }
    }
    assert(!fixture.state.leaked);
    console.log("PASS self-review held, isolated context, different reviewer, stable candidate, pin enforced");
    return;
  }
  for (const mode of ["partial","disabled","zero","shared"]) {
    fixture.state.mode = mode === "shared" ? "shared" : "partial";
    fixture.state.round = 0;
    if (mode === "shared") await writeFile(path.join(root,"draft.md"),"BASE");
    const auto = mode === "partial" || mode === "shared";
    const plan = await until(await call("flow_plan",{spec:{...spec,repair:mode !== "disabled",
      maxRollback:mode === "zero" ? 0 : 1}}),"plan");
    const result = await until(await action(plan,"approve"),auto ? "preview" : "needsAction");
    assert.equal(result.rollbackCount,auto ? 1 : 0);
    assert.equal(result.cells[0].attempt,mode === "shared" ? 2 : 1);
    const taken = mode === "zero";
    assert.equal(result.cells[1].attempt,auto || taken ? 2 : 1);
    assert.equal(result.tests.length,auto || taken ? 2 : 1);
    assert.equal(result.mainTakeover,taken);
    if (taken) {
      assert(result.cells.slice(1).every(cell => cell.model === spec.main));
      assert.equal(result.cells.at(-1).attempt,1);
      assert.equal(result.cells.find(cell=>cell.stage===3).review.independent,false);
      assert(result.failures.some(f => f.kind === "independentReview"));
      assert(result.resolutionActions.includes("reviewer-2"));
      assert(result.summary.includes("阶段交付报告"));
      assert(!result.filesApplied);
    }
    if (mode === "shared") {
      assert.equal((await call("flow_diff",{id:plan.id,path:"draft.md"})).after,"V2-FINAL");
    }
    if (!auto) {
      if (!taken) assert(result.resolutionActions.includes("repair"));
      await assert.rejects(call("flow_plan",{spec}),/已有任务/);
      assert((await call("flow_diff",{id:plan.id,path:"src/add.mjs"})).after);
      if (taken) {
        await assert.rejects(action(result,"apply"),/另选无贡献记录且获授权的审查者/);
      } else {
        await assert.rejects(action(result,"apply"),/任务|交付|修订|缺陷|核对|当前/);
      }
    }
    if (taken) {
      fixture.state.mode="independent";
      const reviewed=await until(await call("flow_resolve", {id:result.id,version:result.version,
        snapshotId:result.snapshotId,action:"reviewer-2",taskIds:[]}),"preview");
      assert(reviewed.cells.find(c=>c.stage===3).review.independent);
      assert.equal(reviewed.tests.length,2);
      assert.equal(reviewed.snapshotId,result.snapshotId);
      assert.equal(reviewed.cells.at(-1).model,1);
      assert(!reviewed.filesApplied);
      await action(reviewed,"cancel");
    } else if (mode === "disabled") {
      const again = await until(await call("flow_resolve", {id:result.id,version:result.version,
        snapshotId:result.snapshotId,action:"retest",taskIds:[]}),"preview");
      assert.equal(again.tests.length,2);
      assert(again.cells.slice(0,2).every(c => c.attempt === 1));
      assert.equal(again.rollbackCount,0);
      await action(again,"cancel");
    } else await action(result,"cancel");
    console.log("PASS repair",mode);
  }
}
async function exerciseModules(base) {
  const routes = [...models, "mocktext/model-alpha"].map((model,i) => fromMagpie("direct",model,"fixture-"+i,base));
  const workflow = presets.find(f=>f.id==="develop");
  const config = {...initialConfig(routes,workflow.id),permission:"full",orderMode:"parallel",
    accountLimit:2,repair:true,maxRollback:1,rules:[{path:"private",access:"deny"}]};
  const project = {id:randomUUID(),name:"模块验收",path:root,config};
  const room = {id:randomUUID(),mode:"team",lead:"primary",slots:{},rows:[],projectId:project.id,workflow};
  await p.evaluate(({project,room,routes})=>{
    for(const [key,data] of Object.entries({
      "agentschat.projects.1":[project],"agentschat.routes":routes,"agentschat.rooms.2":[room],
      "agentschat.active-room.1":room.id,
    }))localStorage.setItem(key,JSON.stringify(data));
  },{project,room,routes});
  await p.reload();
  await click("项目设置");
  await click("阶段与调度");
  const option=p.getByLabel("允许一层模块负责人和独立集成审查");
  assert(!(await option.isChecked()));
  await option.check();
  await click("保存设置");
  fixture.state.mode="modules";
  // The module fixture assigns module owners by task number, starting with the writer.
  await p.getByLabel("交付模式",{exact:true}).selectOption("implement");
  await p.getByLabel("项目目标").fill("导出两份清单并核对索引");
  await click("生成计划");
  await state("plan");
  const panel=p.locator(".module-panel");
  await panel.waitFor();
  await panel.locator('.module-toggle[aria-expanded="false"]').click();
  assert.equal(await panel.locator(".module-group").count(),2);
  const {view:plan,spec}=await record();
  assert(spec.moduleMode);
  assert.equal(spec.maxRollback,1);
  assert.equal(spec.repair,true);
  const notice=await p.locator(".board .callout").filter({hasText:"批准后按分工"}).innerText();
  assert.match(notice,/可修复问题最多返工 1 次，达到上限后由主控在已授权范围内接管剩余任务/);
  assert.match(notice,/文件正文、相关上游消息和变更/);
  assert.match(notice,/长输入将分段核对后汇总，可能增加模型调用和费用/);
  assert.equal(spec.deliveryMode,"implement");
  assert.deepEqual(plan.cells[1].moduleAfter,[1]);
  assert.deepEqual(plan.cells[1].after,[]);
  assert.deepEqual(plan.cells[4].moduleAfter,[1,2,3]);
  const id=plan.id;
  async function until(matches, id=plan.id) {
    for (let i=0;i<200;i++) {
      const v=await call("flow_status",{id});
      if(matches(v))return v;
      if(["failed","needsAction","done","cancelled"].includes(v.status))
        throw Error(v.status+" "+v.message+" "+JSON.stringify(v.failures));
      await pause(100);
    }
    const v=await call("flow_status",{id});
    throw Error(v.status+" "+v.message+" "+JSON.stringify(v.cells.map(c=>[c.title,c.state,c.note])));
  }
  async function hold(scope,paused) {
    await click((paused?"暂停":"恢复")+scope);
    await p.getByRole("button",{name:(paused?"恢复":"暂停")+scope,exact:true}).waitFor();
  }
  await hold("子任务 1",true);
  await hold("模块 导出",true);
  const held=await until(v=>v.pausedModules.length===1 && v.pausedTasks.length===1);
  assert.deepEqual(held.pausedTasks,[plan.cells[0].taskId]);
  await assert.rejects(call("flow_scope",{id,version:plan.version,snapshotId:plan.snapshotId,
    kind:"module",key:"导出",paused:false}),/版本变化/);
  await panel.locator("summary").click();
  assert(await panel.getByLabel("模块名 1").isDisabled());
  await panel.getByLabel("集成判据").fill("完整匹配两份交付");
  await panel.locator("summary").click();
  await p.getByRole("button",{name:/批准并执行/}).click();
  // Direct implementation asks for write consent in the approval sheet.
  // Keep the candidate-only path so we can verify the final apply below.
  const permission = p.getByRole("dialog",{name:"直接实施 · 核对写入范围"});
  await permission.getByRole("button",{name:"确认执行并写入",exact:true}).waitFor();
  assert.equal((await call("flow_status",{id})).status,"plan");
  assert(!existsSync(path.join(root,"export")) && !existsSync(path.join(root,"index.json")));
  await permission.getByRole("button",{name:"仅生成候选",exact:true}).click();
  const first=await until(v=>v.cells[2].state==="done");
  assert.equal(first.cells[4].integration.criterion,"完整匹配两份交付");
  assert.deepEqual(first.cells.slice(0,3).map(c=>c.attempt),[0,0,1]);
  await hold("模块 导出",false);
  const one=await until(v=>!v.pausedModules.length && v.pausedTasks.length===1);
  assert.deepEqual(one.cells.slice(0,3).map(c=>c.attempt),[0,0,1]);
  await hold("子任务 1",false);
  const v=await until(v=>v.status==="preview");
  await state("preview");
  assert(fixture.state.ownerChecked && !fixture.state.leaked);
  assert.deepEqual(fixture.state.auditInputs,[true,false]);
  assert.equal(v.rollbackCount,1);
  assert.deepEqual(v.cells.map(c=>c.attempt),[1,1,2,2,2,1]);
  assert.deepEqual(v.resolved[0].paths,["index.json"]);
  assert.match(v.resolved[0].detail,/索引多出 1 项/);
  assert.equal(v.modules.length,2);
  assert(v.modules.every(m=>m.state==="integrated" && m.version));
  assert.equal(v.tests.length,2);
  assert(v.tests[1].current && !v.tests[0].current);
  const reviewed = v.cells[4].review;
  assert.equal(reviewed.decision,"pass");
  assert(reviewed.independent);
  assert.deepEqual([...reviewed.evidenceRefs].sort(),
    v.cells.slice(0,3).map(c=>c.evidence.evidenceId).sort());
  assert.equal(await panel.getByText(/集成已核验/).count(),2);
  assert.equal(v.filesApplied,false);
  assert(!existsSync(path.join(root,"export")));
  assert(!existsSync(path.join(root,"index.json")));
  await snap("modules");
  await call("flow_action",{id,version:v.version,snapshotId:v.snapshotId,action:"apply"});
  await until(v=>v.status==="done" && v.filesApplied);
  const index=JSON.parse(await readFile(path.join(root,"index.json"),"utf8"));
  assert.deepEqual(index,["export/a.txt","export/b.txt"]);
  assert(index.every(file=>existsSync(path.join(root,file))));
  assert(!existsSync(path.join(root,"missing.txt")));
  console.log("PASS module opt-in, independent holds, owner handoff, false review, index-only repair, fresh integration and explicit apply");

  const other=path.join(root,"escalated");
  await mkdir(other);
  fixture.state.escalate=true;
  fixture.state.round=0;
  const second=await call("flow_plan",{spec:{...spec,root:other,projectId:randomUUID(),roomId:randomUUID()}});
  const proposed=await until(v=>v.status==="plan",second.id);
  const approve=(view,action)=>call("flow_action",{id:view.id,version:view.version,snapshotId:view.snapshotId,action});
  await approve(proposed,"approve");
  const blocked=await until(v=>v.status==="needsAction",second.id);
  assert.equal(blocked.rollbackCount,0);
  assert.deepEqual(blocked.failures.map(f=>f.kind).sort(),["clarify","defect"]);
  assert(!blocked.modules.some(m=>m.state==="integrated"));
  assert(!existsSync(path.join(other,"index.json")));
  await approve(blocked,"cancel");
  console.log("PASS simultaneous reviewer escalation and index defect remain blocked without automatic repair");
}
async function exerciseBrief(base) {
  const routes = models.slice(0,2).map((model,i) => fromMagpie("direct",model,"fixture-"+i,base));
  const workflow = presets.find(f=>f.id==="general");
  const project = {id:randomUUID(),name:"同名项目",path:root,config:initialConfig(routes,workflow.id)};
  const room = {id:randomUUID(),mode:"team",lead:"primary",slots:{},rows:[],projectId:project.id,workflow};
  await p.evaluate(({project,room,routes})=>{
    for(const [key,data] of Object.entries({
      "agentschat.projects.1":[project],"agentschat.routes":routes,"agentschat.rooms.2":[room],
      "agentschat.active-room.1":room.id,
    }))localStorage.setItem(key,JSON.stringify(data));
  },{project,room,routes});
  await p.reload();
  await click("决定与交接");
  await click("新增决定");
  await p.getByLabel("适用模块",{exact:true}).fill("导出模块");
  await p.getByLabel("决定",{exact:true}).fill("BRIEF_CSV_ONLY");
  await p.getByLabel("理由",{exact:true}).fill("便于财务核对");
  await p.getByLabel("明确否决的方案",{exact:true}).fill("旧版二进制");
  await click("确认保存");
  await p.locator(".brief-sheet article .brief-check input").check();
  await p.getByLabel("使用短交接").check();
  await click("确认带入 1 条");
  await p.reload();
  await p.locator(".brief-banner").waitFor();
  fixture.state.mode="brief";
  await p.getByLabel("项目目标").fill("核对导出要求");
  await click("生成计划");
  await state("plan");
  const saved=await record();
  assert.equal(saved.spec.brief.compact,true);
  const ref=saved.spec.brief.refs[0];
  const spec={...saved.spec,stages:[{kind:"analysis",title:"核验",access:"read"}]};
  const note=(spec,edit)=>call("flow_note",{spec,edit:{confirmed:true,...edit}});
  const read=(spec,source)=>call("flow_notebook",{spec,source});
  const action=(v,action)=>call("flow_action",{id:v.id,version:v.version,snapshotId:v.snapshotId,action});
  async function until(v,want) {
    for(let i=0;i<140;i++) {
      const current=await call("flow_status",{id:v.id});
      if(current.status===want)return current;
      if(["needsAction","failed"].includes(current.status))throw Error(current.message);
      await pause(100);
    }
    throw Error("no "+want);
  }
  const book=await read(spec);
  assert.equal(book.notes.length,1);
  assert.equal((await read({...spec,projectId:randomUUID()})).notes.length,0);
  assert.equal((await read({...spec,roomId:randomUUID()})).notes.length,0);
  await assert.rejects(note(spec,{previous:ref}),/引用/);
  await action(saved.view,"cancel");
  const next=await note(spec,{previous:ref,draft:{...book.notes[0].draft,decision:"BRIEF_NEW_CSV",shared:true}});
  assert.equal(next.version,2);
  assert.equal((await read({...spec,roomId:randomUUID()})).notes[0].editable,false);
  const before=fixture.state.requests.length;
  await assert.rejects(call("flow_plan",{spec}),/撤销|替代/);
  assert.equal(fixture.state.requests.length,before);
  spec.brief.refs=[next];
  const who=spec.members[0];
  spec.agentContext={ [who.label+"::"+who.route.id]:[{role:"user",text:"OLD_DO_NOT_SEND",time:1,model:who.route.model,agent:"旧记录"}] };
  const first=await until(await call("flow_plan",{spec}),"plan");
  const result=await until(await action(first,"approve"),"done");
  const fact=(await read(spec,result.id)).facts[0];
  assert.equal(fact.state,"done");
  assert(fact.evidenceIds.includes(result.cells[0].evidence.evidenceId));
  const draft={kind:"handoff",module:fact.title,source:"本机任务交接",sourceRun:result.id,
    sourceKey:fact.key,next:"验证表头顺序",missing:"表头示例",risks:"顺序需确认",progress:"已交付说明"};
  const hand=await note(spec,{draft});
  spec.brief.refs.push(hand);
  const plan=await until(await call("flow_plan",{spec}),"plan");
  const line=fixture.state.briefs.at(-1);
  for (const expected of ["BRIEF_NEW_CSV","便于财务核对","旧版二进制",fact.owner,"验证表头顺序","未知",fact.evidenceIds[0]]) {
    assert(line.includes(expected),expected);
  }
  assert(!line.includes("BRIEF_CSV_ONLY") && !line.includes("OLD_DO_NOT_SEND"));
  await action(plan,"cancel");
  await note(spec,{previous:next});
  await assert.rejects(call("flow_plan",{spec}),/撤销|替代/);
  await call("flow_clear_notes",{projectId:project.id,roomId:room.id});
  assert.deepEqual(await read(spec,result.id),{notes:[],facts:[]});
  console.log("PASS UI opt-in, scoped brief, confirmed revisions, host handoff, omitted constraint, stale reference, cleanup");
}
async function exerciseReceipts(base) {
  const spec = {
    projectId: randomUUID(), roomId: randomUUID(), root, goal: "检查回执", title: "回执测试",
    main: 1, parallel: 2, accountLimit: 1, permission: "full",
    rules: [{path:"private",access:"deny"}], test: "static",
    stages: [{kind:"analysis",title:"分析",access:"read"}],
    members: models.slice(0,2).map((model,i) => ({
      label:"成员" + i, skill:"核对", access:"full",
      route:{ id:"fixture-" + i, engine:"direct", viaMagpie:true, base, model, auth:"none" },
    })),
  };
  async function plan(v) {
    for (let i=0; i<100; i++) {
      const current = await call("flow_status",{id:v.id});
      if (current.status === "plan") return current;
      if (current.status === "failed") throw Error(current.message);
      await pause(100);
    }
    throw Error("plan timeout");
  }
  spec.members[0].rate = {model:spec.members[0].route.model,version:"fixture",currency:"CNY",
    input:1,cached:0.5,output:2};
  const first = await plan(await call("flow_plan",{spec}));
  const fixed = { id:first.id, projectId:spec.projectId, roomId:spec.roomId,
    messageId:"receipt-0001", sentAt:1701234567123, message:"核对计划" };
  const before = fixture.state.requests.length;
  await Promise.all([call("flow_message",fixed),call("flow_message",fixed)]);
  const after = await call("flow_message",fixed);
  assert.equal(after.version,first.version + 1);
  assert.equal(after.calls,first.calls + 1);
  assert.deepEqual(after.usage.map(r=>r.purpose),["plan","revision"]);
  assert(after.usage.every(r=>r.tokens.nonCached===2000 && r.estimate?.amount===0.0062));
  assert.deepEqual((await call("flow_status",{id:first.id})).usage,after.usage);
  assert(!JSON.stringify(after.usage).includes("核对计划"));
  assert.equal(fixture.state.requests.length,before + 1);
  const users = after.conversation.filter(t => t.role==="user");
  assert.equal(users.length,1);
  assert.equal(users[0].time,fixed.sentAt);
  assert.equal(users[0].messageId,fixed.messageId);
  assert.equal((await call("flow_receipt",fixed)).status,"applied");
  await assert.rejects(call("flow_message",{...fixed,message:"不同正文"}),/冲突/);
  await assert.rejects(call("flow_message",{...fixed,roomId:"other"}),/会话/);
  await call("flow_action",{id:first.id,version:after.version,action:"cancel"});
  const origin = {runId:first.id,messageId:"receipt-0002",sentAt:fixed.sentAt+1,message:"继续检查"};
  const next = {spec:{...spec,goal:"用户追加要求：\n继续检查"},origin};
  const created = await plan(await call("flow_plan",next));
  assert.equal((await call("flow_plan",next)).id,created.id);
  assert.equal(fixture.state.requests.length,before+2);
  const receipt = await call("flow_receipt",{...fixed,messageId:origin.messageId});
  assert.equal(receipt.successor,created.id);
  await call("flow_action",{id:created.id,version:created.version,action:"cancel"});
  console.log("PASS WebView fixed sentAt/messageId, concurrent and sequential replay, original target and unique successor");
}
async function exerciseBoundaries(spec) {
  const file = path.join(root, "draft.md");
  // The boundary cases switch between text, diagnostic and file workflows.
  const cfg = { ...spec, deliveryMode: "auto", goal: "接力更新文稿", test: "static", repair: true };
  const advance = (v, action) =>
    call("flow_action", { id: v.id, version: v.version, snapshotId: v.snapshotId, action });
  const waitFor = async (v, status) => {
    const deadline = Date.now() + 30000;
    do {
      const current = await call("flow_status", { id: v.id });
      if (current.status === status) return current;
      if (["failed", "done", "cancelled","partial","needsAction"].includes(current.status))
        throw Error(current.status + " " + current.message+" "+JSON.stringify(current.failures));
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
  for (const mode of [
    "paper",
    "game",
    "program-test",
    "game-test",
    "html-page",
    "html-game",
    "html-video",
    "general",
    "quad",
  ]) {
    const flow = presets.find(
      (f) => f.id === (mode === "quad" ? "general" : mode),
    );
    fixture.state.mode = mode;
    const writing = [
      "paper",
      "game",
      "html-page",
      "html-game",
      "html-video",
      "quad",
    ].includes(mode);
    const example = {
      ...cfg,
      title: flow.title,
      goal: "按各阶段的工作约定交付",
      stages: flow.stages,
      reportOnFailure: !!flow.reportOnFailure,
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
    if (flow.reportOnFailure) {
      assert.equal(done.tests.length, 1);
      assert(done.tests[0].ok && done.tests[0].text.includes("1 份文件"));
      assert.equal(done.cells.length, 4);
      assert(done.summary.includes(flow.stages.at(-1).title));
    }
    if (mode.startsWith("html-")) {
      assert.equal(done.changes.length, 1);
      const html = await call("flow_diff", { id: todo.id, path: "index.html" });
      assert(html.after.includes("<title>" + mode + "</title>"));
      assert(!existsSync(path.join(root, "index.html")));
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
  // Both successful and failing diagnoses must reach the reporting stage.
  // Run only the bundled arithmetic example and a controlled failure in this test's scratch folder.
  for (const mode of ["program-test", "game-test"]) {
    const flow = presets.find((f) => f.id === mode);
    const fail = mode === "game-test";
    const sentinel = path.join(root, "expected-failure.test.mjs");
    if (fail)
      await writeFile(
        sentinel,
        "import test from 'node:test';test('expected failure',()=>{throw Error('fixture')});",
      );
    fixture.state.mode = mode;
    const requested = await waitFor(
      await call("flow_plan", {
        spec: {
          ...cfg,
          permission: "full",
          test: "node",
          reportOnFailure: true,
          repair: false,
          stages: flow.stages,
          goal: flow.description,
          title: flow.title,
        },
      }),
      "plan",
    );
    const waiting = await waitFor(
      await advance(requested, "approve"),
      "testApproval",
    );
    assert.equal(waiting.tests.length, 0);
    const result = await waitFor(
      await advance(waiting, "test"),
      "done",
    );
    assert.equal(result.tests.length, 1);
    assert.equal(result.tests[0].ok, !fail, result.tests[0].text);
    assert.equal(result.changes.length, 0);
    assert(result.cells.every((c) => c.state === "done"));
    assert(result.summary.includes(flow.stages.at(-1).title), result.message);
    if (fail) {
      assert.match(result.message, /诊断报告已完成.*检查未通过/);
      assert.equal(result.filesApplied, false);
      assert.equal(result.rollbackCount,0);
    }
    console.log(
      "PASS",
      mode,
      "approved Node test, report preserved",
      result.status,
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
    await call("flow_plan", { spec:{...undecided,repair:false} }),
    "plan",
  );
  const reject = await waitFor(await advance(unapproved, "approve"), "needsAction");
  assert.match(reject.failures[0].detail, /approved/);
  assert.equal(reject.failures[0].kind,"protocol");
  assert.equal(reject.rollbackCount,0);
  assert(!reject.mainTakeover);
  await advance(reject,"cancel");
  assert.equal(reject.calls, 4);
  // A pinned reviewer must stay pinned even after the automatic budget.
  // Initial plan + review + 2 format corrections + 2 rework attempts.
  const enabled=await waitFor(await call("flow_plan",{
    spec:{...undecided,repair:true,maxRollback:2},
  }),"plan");
  const capped=await waitFor(await advance(enabled,"approve"),"partial");
  assert.equal(capped.rollbackCount,2);
  assert.equal(capped.calls,6);
  assert.equal(capped.cells[0].corrections,2);
  assert.equal(capped.cells[0].model,2);
  assert.equal(capped.cells[0].state,"unverified");
  assert(capped.resolved.some(f=>f.kind==="protocol" && f.detail.includes("approved")));
  assert(capped.failures.some(f=>f.kind==="permission"));
  assert(!capped.filesApplied && !capped.cells[0].evidence?.accepted);
  assert.match(capped.summary,/阶段交付报告/);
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
async function diagnose(spec, view) {
  assert.equal(spec.title, "程序测试");
  assert(spec.reportOnFailure && !spec.repair);
  assert(view.cells.every((c) => !c.writes.length));
  assert(view.cells.filter((c) => c.stage === 3).every((c) => c.model === 2));
  assert(view.cells.some((c) => c.reads.includes("arithmetic.test.mjs")));
  await p.getByRole("button", { name: /批准并执行/ }).click();
  await state("testApproval");
  const status = () => call("flow_status", { id: view.id });
  assert.deepEqual((await status()).changes, []);
  await click("授权本次测试");
  await click("确认运行");
  await state("done");
  const result = await status();
  assert(result.cells.every((c) => c.state === "done"));
  assert.deepEqual(result.changes, []);
  assert.equal(result.tests.length, 1);
  assert.equal(result.tests[0].ok, false);
  assert.match(result.tests[0].text, /pass 1/);
  assert.match(result.tests[0].text, /fail 2/);
  assert(result.summary);
  console.log("Report", result.summary.slice(0, 460));
  if (live) assert.match(result.summary, /twice|scale\.mjs/i);
  assert.equal(
    await readFile(path.join(root, "src/scale.mjs"), "utf8"),
    incorrect,
  );
  await p.locator(".deliverable").waitFor();
  assert.match(
    await p.locator(".deliverable .inline").innerText(),
    /未通过 · 诊断报告/,
  );
  const proofTab = p
    .locator(".run-tabs button")
    .filter({ hasText: "测试记录" });
  assert.match(await proofTab.innerText(), /测试记录\s*1/);
  await proofTab.click();
  assert.match(await p.locator(".proof").innerText(), /fail 2/);
  await p.locator(".run-tabs button").first().click();
  await snap("report");
  await p.locator(".board").screenshot({
    path: path.join(shots, "diagnosis.png"),
    animations: "disabled",
  });
  await p.reload();
  await state("done");
  assert.equal((await record()).view.summary, result.summary);
  console.log(
    "PASS diagnosis, Node pass 1 / fail 2, no changes, failed proof and completed report after reload",
    result.calls,
    "requests",
  );
}
const fullFile = process.argv.includes("--full-file");
async function checkBlockedConfig(view) {
  const before = fixture.state.requests.length;
  const approve = p.getByRole("button", { name: /批准并执行/ });
  const warning = p.locator(".scope-blocked");
  const card = n => p.locator('.task-card[data-task="' + (n - 1) + '"]');
  const first = card(1);
  const access = n => p.getByLabel("任务权限 " + n, { exact: true });
  const writes = first.getByLabel("写入路径 1", { exact: true });
  const read = n => card(n).getByLabel("读取路径 " + n, { exact: true });
  const row = n => warning.getByRole("group", { name: "任务 #" + n + " · 读取" });
  const open = async n => {
    await card(n).locator(".plan-task-toggle").click();
    await card(n).locator(".scope-editor summary").click();
  };
  assert.equal(await p.locator(".plan-task-toggle[aria-expanded=true]").count(), 0);
  await open(1);
  if (fullFile) {
    assert.equal(await access(1).inputValue(), "full");
    await read(1).fill(await read(1).inputValue() + "\nconfig.yaml");
    return;
  }
  await access(1).selectOption("write");
  const original = await writes.inputValue();
  await writes.fill(original + "\nCONFIG.YAML");
  await approve.click();
  await click("仅生成候选");
  await warning.waitFor();
  assert.match(await warning.innerText(), /config\.yaml · 第 2 行/);
  assert.match(await warning.innerText(), /api_key/);
  await warning.getByRole("button", { name:"移除", exact:true }).click();
  assert.equal(await writes.inputValue(), original);
  assert.equal(await readFile(path.join(root,"config.yaml"),"utf8"), localConfig);
  await warning.getByRole("button", { name:"已移除", exact:true }).click();
  assert.equal(await writes.inputValue(), original + "\nCONFIG.YAML");
  await first.locator(".scope-editor summary").click();
  await first.locator(".plan-task-toggle").click();
  assert.equal(await writes.isVisible(), false);
  await click("定位任务 #1 · 写入");
  await p.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "写入路径 1");
  assert.equal(await writes.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), "CONFIG.YAML");
  await writes.fill(original);
  await warning.waitFor({ state: "hidden" });
  // Collect every affected file in one approval, including an unreadable
  // input. Changing one file must not lose the other file's pending choice.
  const baseRead = await read(1).inputValue();
  await read(1).fill(baseRead + "\nconfig.yaml\nsecond.yaml\nunsupported.txt");
  await approve.click();
  await click("仅生成候选");
  const file = name => warning.filter({hasText:name});
  const firstConfig = file("config.yaml"), secondConfig = file("second.yaml"), hard = file("unsupported.txt");
  await hard.waitFor();
  assert.equal(await warning.count(),3);
  assert.equal(await hard.getByRole("button",{name:"授权读取"}).count(),0);
  await hard.getByRole("button",{name:"移除",exact:true}).click();
  for (const choice of [firstConfig,secondConfig])
    await choice.getByRole("button",{name:"授权读取"}).click();
  assert(await approve.isEnabled());
  await writeFile(path.join(root, "second.yaml"), "password: NEVER_SHARE_THIS_CHANGED\n");
  await approve.click();
  await secondConfig.getByText(/文件或权限已变化/).waitFor();
  assert.equal(await firstConfig.locator("[data-choice=allow]").count(),1);
  assert.equal(await secondConfig.locator("[data-choice=allow]").count(),0);
  assert.equal(await hard.count(),0);
  assert(!await approve.isEnabled());
  assert.equal(fixture.state.requests.length,before);
  assert.equal(await readFile(path.join(root,"unsupported.txt"),"utf8"),"blocked\0fixture\n");
  await read(1).fill(baseRead);
  await warning.waitFor({state:"hidden"});
  console.log("PASS multiple file choices, hard block, changed-only authorization and retained decisions");
  const old = [];
  for (const n of [1, 2, 3, 4, 5]) {
    if (n > 1) await open(n);
    if (n === 2) await access(n).selectOption("write");
    if (n >= 4) await access(n).selectOption("read");
    if (n === 3) assert.equal(await access(n).inputValue(), "full");
    old[n] = await read(n).inputValue();
    await read(n).fill([old[n], n === 2 ? "Config.yaml" : "config.yaml"].filter(Boolean).join("\n"));
  }
  await approve.click();
  await click("仅生成候选");
  await warning.waitFor();
  assert.equal(await warning.getByRole("button", { name: /定位任务/ }).count(), 4);
  assert.equal(await row(3).count(), 0);
  assert.equal(await approve.isEnabled(), false);
  assert(!/NEVER_SHARE_THIS/.test(await p.locator("body").innerText()));
  const size = await p.evaluate(() => ({width:innerWidth,height:innerHeight}));
  for (const [width, height] of [[1920,1032],[1536,760],[1280,640],[1100,540],[900,600]]) {
    await p.setViewportSize({width, height});
    await p.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const overflow = await p.evaluate(() => {
      const selectors = ".scope-blocked,.scope-choice,.scope-buttons,.scope-batch,.scope-options,.continuation-info,.action-wrap,.run-actions";
      return [...document.querySelectorAll(selectors)].filter(el =>
        el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth+1).map(el => el.className);
    });
    assert.deepEqual(overflow, [], "no horizontal clipping at " + width);
    assert(await warning.locator(".scope-buttons").first().evaluate(el => {
      const viewport = el.closest(".continuation-info").getBoundingClientRect();
      const buttons = el.getBoundingClientRect();
      return buttons.top >= viewport.top - 1 && buttons.bottom <= viewport.bottom + 1;
    }), "the first pair of per-task controls is visible without scrolling at " + width);
    assert(await approve.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1));
    await p.locator(".action-wrap").screenshot({ path:path.join(shots, "protected-" + width + ".png"), animations:"disabled" });
  }
  await p.setViewportSize(size);
  const night = (await p.locator(".shell").getAttribute("data-mode")) === "dark";
  await click(night ? "切换到浅色" : "切换到深色");
  await p.locator(".action-wrap").screenshot({path:path.join(shots,"protected-theme.png"),animations:"disabled"});
  await click(night ? "切换到深色" : "切换到浅色");
  await click("全部授权");
  assert.equal(await warning.locator("[data-choice=allow]").count(),4);
  assert(await approve.isEnabled());
  await click("全部移除");
  for (const n of [1,2,4,5]) assert.equal(await read(n).inputValue(), old[n]);
  assert.equal(await read(3).inputValue(), "config.yaml");
  await row(1).getByRole("button",{ name:"授权读取" }).press("Enter");
  assert.equal(await row(1).getAttribute("data-choice"),"allow");
  assert.equal(await read(1).inputValue(), old[1] + "\nconfig.yaml");
  assert.equal(await warning.locator("[data-choice=remove]").count(),3);
  await row(2).getByRole("button",{ name:"已移除" }).press("Space");
  assert.equal(await read(2).inputValue(),old[2] + "\nConfig.yaml");
  assert.equal(await approve.isEnabled(),false);
  await row(2).getByRole("button",{ name:"移除" }).click();
  assert(await approve.isEnabled());
  assert.equal(await read(2).inputValue(), old[2]);
  assert.equal(await writes.inputValue(), original);
  await p.locator(".action-wrap").screenshot({ path:path.join(shots, "protected.png"), animations:"disabled" });
  assert.equal((await call("flow_status", { id: view.id })).status, "plan");
  assert.equal(fixture.state.requests.length, before);
  assert.equal(await readFile(path.join(root, "config.yaml"), "utf8"), localConfig);
  assert(!await p.evaluate(() => /NEVER_SHARE_THIS|readGrants|fileAccess/.test(JSON.stringify(localStorage))));
  assert(!fixture.state.leaked);
  console.log("PASS masked YAML focus, per-task read/write removal, undo, bulk, four mixed grants, keyboard, five widths, explicit approval required");
}
async function runDevelopment(spec, view) {
  const writable = view.cells.filter((c) => c.writes.length);
  console.log(
    "Authorized task graph",
    view.cells.map((c) => [c.stage, c.model, c.writes, c.after]),
  );
  assert.deepEqual(
    writable.flatMap((c) => c.writes).sort(),
    artifact ? [artifact] : ["src/add.mjs", "src/scale.mjs"],
  );
  if (!artifact) {
    assert.equal(writable.length, 2);
    assert.equal(new Set(writable.map((c) => c.model)).size, 2);
  }
  await snap("plan");
  if (fixture && !artifact && !sequenced) {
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
    await checkBlockedConfig(view);
  }
  await p.getByRole("button", { name: /批准并执行/ }).click();
  // This suite checks the explicit candidate-only path, including conflicts
  // before the first disk write. Live writes are covered by the delivery suite.
  if (spec.deliveryMode === "analyzeThenImplement") {
    await state("implementationApproval");
    await click("授权实施");
    await click("仅生成候选");
  } else if (spec.deliveryMode === "implement" && (!testScopeBlock || fullFile)) {
    await click("仅生成候选");
  }
  if (fixture && !artifact && !sequenced) {
    await state("working");
    await click("暂停派发");
    await state("paused");
    await pause(1300);
    assert.equal((await call("flow_status", { id: view.id })).status, "paused");
    await click("继续执行");
  }
  if (!artifact) {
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
  if (!artifact) {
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
    assert(!existsSync(path.join(root, artifact)));
    if (web) {
      assert.equal(spec.title, "HTML 网页制作");
      assert.equal(spec.test, "static");
      assert.equal(writable[0].model, 1);
      assert.equal(verified.cells.find((cell) => cell.stage === 4).model, 2);
      const diff = await call("flow_diff", { id: view.id, path: artifact });
      assert.match(diff.after, /<html\b/i);
      if (live) {
        assert.match(diff.after, /海风书屋/);
        assert.match(diff.after, /viewport/i);
      }
    }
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
  assert(!existsSync(path.join(root, artifact || "src")));
  await p.getByRole("button", { name: /验收并应用/ }).click();
  await click("确认写入");
  await state("done");
  const result = await call("flow_status", { id: view.id });
  if (deck) {
    const data = await readFile(path.join(root, "preview.pptx"));
    assert.equal(data.toString("utf8", 0, 2), "PK");
    console.log("Verified PPTX", data.length);
  } else if (web) {
    const html = await readFile(path.join(root, artifact), "utf8");
    assert.match(html, /<html\b/i);
    console.log("Verified HTML", html.length, "characters");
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
    if (!artifact && !sequenced) {
      assert.equal(fixture.state.peak, 2);
      const titles = (fullFile ? [1] : [1, 3]).map(n => view.cells[n-1].title).sort();
      assert.deepEqual(fixture.state.maskedReads.map(item=>item.title).sort(),titles);
      assert(fixture.state.maskedReads.every(item => item.masked && item.mode));
      assert(!fixture.state.leaked);
      console.log("PASS protected input received only by expected tasks", titles, fullFile ? "full" : "mixed");
      assert.equal(
        await readFile(path.join(root, "config.yaml"), "utf8"),
        localConfig,
      );
      await exerciseBoundaries(spec);
      assert.equal(fixture.state.peak, 4);
    }
    assert(!fixture.state.leaked);
  }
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
  if (fixture && ["--repair","--review","--pulse"].some(arg => process.argv.includes(arg))) {
    await exerciseRepairs(gateway.base);
  } else if (fixture && process.argv.includes("--modules")) {
    await exerciseModules(gateway.base);
  } else if (fixture && process.argv.includes("--brief")) {
    await exerciseBrief(gateway.base);
  } else if (fixture && process.argv.includes("--receipts")) {
    await exerciseReceipts(gateway.base);
  } else {
  // Configure this project's providers through the same UI used in a new profile.
  await click("配置供应商");
  const sources = p.locator(".agent-settings");
  await sources.locator("[data-client=direct]").click();
  assert.equal(
    await sources
      .locator(".channel-detail .model-choice[data-inpool=true]")
      .count(),
    0,
  );
  const targets =
    fixture && sequenced ? [...models, "mocktext/model-alpha"] : models;
  for (const m of targets)
    await sources.locator('.channel-detail .model-choice[data-model="' + m + '"] input').check();
  await sources
    .locator(".channel-detail .model-choice[data-inpool=true]")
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
    const soloBox = p.getByLabel("输入消息");
    await checkBreaks(soloBox);
    await soloBox.fill("确认单聊路由");
    await soloBox.press("Enter");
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
  await p.locator(".flow-choice." + template).click();
  await click("项目设置");
  await click("权限与测试");
  await p
    .locator(".access-choices button")
    .nth(artifact ? 1 : 2)
    .click();
  if (!artifact) {
    await click("添加模块规则");
    await p.getByLabel("模块路径 1").fill("private");
    await p.getByLabel("模块权限 1").selectOption("deny");
    await click("添加模块规则");
    await p.getByLabel("模块路径 2").fill("arithmetic.test.mjs");
    await p.getByLabel("测试方式").selectOption("node");
  }
  await click("阶段与调度");
  await p.getByLabel("同一账号并发").selectOption("2");
  if (sequenced) await p.getByLabel("成员执行顺序").selectOption("specialty");
  if (diagnostic)
    await p.getByLabel("固定模型 定位缺陷").selectOption(savedRoutes[1].id);
  if (web) {
    await p.getByLabel("固定模型 实现网页").selectOption(savedRoutes[0].id);
    await p.getByLabel("固定模型 交互审查").selectOption(savedRoutes[1].id);
  }
  await click("保存设置");
  if (sequenced) {
    // Explicitly supply a legacy group in this disposable profile. New
    // projects start in parallel mode and don't manufacture old groups.
    await p.evaluate(() => {
      const key="agentschat.projects.1";
      const projects=JSON.parse(localStorage.getItem(key));
      for (const m of projects[0].config.members) m.group="开发";
      localStorage.setItem(key,JSON.stringify(projects));
    });
    await p.reload();
    await p.locator(".start-page").waitFor();
    if (!(await p.locator(".project-aside").isVisible()))
      await click("切换模型池");
    const leadRow = p.locator(".project-seat").first();
    assert.equal(await leadRow.locator(".order-grip").count(), 0);
    assert.equal(await leadRow.locator(".lead-lock").count(), 1);
    assert(await p.locator(".seat-stack .order-grip").isDisabled());
    await p.locator(".project-seat button.seat-tag").click();
    assert.equal(
      await leadRow.getAttribute("data-order-item"),
      savedRoutes[1].id,
    );
    const cap = p.locator(".seat-access select").first();
    await cap.selectOption("read");
    await click("管理");
    const rows = p.locator(".member-stack > [data-order-item]");
    assert.equal(
      await rows.first().getAttribute("data-order-item"),
      savedRoutes[1].id,
    );
    assert.equal(
      await rows.first().locator("select").last().inputValue(),
      "read",
    );
    await click("取消");
    await cap.selectOption("full");
    if (await p.locator(".project-aside button.close").isVisible())
      await click("关闭");
    console.log("PASS WebView fixed lead, panel promotion and cap sync");
  }
  if (web) {
    await p.getByTitle("填入示例任务").click();
    const input = p.getByLabel("项目目标");
    const sample = await input.inputValue();
    assert.match(sample, /海风书屋/);
    await input.fill(
      sample +
        " 每阶段只安排一个任务。只写 index.html 这一个文件，内联样式和脚本，设置 viewport。提供三场活动，使用按钮筛选和原生 details 展开详情。不要加载远程资源，页面代码控制在 4500 字以内。",
    );
  } else await p.getByLabel("项目目标").fill(request);
  if (fixture && !artifact && !diagnostic) {
    // These scope and conflict tests edit the first two implementation tasks.
    await p.getByLabel("交付模式",{exact:true}).selectOption("implement");
  }
  await snap("setup");
  const priorRequests = fixture?.state.requests.length ?? 0;
  await click("生成计划");
  await state("plan");
  if (process.argv.includes("--layout")) {
    // A maximized WebView can expose a shorter client viewport than the
    // window frame. Keep the approval affordance inside that client viewport
    // at the same sizes used by desktop scaling and restored-window checks.
    const originalViewport = await p.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    for (const viewport of [
      { width: 1920, height: 1032 },
      { width: 1536, height: 760 },
      { width: 1280, height: 640 },
      { width: 1100, height: 540 },
    ]) {
      await p.setViewportSize(viewport);
      await p.evaluate(() => {
        for (const selector of [".project-scroll", ".action-wrap"]) {
          const node = document.querySelector(selector);
          if (node) node.scrollTop = node.scrollHeight;
        }
      });
      const bounds = await p.evaluate(() => {
        const button = [...document.querySelectorAll(".run-actions button")]
          .find((node) => node.textContent?.includes("批准并执行"));
        const actions = document.querySelector(".run-actions");
        const wrap = document.querySelector(".action-wrap");
        const box = (node) => node?.getBoundingClientRect();
        return {
          viewport: { width: innerWidth, height: innerHeight },
          button: box(button) && { top: box(button).top, bottom: box(button).bottom, height: box(button).height },
          actions: box(actions) && { top: box(actions).top, bottom: box(actions).bottom },
          wrap: box(wrap) && { top: box(wrap).top, bottom: box(wrap).bottom },
        };
      });
      assert(bounds.button && bounds.actions && bounds.wrap, "plan action controls must render");
      assert(bounds.button.bottom <= bounds.viewport.height + 1, `approval button clipped at ${JSON.stringify(bounds)}`);
      assert(bounds.actions.bottom <= bounds.viewport.height + 1, `action row clipped at ${JSON.stringify(bounds)}`);
      assert(bounds.wrap.bottom <= bounds.viewport.height + 1, `action area clipped at ${JSON.stringify(bounds)}`);
    }
    await p.setViewportSize(originalViewport);
    console.log("PASS plan approval controls stay inside maximized/scaled client viewports");
  }
  if (fixture) {
    assert.deepEqual(fixture.state.requests.slice(priorRequests).map(r=>r[0]),["plan"]);
  }
  const { spec, view } = await record();
  assert.equal(spec.permission, artifact ? "write" : "full");
  assert.equal(spec.members.length, 2);
  assert.deepEqual(
    spec.members.map((m) => m.route.model),
    sequenced ? [...models].reverse() : models,
  );
  if (sequenced) {
    assert.equal(spec.main, 1);
    assert.equal(spec.orderMode,"specialty");
    assert.equal(spec.stages.at(-1).pinned, 1);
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
  if (diagnostic) await diagnose(spec, view);
  else await runDevelopment(spec, view);
  if (process.argv.includes("--layout")) {
    const savedJob = (await record()).view;
    if (["done", "failed", "cancelled", "interrupted"].includes(savedJob.status)) {
      const states = await p.locator(".live-collaboration .live-chat-state").allTextContents();
      assert(!states.includes("进行中"), `terminal run must not leave active chat states: ${states.join("、")}`);
      const summary = savedJob.summary?.trim();
      if (summary) {
        const count = (await p.locator(".live-collaboration .rendered-markdown").allTextContents())
          .filter((text) => text.trim() === summary).length;
        assert(count <= 1, `terminal summary rendered more than once: ${count}`);
      }
      console.log("PASS terminal collaboration states and summary are synchronized");
    }
  }
  // The workflow picker now changes only the preference of the current room.
  // Historical task IDs, evidence, and author labels must remain unchanged.
  const afterDone = p.getByLabel("当前任务工作流");
  if (!(await afterDone.isVisible())) await p.getByLabel("切换模型池").click();
  const readRooms = () =>
    p.evaluate(() => JSON.parse(localStorage.getItem("agentschat.rooms.2")));
  const [finished] = await readRooms();
  assert.equal(finished.job.view.id, view.id);
  assert.equal(finished.job.view.status, "done");
  await afterDone.selectOption("game-test");
  await p.waitForFunction(() => JSON.parse(localStorage.getItem("agentschat.rooms.2"))[0].workflow.id==="game-test");
  await p.reload();
  await afterDone.waitFor();
  const [updatedRoom] = await readRooms();
  assert.equal(updatedRoom.id,finished.id);
  assert.equal(updatedRoom.workflow.id,"game-test");
  assert.equal(updatedRoom.job.spec.title,spec.title);
  assert.deepEqual(updatedRoom.job.view.cells,finished.job.view.cells);
  assert.deepEqual(updatedRoom.job.view.usage,finished.job.view.usage);
  assert.deepEqual(updatedRoom.job.view.tests,finished.job.view.tests);
  console.log("PASS same room changes workflow without mutating a finished run");
  if (fixture && sequenced) {
    // Recreate a 0.5.3 save in this disposable WebView profile only. The
    // second member was the lead and task identifiers used the old order.
    const rooms = await readRooms();
    const archived = rooms.find((r) => r.id === finished.id).job;
    const beforeLabels = await p
      .locator(".task-card summary .flex-text small")
      .allTextContents();
    assert.equal(beforeLabels.length, archived.view.cells.length);
    archived.spec.main = 2;
    archived.spec.members.reverse();
    for (const stage of archived.spec.stages)
      if (stage.pinned) stage.pinned = 3 - stage.pinned;
    for (const task of archived.view.cells) task.model = 3 - task.model;
    for (const file of archived.view.changes)
      if (file.author) file.author = 3 - file.author;
    await p.evaluate(
      (rooms) =>
        localStorage.setItem("agentschat.rooms.2", JSON.stringify(rooms)),
      rooms,
    );
    await p.reload();
    await afterDone.waitFor();
    const rows = p.locator(".project-seat");
    assert.equal(
      await rows.first().getAttribute("data-order-item"),
      archived.spec.members[1].route.id,
    );
    assert.match(await rows.first().locator(".seat-tag").innerText(), /主控/);
    assert((await rows.locator(".order-grip").count()) > 0, "completed run exposes editable defaults");
    assert.deepEqual(
      await p.locator(".task-card summary .flex-text small").allTextContents(),
      beforeLabels,
    );
    const afterReload = (await readRooms()).find(
      (r) => r.id === finished.id,
    ).job;
    assert.deepEqual(afterReload.spec, archived.spec);
    assert.deepEqual(afterReload.view.cells, archived.view.cells);
    assert.deepEqual(afterReload.view.changes, archived.view.changes);
    console.log(
      "PASS archived lead displayed first, assignment labels, snapshot, authors and original indices preserved",
    );
  }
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
