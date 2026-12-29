import assert from "node:assert/strict";
import {schedulingKey} from "../src/agents/projects/scheduling.ts";
import {initialConfig,presets,getSpec} from "../src/agents/projects/schema.ts";
import {direct} from "./sample-pool.mjs";
import {models} from "../src/agents/workbuddy.ts";
import {clientIds} from "../src/agents/engines.ts";
const leadText = [
 "已收到补充要求，接下来会按原目标继续核对资料。审核范围包括 `docs/notes` 中的源文件和近期更新，**全程只读，保留原始内容**。前五项的结果已经核实，接下来将**先复核第六项，再汇总独立审阅意见**。下面是具体分工和核对要求。",
 "",
 "---",
 "",
 "**一、核对附录与引用位置**",
 "",
 "1. **输入与范围**",
 "   - 继承已核实的内容，保留每项对应的来源。",
 "   - 核对附录中的编号，缺少的记录请单独标注。",
 "2. **输出要求**",
 "   - 每条发现都要附上来源、影响范围和建议。",
 "",
 "## 二、时间与记录",
 "",
 "| 编号 | 实验 | 复核结论 |",
 "| --- | --- | --- |",
 "| 01 | 样本 A | 保留现有记录 |",
 "| 02 | 样本 B | 请核对原始记录 |",
 "",
 "> 核对完成后汇总所有发现。请保留原始数据。",
 "",
 "```ts",
 'const records = "'+'example_'.repeat(26)+'";',
 "```",
 "",
 "附录结束标记。"
].join("\n");
const memberText = "# 《数据与表格核对建议》\n\n## 一、范围与证据边界\n\n本轮只读核对了 `report.md` 和 9 份配套表格。采用相同的统计口径，按编号、时间和来源逐项核对。**未更改项目文件**。\n\n"+("有两条记录缺少可追溯的测量数据，建议核对版本。".repeat(11));
function data(options={}) {
 const project={id:"layout-check",path:"C:/Fixture/SeaGlass",name:"海风样本",config:initialConfig(direct,"paper")};
 const workflow=presets.find(f=>f.id==="paper");
 const spec=getSpec(project,workflow,"核对合成材料的表格与引用，并整理审阅建议。",{},"mock-room");
 const lead=spec.members[0].label="主控 · 文档审阅";
 const member=spec.members[1].label="数据复核";
 const now=Date.now()-3000;
 const conversation=[
     {time:now-2500,role:"member",agent:member,model:direct[1].model,text:memberText},
     {time:now-2000,role:"user",text:"继续核对剩余的内容。"},
     {time:now,role:"assistant",agent:lead,model:direct[0].model,text:leadText},
 ];
 const cells=["核实范围","列出清单","核对接口","核对记录","核对表格","整理正文、符号与引用建议","核对建议与原始材料的一致性","汇总审阅报告及修改建议"].map((title,i)=>({
   title,taskId:"mock-"+i,model:i===7?1:2,stage:[1,2,2,3,3,4,5,6][i],state:i<5?"done":i===5?"failed":"pending",started:now-5000,ended:now-3000,note:"",attempt:i<6?1:0,output:"",actual:"",goal:title,accept:"来源明确",why:"整理说明",reads:[],writes:[],after:[],enabled:true,access:"read"
 }));
 const view={id:"fixture",projectId:project.id,roomId:"mock-room",status:"needsAction",rollbackCount:1,maxRollback:2,snapshotId:"fictional",version:3,round:1,stage:4,changes:[],tests:[],events:[{time:now-1000,text:"阶段报告已准备好。"}],fileCount:9,started:now-100000,ended:0,peak:2,calls:10,elapsedMs:99100,
   message:"阶段报告已生成，原请求回执未确认。",summary:"## 阶段交付报告\n\n完成了五项核对。\n\n"+Array.from({length:25},(_,i)=>"- 第 "+(i+1)+" 条核对依据。").join("\n"),
   failures:[{kind:"unknown",stage:4,tasks:["mock-5"],paths:[],evidenceId:"",snapshotId:"fictional",detail:"原请求未收到回执",owner:"用户",next:"核对原请求"}],
   resolutionActions:["continue"],cells,conversation,...options};
 const room={id:"mock-room",projectId:project.id,mode:"team",lead:"primary",slots:{},rows:[],workflow,job:{spec,view}};
 const second={...project,id:"sibling",name:"远山样本",path:"C:/Fixture/Mountain"};
 const others=Array.from({length:8},(_,i)=>({
   id:"room-"+i,title:"历史 "+i,projectId:project.id,mode:"team",lead:"primary",slots:{},workflow,
   rows:[{kind:"user",text:"历史消息 "+i,time:now-50000-i}],
 }));
 return {"agentschat.routes":direct,"agentschat.projects.1":[project,second],"agentschat.rooms.2":[room,...others],"agentschat.active-room.1":room.id};
}
async function prepare(p,options,frames=[]) {
 await p.addInitScript(({settings,models,ids,frames})=>{
   window.isTauri=true;
   if(!localStorage.getItem("fixture")) {
     for(const [k,v] of Object.entries(settings)) localStorage.setItem(k, JSON.stringify(v));
     localStorage.setItem("fixture","ok");
   }
   window.actions=[];
   window.unexpected=[];
   window.testFrames=frames;
   window.view=settings["agentschat.rooms.2"][0].job.view;
   window.__TAURI_INTERNALS__={async invoke(method,args){
      if (method==="available_agents") return Object.fromEntries(ids.map(k=>[k,true]));
      if(method==="inspect_agent")return {status:"authorized",version:"1.0"};
      if(method==="inspect_magpie")return {status:"online",base:"http://127.0.0.1:3425/v1",bindings:{},models};
      if(method==="credential_status")return {};
      if(method==="project_info") return {name:"新建样本",path:args.path};
      if(method==="flow_status") return window.view;
      if(method==="flow_live") return sessionStorage.getItem("noFrames") ? [] : window.testFrames;
      if(method==="flow_action"||method==="flow_resolve") {window.actions.push(args);throw Error("合成请求未发送，请重新选择");}
      if (/^flow_(plan|restore|start|append)|^run_agent/.test(method)) window.unexpected.push(method);
      throw Error("unavailable "+method);
   }};
 },{settings:data(options),models,ids:clientIds,frames});
}


