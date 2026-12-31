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
async function prepare(p,options,frames=[],conditional=false) {
 const settings=data(options);
 if(conditional) {
   const room=settings["agentschat.rooms.2"][0];
   room.jobHistory=[{spec:room.job.spec,view:{...room.job.view,id:"prior-run",status:"done",ended:Date.now(),
     cells:[],agentContext:{},conversation:[{time:1,role:"user",text:"上一轮完整标记"}]}}];
 }
 await p.addInitScript(({settings,models,ids,frames,conditional})=>{
   window.isTauri=true;
   if(!localStorage.getItem("fixture")) {
     for(const [k,v] of Object.entries(settings)) localStorage.setItem(k, JSON.stringify(v));
     localStorage.setItem("fixture","ok");
   }
   window.actions=[];
   window.unexpected=[];
   window.testFrames=frames;
   window.view=settings["agentschat.rooms.2"][0].job.view;
   if(conditional) {
     window.view=JSON.parse(localStorage.getItem("agentschat.rooms.2"))[0].job.view;
     window.revision=1;
     window.noChanges=0;
     window.roomWrites=0;
     const write=Storage.prototype.setItem;
     Storage.prototype.setItem=function(k,v) {
       if(k==="agentschat.rooms.2")window.roomWrites++;
       return write.call(this,k,v);
     };
     Object.defineProperty(navigator,"clipboard",{value:{writeText:async s=>{window.copiedText=s;}}});
   }
   window.__TAURI_INTERNALS__={async invoke(method,args){
      if(conditional && method==="flow_status" && args.known!==undefined) {
        const cursor=window.view.id+":"+window.revision;
        if(args.known===cursor){window.noChanges++;return null}
        return {cursor,view:structuredClone(window.view)};
      }
      if(conditional && method==="flow_live")return sessionStorage.getItem("noFrames")?[]:
        structuredClone(window.testFrames.filter(f=>(args.known[f.slot]||0)<f.revision));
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
 },{settings,models,ids:clientIds,frames,conditional});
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
    // The history body mounts in response to the asynchronous details toggle.
    await table.waitFor();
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

async function checkResolutionLayout(browser,origin,shots,width) {
  const p=await browser.newPage({viewport:{width,height:width===820?650:1080}});
  const errors=[];
  p.on("pageerror",e=>errors.push(String(e)));
  p.setDefaultTimeout(5500);
  try {
    await p.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
    const {cells,failures}=data()["agentschat.rooms.2"][0].job.view;
    const paths=[["README.md"],["src/文字/"+"long_".repeat(28)+"layout.css","src/theme.css"],
      Array.from({length:8},(_,n)=>"src/screens/合成页面"+n+"/actions.css")];
    paths.forEach((writes,i)=>Object.assign(cells[2+i],{writes,access:"write"}));
    const gap="没有运行时截图与对比度记录";
    Object.assign(cells[5],{state:"unverified",review:{
      decision:"escalate",blocker:"clarify",unverified:[gap],independent:true,paths:[],evidenceRefs:[]
    },responses:[{kind:"reply",time:Date.now(),attempt:1,accepted:false,text:"仅静态检查通过，待补充运行证据。"}]});
    const fixed=width===820;
    await prepare(p,{cells,canWriteHeld:true,conversation:[],
      changes:paths.flat().map(path=>({path,author:2,nature:"modify",bytes:64})),
      failures:[{...failures[0],kind:"clarify",tasks:fixed?["mock-2"]:[],detail:gap,next:"核对验收范围"}],
      resolutionActions:["repair","takeover"]});
    await p.goto(origin);
    await p.evaluate(()=>document.fonts.ready);
    const panel=p.locator(".resolution-panel");
    const footer=p.locator(".run-actions");
    const locate=button(footer,"查看待处理"), authorize=button(footer,"授权实施");
    await locate.waitFor();
    await p.locator(".board").evaluate(e=>e.scrollTo({top:1e7,behavior:"instant"}));
    await clickable(locate);
    await clickable(authorize);
    await locate.click();
    assert.ok(await panel.evaluate(el=>document.activeElement===el));
    assert.match(await panel.locator(".review-gaps").innerText(),/没有运行时截图/);
    const rows=panel.locator(".resolution-writer");
    for(const action of ["授权主控代写","请原作者修订"]) {
      await button(panel,action).click();
      assert.equal(await authorize.count(),0,"Only the selected resolution may be confirmed");
      assert.equal(await rows.count(),3);
      assert.deepEqual(await rows.getByRole("checkbox").evaluateAll(boxes=>boxes.map(e=>[e.checked,e.disabled])),
        [[fixed,fixed],[false,false],[false,false]]);
      const confirm=button(panel,"确认"+action);
      assert.equal(await confirm.isEnabled(),fixed);
      const positions=await rows.evaluateAll(rows=>rows.map(row=>{
        const box=row.querySelector("input").getBoundingClientRect();
        const title=row.querySelector("strong").getBoundingClientRect();
        const path=row.querySelector("small.resolution-paths").getBoundingClientRect();
        return {x:box.left,width:box.width,gap:title.left-box.right,dy:Math.abs(title.top-box.top),
          aligned:Math.abs(path.left-title.left),overflow:row.scrollWidth-row.clientWidth};
      }));
      assert.ok(positions.every(r=>Math.abs(r.x-positions[0].x)<1 && r.width>=13 && r.width<=20 &&
        r.gap>=4 && r.gap<=14 && r.dy<=5 && r.aligned<1 && r.overflow<=1),JSON.stringify(positions));
      await rows.nth(1).locator(".resolution-paths").click();
      assert.ok(await confirm.isEnabled());
      assert.ok(await rows.nth(1).getByRole("checkbox").isChecked());
      await checkWidth(p);
      if(action==="授权主控代写") {
        await panel.locator(".resolution-writers").evaluate(e=>e.scrollIntoView({block:"center",behavior:"instant"}));
        await p.screenshot({path:shots+"/resolution-"+width+".png",animations:"disabled"});
      }
      await button(panel,"返回").click();
    }
    await authorize.click();
    const confirm=button(p,"确认写入待核验文件");
    await confirm.waitFor();
    await clickable(confirm);
    await checkWidth(p);
    assert.ok(!await button(p,"确认验收").count());
    const files = await p.locator(".delivery-files li").evaluateAll(rows => rows.map(row => {
      const [label, path] = [...row.children].map(el=>el.getBoundingClientRect());
      const text=document.createRange();
      text.selectNodeContents(row.lastElementChild);
      const lines=[...text.getClientRects()];
      return { x:path.left, gap:path.left-label.right, wraps:lines.some(r=>r.top>lines[0].top+5),
        aligned:lines.every(r=>r.left>=path.left-1), overflow:row.scrollWidth-row.clientWidth };
    }));
    assert.ok(files.length>1 && files.some(f=>f.wraps),JSON.stringify(files));
    assert.ok(files.every(f=>Math.abs(f.x-files[0].x)<1 && f.gap>=6 && f.aligned && f.overflow<=1),JSON.stringify(files));
    await p.screenshot({path:shots+"/held-implementation-"+width+".png",animations:"disabled"});
    await button(p,"返回检查").click();
    assert.deepEqual(await p.evaluate(()=>[...window.actions,...window.unexpected]),[]);
    await authorize.click();
    await confirm.evaluate(el=>{ el.click(); el.click(); });
    assert.deepEqual(await p.evaluate(()=>window.actions.map(a=>a.action)),["preview_write"]);
    assert.deepEqual(errors,[]);
    console.log("PASS",width,"blocked review reason, aligned task checkboxes, isolated selection and unaccepted write confirmation");
  } catch(error) {
    await p.screenshot({path:shots+"/resolution-failed-"+width+".png"});
    console.error(errors);
    throw error;
  } finally { await p.close(); }
}

// Exercise the same live transport while changing tabs, folding, copying,
// reloading, and completing a task at an unchanged plan version.
export async function checkLazyOutput(browser,origin,shots) {
  const p=await browser.newPage({viewport:{width:1440,height:900}});
  p.setDefaultTimeout(8000);
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  try {
    await p.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
    const now=Date.now();
    const cells=data()["agentschat.rooms.2"][0].job.view.cells;
    cells.forEach((cell,i)=>Object.assign(cell,{state:i<2?"busy":"done",started:now-3000,
      ended:i<2?0:now-1000,output:i<2?"":"已保存答复 "+i}));
    const raw=JSON.stringify({summary:"保留摘要",edits:[{file:"fixture.css",replace:"原始内容".repeat(300)}]});
    const agentContext={item:[
      {time:now-15,role:"user",text:"前置要求",agent:"成员",model:"local"},
      {time:now-12,role:"assistant",text:raw,agent:"成员",model:"local"},
    ]};
    const conversation=Array.from({length:45},(_,i)=>({
      time:now-2000+i,role:i%2?"user":"assistant",text:"对话记录 "+i+" 号。",
    }));
    const events=Array.from({length:137},(_,i)=>({text:"调度事件 "+i,time:now-2000+i}));
    const frames=[1,2].map(slot=>({slot,mode:"cli",revision:1,round:1,started:now,
      activity:now,checked:now,outputAt:now,checks:1,steps:[],chars:11,summary:"",clipped:false,
      text:slot===1?"甲任务的第一个预览":"乙任务内容不变"}));
    await prepare(p,{status:"working",activeSince:now,cells,agentContext,events,conversation,summary:"",
      failures:[],resolutionActions:[]},frames,true);
    await p.goto(origin);
    const board=p.locator(".board");
    const active=board.locator('.task-card[data-task="0"]');
    const sibling=board.locator('.task-card[data-task="1"]');
    const memory=board.locator(".agent-context-item").first();
    const old=board.locator(".historical-round");
    const messages=board.locator(":scope > .live-collaboration .live-chat-message");
    await p.waitForFunction(()=>window.noChanges>=1);
    assert.equal(await board.locator(".task-card .task-body,.historical-round-body,.agent-memory-turn").count(),0);
    // Rounded dashed panels caused a long first frame on WebView2 when
    // scrolling to history. Check the rendered style, not machine timings.
    for (const panel of [".historical-rounds", ".agent-context-panel"]) {
      const costly = await board.locator(panel).evaluate(element => {
        const css = getComputedStyle(element);
        return css.borderTopStyle === "dashed" && parseFloat(css.borderTopLeftRadius) > 0;
      });
      assert.equal(costly, false, panel);
    }
    assert.equal(await active.locator(".output-hint").count(),1);
    assert.ok(await messages.count()>=conversation.length);
    await old.locator(":scope > summary").press("Enter");
    await old.getByText("上一轮完整标记",{exact:true}).waitFor();
    await old.locator(":scope > summary").press("Space");
    await old.locator(".historical-round-body").waitFor({state:"detached"});
    await memory.locator(":scope > summary").click();
    await memory.getByText(/保留摘要/).waitFor();
    const original=memory.locator(".raw-agent-response");
    assert.equal(await original.locator(".rendered-markdown").count(),0);
    await original.locator("summary").click();
    await original.locator(".compact-copy").click();
    assert.equal(await p.evaluate(()=>window.copiedText),raw);
    await memory.locator(":scope > summary").click();
    await memory.locator(".agent-memory-turn").first().waitFor({state:"detached"});
    await p.evaluate(()=>{
      const frame=window.testFrames[0];
      Object.assign(frame,{text:"甲任务在折叠期间新增的预览",chars:23,revision:2});
    });
    await active.locator(".output-hint").filter({hasText:"23 字"}).waitFor();
    await active.locator(":scope > summary").click();
    await active.getByText("甲任务在折叠期间新增的预览").waitFor();
    await sibling.locator(":scope > summary").click();
    await sibling.getByText("乙任务内容不变").waitFor();
    const before=await p.evaluate(()=>{
      const other=document.querySelector('.task-card[data-task="1"] .live-content-body');
      window.otherBody=other;
      window.unrelatedEdits=0;
      new MutationObserver(()=>window.unrelatedEdits++).observe(other,{subtree:true,childList:true,characterData:true});
      const at=document.querySelector("[data-elapsed-ms]").dataset.elapsedMs;
      Object.assign(window.testFrames[0],{revision:3,text:"甲任务第三次预览"});
      return {at,writes:window.roomWrites};
    });
    await active.getByText("甲任务第三次预览").waitFor();
    await p.waitForFunction(at=>document.querySelector("[data-elapsed-ms]").dataset.elapsedMs!==at,before.at);
    assert.deepEqual(await p.evaluate(()=>[window.otherBody.isConnected,window.unrelatedEdits,window.roomWrites]),
      [true,0,before.writes]);
    await board.locator(".run-tabs button").nth(2).click();
    await board.getByText("调度事件 136",{exact:true}).scrollIntoViewIfNeeded();
    assert.equal(await board.locator(".trace .trace-event").count(),137);
    await board.locator(".run-tabs button").first().click();
    const draft="合成草稿，保留勿发";
    const box=p.locator(".continuation-box textarea").last();
    await box.fill(draft);
    const final="甲的完整终稿\n\n**保留末尾**";
    await p.evaluate(text=>{
      const cell=window.view.cells[0];
      Object.assign(cell,{state:"done",output:text,ended:Date.now(),
        responses:[{kind:"reply",model:"成员",text,attempt:1,time:Date.now()}]});
      Object.assign(window.testFrames[0],{revision:4,mode:"finished",text:"甲的…",clipped:true});
      window.view.events.push({time:Date.now(),text:"完成同版本更新"});
      window.revision++;
    },final);
    await active.locator(".state.done").waitFor();
    await active.locator(":scope > summary").click();
    await active.locator(".live-content-body strong").filter({hasText:"保留末尾"}).waitFor();
    assert.equal(await active.locator(".live-content-body").count(),1);
    await active.locator(".copy-task-result").click();
    assert.equal(await p.evaluate(()=>window.copiedText),final);
    assert.equal(await box.inputValue(),draft);
    const saved=(await read(p,"agentschat.rooms.2"))[0];
    assert.equal(saved.job.view.events.length,138);
    assert.equal(saved.job.view.cells[0].output,final);
    assert.equal(saved.job.view.cells[0].responses.length,1);
    assert.deepEqual(saved.job.view.agentContext,agentContext);
    assert.deepEqual(saved.job.view.conversation,conversation);
    assert.equal(saved.jobHistory[0].view.conversation[0].text,"上一轮完整标记");
    assert.deepEqual(await p.evaluate(()=>window.unexpected),[]);
    await p.evaluate(()=>sessionStorage.setItem("noFrames","1"));
    await p.reload();
    await active.locator(".state.done").waitFor();
    await active.locator(":scope > summary").click();
    await active.locator(".saved-task-output strong").filter({hasText:"保留末尾"}).waitFor();
    assert.equal(await box.inputValue(),draft);
    assert.deepEqual(await p.evaluate(()=>window.unexpected),[]);
    assert.deepEqual(errors,[]);
    console.log("PASS conditional polls, lazy history, original text copy, independent live cards, 137 events, full result and draft across reload");
  } catch (error) {
    await p.screenshot({path:shots+"/lazy-output-error.png",animations:"disabled"}).catch(()=>{});
    throw error;
  } finally {await p.close()}
}

// Host status and live frames are polled independently. A completed result
// may replace an outdated live frame before its final frame becomes visible.
export async function checkReadingPosition(browser, origin) {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  p.setDefaultTimeout(6500);
  try {
    await p.route("**/*", r => r.request().url().startsWith(origin + "/") ? r.continue() : r.abort());
    const now = Date.now();
    const cells = data()["agentschat.rooms.2"][0].job.view.cells;
    cells.forEach((c,i) => Object.assign(c, { state: i < 3 ? "busy" : "pending", started: now - 2000, ended: 0 }));
    const body = Array.from({length: 202}, (_,i) => "第 " + (i+1) + " 条合成记录，继续定期核对。").join("\n");
    const final = body + "\n\n最终记录";
    const frames = [1,2,3].map(slot => ({ slot, mode: "cli", revision: 1, round: 1, started: now,
      activity: now, checked: now, outputAt: now, checks: 1, steps: [], chars: body.length,
      summary: "", clipped: false, text: body }));
    await prepare(p, { status: "working", activeSince: now, cells, summary: "", conversation: [],
      failures: [], resolutionActions: [] }, frames, true);
    await p.goto(origin);
    const positions = [];
    for (const i of [0,1,2]) {
      const card = p.locator('.task-card[data-task="' + i + '"]');
      await card.locator(":scope > summary").click();
      const output = card.locator(".task-live .live-content-body").first();
      await output.filter({hasText:"第 202 条"}).waitFor();
      const go = button(card, "回到最新");
      const measure = async () => output.evaluate(el => [Math.round(el.scrollTop),Math.round(el.scrollHeight-el.clientHeight)]);
      const initial = await measure();
      assert.ok(initial[1] > 150 && Math.abs(initial[0]-initial[1]) <= 2, JSON.stringify({i,initial,positions}));
      await output.evaluate(el => el.scrollTop = 16);
      await go.waitFor();
      const check = async phase => {
        const [top, end] = await measure();
        positions.push({i, phase, top, end, detachedFromTail: await go.isVisible()});
      };
      const settle = async () => {
        await p.evaluate(({i,final}) => {
          Object.assign(window.view.cells[i], { state:"done", output: final, ended: Date.now(),
            responses:[{ kind:"reply", model:"成员", text:final, attempt:1, time:Date.now() }] });
          window.revision++;
        }, {i,final});
        await card.locator(".state.done").waitFor();
      };
      const lastFrame = async () => {
        await p.evaluate(({i,final}) => {
          Object.assign(window.testFrames[i], { revision: 2, mode: "finished", text: final });
        }, {i,final});
        await card.locator('.task-live[data-mode="finished"]').waitFor();
      };
      if (i === 0) {
        await settle();
        await card.locator(".saved-task-output").waitFor();
        await check("status-first");
        await lastFrame();
        await check("final-frame");
      } else if (i === 1) {
        await lastFrame();
        await check("frame-first");
        await settle();
        await check("final-status");
      } else {
        await p.evaluate(i => Object.assign(window.testFrames[i], {
          revision: 2, round: 2, started: Date.now(), text: window.testFrames[i].text + "\n\n新请求"
        }), i);
        await output.filter({hasText:"新请求"}).waitFor();
        assert.equal(await go.isVisible(), false);
      }
      if (await go.isVisible()) await go.click();
      const [top,end] = await measure();
      assert.ok(Math.abs(end-top) <= 2);
    }
    assert.deepEqual(await p.evaluate(() => [window.actions,window.unexpected]), [[],[]]);
    for (const row of positions) assert.ok(row.detachedFromTail && Math.abs(row.top-16) <= 1, JSON.stringify(positions));
    console.log("PASS reading position across both completion orders, follow latest and reset on a new request");
  } finally { await p.close(); }
}

export async function verifyProjectPreferences(browser,origin,shots) {
  await checkReadingPosition(browser,origin);
  await checkLazyOutput(browser,origin,shots);
  for (const width of [1920,820]) await checkResolutionLayout(browser,origin,shots,width);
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