const button=(parent,name)=>parent.getByRole("button",{name,exact:true});
const label=(parent,name)=>parent.getByLabel(name,{exact:true});
const read=(p,key)=>p.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
const getConfig=async (p,id="layout-check")=>(await read(p,"agentschat.projects.1")).find(project=>project.id===id).config;
async function clickable(locator) {
  // Don't let Playwright auto-scroll a hidden or obscured button into view.
  const visible=await locator.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth &&
      el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  });
  assert.ok(visible,"action is within the viewport and unobstructed");
}
async function checkWidth(p) {
  const overflow=await p.evaluate(()=>Array.from(document.querySelectorAll(
    ".shell, .board, .action-wrap, .run-actions, .live-chat-feed, .live-chat-body, .live-chat-body header, .live-chat-body .rendered-markdown, .sheet-content, .sheet-actions, .app-footer"
  )).filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+1)
    .map(e=>[e.className,e.clientWidth,e.scrollWidth]));
  assert.deepEqual(overflow,[]);
}

async function checkConversation(p,shots,width) {
  const board=p.locator(".board");
  const last=p.locator(".live-chat-message").last();
  const message=last.locator(".rendered-markdown");
  const toggle=last.locator(".live-chat-toggle");
  const bottom=button(p.locator(".run-actions"),"继续执行");
  await toggle.waitFor();
  await board.evaluate(e=>e.scrollTo({top:1e7,behavior:"instant"}));
  assert.ok(await board.evaluate(el=>el.scrollTop>el.clientHeight));
  assert.equal(await button(p,"继续执行").count(),1);
  await clickable(bottom);
  const typography=()=>message.evaluate(el=>{
    const first=el.firstElementChild;
    const style=getComputedStyle(first);
    return [first.tagName,style.fontSize,style.fontWeight,first.textContent];
  });
  assert.equal(await toggle.getAttribute("aria-controls"),await message.getAttribute("id"));
  const before=await typography();
  assert.deepEqual(before.slice(0,2),["P","14px"]);
  assert.ok(await message.locator("strong").count()>=1);
  assert.equal(await message.locator("table,pre").count(),0);
  assert.equal(await p.locator(".live-chat-message").first().locator("h1")
    .evaluate(e=>getComputedStyle(e).fontSize),"16px");
  await checkWidth(p);
  const shot=name=>p.screenshot({path:shots+"/preference-"+width+"-"+name+".png",animations:"disabled"});
  await shot("fold");
  await toggle.click();
  assert.deepEqual(await typography(),before);
  assert.equal(await message.locator("hr").count(),1);
  assert.equal(await message.locator("table").count(),1);
  assert.ok((await message.locator("pre").innerText()).includes("example_".repeat(26)));
  assert.match(await message.innerText(),/附录结束标记/);
  await checkWidth(p);
  await shot("expand");
  await toggle.click();
  await clickable(bottom);
  await bottom.click();
  const dialog=p.getByRole("dialog",{name:"继续执行 · 核对分工"});
  await dialog.waitFor();
  const back=button(dialog,"返回"), confirm=button(dialog,"确认继续执行");
  await clickable(back);
  await clickable(confirm);
  const a=await back.boundingBox(), b=await confirm.boundingBox();
  assert.ok(a.x+a.width<b.x && Math.abs(a.y+a.height/2-b.y-b.height/2)<1);
  assert.match(await dialog.innerText(),/原请求可能已执行或计费/);
  const task=label(dialog,"继续任务模型 6");
  assert.ok(await label(dialog,"继续任务模型 8").isDisabled());
  await task.selectOption("1");
  await checkWidth(p);
  await shot("continue");
  await back.click();
  assert.ok(await bottom.evaluate(e=>document.activeElement===e));
  for (const action of ["Escape","关闭窗口"]) {
    await bottom.click();
    assert.equal(await task.inputValue(),"2");
    if(action==="Escape") await p.keyboard.press("Escape");
    else await button(dialog,"关闭窗口").click();
    await dialog.waitFor({state:"hidden"});
  }
  assert.deepEqual(await p.evaluate(()=>window.actions),[]);
  await bottom.click();
  await task.selectOption("1");
  await confirm.click();
  await dialog.getByText(/合成请求未发送/).waitFor();
  const actions=await p.evaluate(()=>window.actions);
  assert.equal(actions.length,1);
  assert.deepEqual(actions[0],{id:"fixture",version:3,snapshotId:"fictional",
    action:"continue",taskIds:[],assignments:{"mock-5":1}});
  await back.click();
}
async function checkCenter(p,shots,width) {
  const gear=button(p.locator("nav footer"),"设置");
  const dialog=p.getByRole("dialog",{name:"设置",exact:true});
  const open=async()=>{await clickable(gear);await gear.click();await dialog.waitFor();};
  const next=name=>button(dialog,name).click();
  const field=name=>label(dialog,name);
  const limit=field("最大回退次数"), scope=field("应用范围");
  const save=button(dialog,"保存设置");
  const projectId="layout-check";
  const original=await getConfig(p);
  const oldJob=(await read(p,"agentschat.rooms.2")).find(room=>room.id==="mock-room").job;
  await open();
  assert.equal(await limit.inputValue(),"2");
  assert.equal(await scope.inputValue(),projectId);
  assert.match(await dialog.innerText(),/本轮回退 1 \/ 2/);
  await p.screenshot({path:shots+"/preferences-"+width+".png",animations:"disabled"});
  await checkWidth(p);
  for(const value of ["9","-1","1.5",""]) {
    await limit.fill(value);
    assert.ok(await save.isDisabled());
    assert.match(await dialog.getByRole("alert").innerText(),/最大回退次数/);
  }
  await limit.fill("0");
  assert.ok(await save.isEnabled());
  assert.match(await dialog.innerText(),/直接接管/);
  const auto=dialog.getByRole("checkbox",{name:/自动返工/});
  await auto.uncheck();
  assert.match(await dialog.innerText(),/主控接管已关闭/);
  await next("恢复默认");
  assert.ok(await auto.isChecked());
  assert.equal(await limit.inputValue(),"2");
  await limit.fill("8");
  await scope.selectOption("sibling");
  await next("继续编辑");
  assert.equal(await scope.inputValue(),projectId);
  assert.equal(await limit.inputValue(),"8");
  await scope.selectOption("sibling");
  await next("放弃更改并切换");
  assert.equal(await scope.inputValue(),"sibling");
  assert.equal(await limit.inputValue(),"2");
  await next("取消");
  assert.deepEqual(await getConfig(p),original);
  await open();
  await limit.fill("5");
  await field("项目并发上限").fill("4");
  await field("同一账号并发").selectOption("3");
  assert.equal(await field("自定义账号并发上限").inputValue(),"3");
  await field("成员执行顺序").selectOption("serial");
  await field("输入上下文 Token 上限").fill("0");
  assert.ok(await save.isDisabled());
  await field("输入上下文 Token 上限").fill("128000");
  await save.click();
  await dialog.waitFor({state:"hidden"});
  const stored=await getConfig(p);
  assert.deepEqual(stored,{...original,maxRollback:5,parallel:4,accountLimit:3,
    orderMode:"serial",moduleMode:false,contextTokenLimit:128000});
  assert.equal((await getConfig(p,"sibling")).maxRollback,2);
  assert.deepEqual((await read(p,"agentschat.rooms.2")).find(room=>room.id==="mock-room").job.spec,oldJob.spec);
  assert.deepEqual(await p.evaluate(()=>window.unexpected),[]);
  await p.reload();
  await open();
  assert.equal(await limit.inputValue(),"5");
  assert.match(await dialog.innerText(),/本轮回退 1 \/ 2/);
  await next("项目与模型");
  for(const link of ["阶段与调度","模型池与主控","权限与测试","项目基本设置"]) {
    await next(link);
    await dialog.waitFor({state:"hidden"});
    if(link==="阶段与调度") assert.equal(await label(p,"最大回退次数").inputValue(),"5");
    await p.keyboard.press("Escape");
    await dialog.waitFor();
  }
  await next("工作流");
  await next("通用协作");
  await label(p,"工作流名称").waitFor();
  await button(p.getByRole("dialog"),"取消").click();
  await next("工作流排序");
  await dialog.waitFor({state:"hidden"});
  await p.getByRole("dialog").waitFor();
  await p.keyboard.press("Escape");
  await p.getByRole("dialog").waitFor({state:"hidden"});
  await open();
  await next("更多设置");
  for(const name of ["心跳与输出","外观与配色","配置供应商与客户端"]) {
    await next(name);
    await dialog.waitFor({state:"hidden"});
    await p.getByRole("dialog").waitFor();
    if(name==="心跳与输出") assert.equal(await label(p,"心跳检查间隔").inputValue(),"10");
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({state:"hidden"});
    await open();await next("更多设置");
  }
  await next("界面与列表");
  if(width===1440) {
    await field("左侧栏宽度").fill("420");
    await field("模型池宽度").fill("520");
    await save.click();
    await p.setViewportSize({width:820,height:540});
    await checkWidth(p);
    await clickable(gear);
    assert.ok((await p.locator(".board").boundingBox()).width>=320);
    await clickable(button(p.locator(".run-actions"),"继续执行"));
    await p.setViewportSize({width,height:900});
    assert.equal((await p.locator("nav").first().boundingBox()).width,420);
    assert.equal((await p.locator(".project-aside").boundingBox()).width,520);
    await open();
    await next("界面与列表");
  }
  await field("每次显示的会话数").fill("0");
  assert.ok(await save.isDisabled());
  await field("每次显示的会话数").fill("3");
  await field("长答复预览行数").fill("2");
  await field("左侧栏宽度").fill("180");
  await field("模型池宽度").fill("260");
  await save.click();
  await p.reload();
  const folder=p.locator(".project-folder").first();
  await folder.waitFor();
  assert.equal(await folder.locator(".project-room").count(),3);
  await folder.locator(".project-show-more").click();
  assert.equal(await folder.locator(".project-room").count(),6);
  await folder.locator(".fold").click();
  await folder.locator(".fold").click();
  assert.equal(await folder.locator(".project-room").count(),3);
  assert.equal(await p.locator(".reply-preview").last().evaluate(e=>getComputedStyle(e).webkitLineClamp),"2");
  assert.equal((await p.locator("nav").first().boundingBox()).width,180);
  await checkWidth(p);
  await open();
  await scope.selectOption("");
  assert.equal(await limit.inputValue(),"2");
  await limit.fill("0");
  await save.click();
  await dialog.waitFor({state:"hidden"});
  assert.equal((await read(p,schedulingKey)).maxRollback,0);
  assert.deepEqual(await getConfig(p),stored);
  await button(p.locator("nav"),"打开项目").click();
  await label(p,"项目路径").fill("C:/Fixture/New");
  await button(p.getByRole("dialog"),"打开项目").click();
  await p.locator(".start-page").waitFor();
  const projects=await read(p,"agentschat.projects.1");
  const created=projects.find(project=>project.path==="C:/Fixture/New");
  assert.equal(created.config.maxRollback,0);
  assert.equal(created.config.permission,"read");
  assert.deepEqual(await getConfig(p),stored);
  assert.equal((await getConfig(p,"sibling")).maxRollback,2);
  assert.deepEqual(await p.evaluate(()=>[window.actions,window.unexpected]),[[],[]]);
}

async function checkTaskOutput(browser,origin,shots) {
  const p=await browser.newPage({viewport:{width:1440,height:950}});
  p.setDefaultTimeout(6000);
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  const now=Date.now()-5000;
  const result="最新结论标识\n\n"+Array.from({length:48},(_,i)=>(i+1)+". 检查结论，依据和适用范围。").join("\n")+"\n\n报告末尾标识";
  const reply=(attempt,text)=>({attempt,time:now+attempt,kind:"reply",text,model:"fixture",
    evidence:{evidenceId:"evidence-"+attempt,snapshotId:"one-snapshot"},accepted:true});
  const latest=reply(4,result);
  const wideTable=["第一轮答复","",...["字段","---","样本"].map(v=>Array(12).fill(v).join("|"))].join("\n");
  const responses=[reply(1,wideTable),reply(2,"第二轮答复"),
    {kind:"runtime",attempt:3,time:now+3,text:"请求中途停止"},
    {kind:"read",attempt:4,time:now+4,text:"补读了指定资料"},latest];
  const cells=data()["agentschat.rooms.2"][0].job.view.cells;
  const cell=cells[3];
  Object.assign(cell,{attempt:4,started:now,ended:now+800,output:result,
    evidence:latest.evidence,responses,gaps:["缺少一份独立记录"]});
  const frame={slot:4,mode:"finished",started:now+1,chars:result.length,revision:11,round:5,
    text:JSON.stringify({summary:result,tests:["额外检查标识"]}),summary:"本次公开进度",steps:[[now+100,"已核对"]],
    clipped:false,checked:now+5,checks:1,activity:now+700,outputAt:now+780};
  try {
    await p.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
    await prepare(p,{cells},[frame]);
    await p.goto(origin);
    const card=p.locator('.task-card[data-task="3"]');
    const output=card.locator(".task-live .live-content-body");
    const history=card.locator(".agent-response-history");
    const open=async()=>{
      await p.locator(".run-tabs button").first().click();
      await card.locator(":scope > summary").click();
      await output.waitFor();
      await card.evaluate(el=>el.scrollIntoView({block:"start"}));
    };
    await open();
    await card.locator('.task-live[data-mode="finished"]').waitFor();
    assert.equal(await output.count(),1);
    assert.ok(await output.evaluate(e=>e.scrollHeight>e.clientHeight && getComputedStyle(e).overflowY==="auto"));
    const list=output.locator("ol");
    assert.equal(await list.locator("li").count(),48);
    assert.ok(await list.evaluate(e=>getComputedStyle(e).listStyleType!=="none" &&
      e.scrollHeight<=e.clientHeight+1),"the report keeps numbering and only its outer pane scrolls");
    const body=await output.innerText();
    assert.match(body,/最新结论标识[\s\S]+报告末尾标识[\s\S]+额外检查标识/);
    assert.equal((await card.innerText()).split("最新结论标识").length-1,1);
    assert.equal(await card.locator(".task-output,.task-raw-output").count(),0);
    const previous=history.locator(":scope > details");
    assert.equal(await previous.count(),2);
    assert.equal(await history.locator(".rendered-markdown").count(),0,"hidden historical reports are not parsed");
    assert.match(await previous.first().innerText(),/第二轮答复/);
    assert.doesNotMatch(await history.textContent(),/最新结论标识|请求中途停止|补读了指定资料/);
    await output.focus();
    await output.press("Home");
    await p.waitForFunction(()=>document.querySelector('.task-card[data-task="3"] .live-content-body').scrollTop===0);
    await p.screenshot({path:shots+"/preferences-latest.png",animations:"disabled"});
    await button(card,"回到最新").click();
    assert.ok(await output.evaluate(e=>e.scrollTop+e.clientHeight>=e.scrollHeight-2));
    await button(card,"执行记录").click();
    const log=card.locator(".task-execution-log");
    assert.match(await log.innerText(),/请求中途停止[\s\S]+补读了指定资料/);
    await button(card,"执行记录").click();
    await p.evaluate(()=>Object.defineProperty(navigator,"clipboard",{
      configurable:true,value:{writeText:async value=>{window.copied=value;}},
    }));
    await button(card.locator(".live-foot"),"复制原文").click();
    assert.equal(await p.evaluate(()=>window.copied),result);
    await p.setViewportSize({width:820,height:620});
    await previous.first().locator("summary").press("Enter");
    assert.equal(await previous.first().locator(".rendered-markdown").innerText(),"第二轮答复");
    await button(previous.first(),"复制原文").click();
    assert.equal(await p.evaluate(()=>window.copied),"第二轮答复");
    await checkWidth(p);
    await p.screenshot({path:shots+"/preferences-history.png",animations:"disabled"});
    await previous.last().locator("summary").click();
    const table=previous.last().locator("table");
    assert.equal(await table.locator("th").count(),12);
    assert.ok(await table.evaluate(e=>{
      e.scrollLeft=e.scrollWidth;
      return e.scrollLeft>0 && e.closest(".board").scrollWidth<=e.closest(".board").clientWidth+1;
    }),"wide historical tables scroll inside the reply");
    await checkWidth(p);
    const saved=await read(p,"agentschat.rooms.2");
    assert.deepEqual(saved.find(r=>r.id==="mock-room").job.view.cells[3].responses,responses);
    await p.evaluate(()=>sessionStorage.setItem("noFrames","1"));
    await p.reload();
    await open();
    assert.equal(await card.locator(".saved-task-output").count(),1);
    assert.match(await output.innerText(),/最新结论标识[\s\S]+报告末尾标识/);
    assert.equal(await previous.count(),2);
    assert.doesNotMatch(await history.textContent(),/最新结论标识/);
    await card.locator(".saved-task-output .task-execution-log > summary").click();
    assert.equal(await card.locator(".task-log-events > details").count(),2);
    await checkWidth(p);
    assert.deepEqual(await p.evaluate(()=>[window.actions,window.unexpected]),[[],[]]);
    assert.deepEqual(errors,[]);
    console.log("PASS scrollable latest result, history-only list, execution log, copy and reload without live frames");
  } catch(error) {
    await p.screenshot({path:shots+"/preferences-history-failed.png"});
    throw error;
  } finally {
    await p.close();
  }
}

async function checkWorkingReplies(browser,origin,shots) {
  const p=await browser.newPage({viewport:{width:1440,height:1080}});
  p.setDefaultTimeout(7000);
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  try {
    await p.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
    const cells=data()["agentschat.rooms.2"][0].job.view.cells;
    const now=Date.now();
    const responses=["第一版内容","第二版内容","回复被截断"].map((text,i)=>({
      kind:i===2?"runtime":"reply",attempt:i+1,time:now-4000+i*1000,text,model:"样本成员",
    }));
    Object.assign(cells[3],{state:"busy",attempt:4,started:now,ended:0,output:"",responses});
    const frame={mode:"cli",slot:4,round:4,revision:1,text:"",summary:"",started:now+1,activity:now+1,
      checked:now+1,checks:1,chars:0,steps:[],clipped:false,outputAt:0,
      progress:{phase:"merge",index:7,total:7,since:now+1,level:1}};
    await prepare(p,{status:"working",resolutionActions:[],cells},[frame]);
    await p.goto(origin);
    const card=p.locator('.task-card[data-task="3"]');
    const history=card.locator(".agent-response-history");
    await card.locator(":scope > summary").click();
    await card.getByText("7 段已核对，正在汇总",{exact:true}).waitFor();
    assert.doesNotMatch(await card.locator(".task-live").innerText(),/第一版内容|第二版内容/);
    assert.match(await history.innerText(),/第二版内容[\s\S]+第一版内容/);
    assert.doesNotMatch(await history.textContent(),/回复被截断/);
    const second=history.locator("details").first();
    await second.locator("summary").click();
    await second.locator(".rendered-markdown").waitFor();
    await card.evaluate(el=>el.scrollIntoView({block:"center"}));
    await p.screenshot({path:shots+"/preferences-working-history.png",animations:"disabled"});
    await p.evaluate(()=>{
      const cell=window.view.cells[3];
      const text="第四轮最新结论，中间完整保留，答复结束。";
      const evidence={evidenceId:"final",snapshotId:"test-snapshot"};
      Object.assign(cell,{output:text,state:"done",evidence,ended:Date.now()});
      cell.responses.push({kind:"reply",attempt:4,text,evidence,model:"样本成员",time:cell.ended});
      window.view.version++;
      Object.assign(window.testFrames[0],{mode:"finished",revision:2,progress:undefined,summary:text,
        clipped:true,text:"第四轮最新结论…答复结束。",steps:[[cell.ended,"已核对"]]});
    });
    const out=card.locator(".live-content-body");
    await out.getByText(/中间完整保留/).waitFor();
    await card.locator('.task-live[data-mode="finished"]').waitFor();
    assert.equal((await card.innerText()).split("第四轮最新结论").length-1,1);
    assert.equal(await card.locator(".live-abstract").count(),0);
    assert.equal(await history.locator(":scope > details").count(),2);
    assert.equal(await second.locator(".rendered-markdown").innerText(),"第二版内容");
    assert.doesNotMatch(await history.textContent(),/回复被截断|第四轮最新结论/);
    await card.evaluate(el=>el.scrollIntoView({block:"center"}));
    await p.screenshot({path:shots+"/preferences-complete-history.png",animations:"disabled"});
    await button(card,"执行记录").click();
    assert.match(await card.locator(".task-log-events").innerText(),/回复被截断/);
    assert.deepEqual(await p.evaluate(()=>[window.actions,window.unexpected]),[[],[]]);
    assert.deepEqual(errors,[]);
    console.log("PASS fourth attempt from 7-segment merge to complete saved output while reading earlier revisions");
  } catch(error) {
    await p.screenshot({path:shots+"/preferences-working-failed.png"});
    throw error;
  } finally { await p.close(); }
}

export async function verifyProjectPreferences(browser,origin,shots) {
  await checkTaskOutput(browser,origin,shots);
  await checkWorkingReplies(browser,origin,shots);
  for(const width of [1440,820]) {
    const p=await browser.newPage({viewport:{width,height:width===820?620:900}});
    const errors=[];
    p.on("pageerror",e=>errors.push(String(e)));
    p.setDefaultTimeout(6000);
    try {
      await p.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
      await prepare(p);
      await p.goto(origin);
      await p.evaluate(()=>document.fonts.ready);
      await checkConversation(p,shots,width);
      await checkCenter(p,shots,width);
      assert.deepEqual(errors,[]);
      console.log("PASS",width,"Markdown preview, fixed continue action, confirmation, project/default isolation, persisted preferences");
    } catch(error) {
      await p.screenshot({path:shots+"/preferences-failed.png"});
      console.error(errors);
      throw error;
    } finally {
      await p.close();
    }
  }
  for (const status of ["working","needsAction"]) {
    const p=await browser.newPage({viewport:{width:1100,height:700}});
    try {
      await p.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
      await prepare(p,{status,resolutionActions:[]});
      await p.goto(origin);
      await p.locator(".run-actions").waitFor();
      assert.equal(await button(p,"继续执行").count(),0,"respect engine recovery actions");
      await button(p.locator("nav footer"),"设置").click();
      await label(p,"最大回退次数").fill("7");
      await button(p,"保存设置").click();
      assert.equal((await getConfig(p)).maxRollback,7);
      const job=(await read(p,"agentschat.rooms.2")).find(r=>r.id==="mock-room").job;
      assert.equal(job.spec.maxRollback,2);
      assert.equal(job.view.status,status);
      assert.deepEqual(await p.evaluate(()=>[window.actions,window.unexpected]),[[],[]]);
    } finally {
      await p.close();
    }
  }
  console.log("PASS no unauthorized continue action or active task mutation");
}
