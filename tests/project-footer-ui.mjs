// Run against an isolated build with node tests/project-footer-ui.mjs [build-directory].
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { preview } from "vite";
import { chromium } from "playwright";
import { direct, seedProfile } from "./sample-pool.mjs";
import { clientIds, fromClient } from "../src/agents/engines.ts";
import { models } from "../src/agents/workbuddy.ts";
import { getSpec, initialConfig, presets } from "../src/agents/projects/schema.ts";
import { checkCompactTray, sampleImage } from "./project-pictures-ui.mjs";

function fixture(status, count, orchestrated) {
  const workflow=presets.find(flow=>flow.id==="general");
  const routes=orchestrated?[fromClient("antigravity","@orchestrator","fixture-lead"),direct[1]]:direct;
  const project={id:"footer",name:"底栏样本",path:"C:/synthetic/footer",config:initialConfig(routes,workflow.id)};
  const room={id:"test-room",projectId:project.id,mode:"team",lead:"primary",slots:{},workflow,rows:[]};
  const time=Date.now()-6000;
  const spec=getSpec(project,workflow,"核对已保存清单",{},room.id);
  const cells=Array.from({length:6},(_,i)=>({
    taskId:"f"+i,model:1,stage:1,state:"pending",title:"合成任务 "+(i+1),access:"read",enabled:true,
    reads:[],writes:[],after:[],started:0,ended:0,note:"",attempt:0,output:"",actual:"",goal:"检查",accept:"只读",why:"测试",
  }));
  const view={id:"fixture",projectId:project.id,roomId:room.id,status,version:3,round:1,stage:0,changes:[],
    tests:[],events:[],fileCount:0,started:time,ended:status==="saved"?time+500:0,peak:1,calls:1,
    message:"已保留原计划",summary:"",cells,conversation:[{time,role:"user",text:"请核对清单"}]};
  const queue=Array.from({length:count},(_,i)=>({
    id:"instruction-"+i,time:time+100+i,text: i===1 ? "附图中的调用明细请统一改为秒" : "补充说明 "+(i+1),
    status: count>2 && i%2===1 ? "unsent" : "failed",
    error:"本地图片通道未发送，请检查后再试",
    target:{runId:view.id,roomId:room.id,projectId:project.id,nextPlan:status==="saved"},
  }));
  return {"agentschat.routes":routes,"agentschat.projects.1":[project],"agentschat.rooms.2":[{...room,job:{spec,view}}],
    "agentschat.active-room.1":room.id,["agentschat.pending-project-messages."+room.id]:queue};
}

async function setup(page, status, count, orchestrated) {
  await seedProfile(page,fixture(status,count,orchestrated));
  await page.addInitScript(({models,ids})=>{
    window.isTauri=true;
    window.requests=[];
    const view=JSON.parse(localStorage.getItem("agentschat.rooms.2"))[0].job.view;
    window.__TAURI_INTERNALS__={async invoke(method,args) {
      if(method==="available_agents")return Object.fromEntries(ids.map(k=>[k,true]));
      if(method==="inspect_agent")return {status:"authorized",version:"1.0"};
      if(method==="inspect_magpie")return {status:"online",base:"http://127.0.0.1:3425/v1",bindings:{},models};
      if(method==="credential_status")return {};
      if(method==="flow_status")return view;
      if(method==="flow_live")return [];
      if(method==="flow_receipt")return {runId:view.id,id:args.messageId,status:"failed",error:"本地图片通道未发送"};
      if(method==="flow_message" && view.status==="working"){
        window.requests.push(args.message);
        return new Promise(()=>{}); // hold the first synthetic request while editing the next one
      }
      if(/^flow_|^route_chat$/.test(method))window.requests.push(method);
      throw Error("unavailable "+method);
    }};
  },{models,ids:clientIds});
}

async function bounds(p) {
  return p.evaluate(()=>{
    const bar=document.querySelector(".run-actions");
    const wrap=bar.parentElement;
    const rect=el=>el.getBoundingClientRect();
    const controls=document.querySelectorAll(".run-actions button, .continuation-box > textarea, .continuation-box > button, .continuation-box .photo-add");
    const hidden=Array.from(controls).filter(el=>{
      const b=rect(el);
      return b.top<0 || b.bottom>innerHeight+1 || b.width<20 || b.height<20 ||
        ![.15,.5,.85].every(f=>el.contains(document.elementFromPoint(b.x+b.width*.5,b.y+b.height*f)));
    }).map(el=>el.innerText||el.tagName);
    const overflow=Array.from(document.querySelectorAll(".project-main,.action-wrap,.continuation-box,.continuation-info,.run-actions,.conversation-queue,.queue-details"))
      .filter(el=>el.clientWidth>0 && el.scrollWidth>el.clientWidth+1).map(el=>el.className);
    return {
      gap:Math.round(innerHeight-rect(bar).bottom),
      overlap:Math.max(0,Math.round(rect(wrap.querySelector(".continuation-box")).bottom-rect(bar).top)),
      hidden,overflow,scroll:wrap.scrollHeight-wrap.clientHeight,
      opaque:getComputedStyle(bar).backgroundColor===getComputedStyle(wrap).backgroundColor,
    };
  });
}

async function checkQueueAlignment(p,count) {
  const metrics=await p.locator(".conversation-queue-item").evaluateAll(rows=>rows.map(el=>{
    const row=el.getBoundingClientRect();
    const button=el.querySelector("button"), b=button.getBoundingClientRect();
    const text=el.querySelector(".queue-message").getBoundingClientRect();
    const range=document.createRange();
    range.selectNodeContents(button);
    const label=range.getBoundingClientRect();
    return {
      x:b.left, width:b.width, gap:b.left-text.right, edge:row.right-b.right,
      delta:Math.abs(b.top+b.height/2-text.top-text.height/2),
      offset:Math.abs(label.left+label.width/2-b.left-b.width/2),
      label:button.innerText,
    };
  }));
  assert.equal(metrics.length,count);
  for(const m of metrics) {
    assert.ok(Math.abs(m.x-metrics[0].x)<1 && m.width===metrics[0].width,"actions in one column");
    assert.ok(m.gap>=6 && Math.abs(m.edge)<1 && m.delta<=1 && m.offset<=1,JSON.stringify(m));
  }
  if(count>2) assert.deepEqual([...new Set(metrics.map(m=>m.label))],["重试","放回输入框"]);
}

async function verifyFooter(browser,origin,shots) {
  await mkdir(shots,{recursive:true});
  const errors=[];
  for (const [status,count,busy] of [["saved",2],["saved",32],["working",0],["working",0,true]]) {
    const p=await browser.newPage();
    p.setDefaultTimeout(6000);
    p.on("pageerror",e=>errors.push(e.message));
    try {
      await setup(p,status,count,busy);
      await p.goto(origin);
      await p.locator(".run-actions button").first().waitFor();
      const textbox=p.getByLabel("继续与主控对话",{exact:true});
      if(busy) {
        await textbox.fill("上一条正在处理");
        await textbox.press("Enter");
        await p.waitForFunction(()=>window.requests.includes("上一条正在处理"));
      }
      await textbox.fill("正在编辑的下一条消息");
      let pics;
      if(busy) {
        const send=p.getByRole("button",{name:"继续发送",exact:true});
        await send.waitFor();
        assert.ok(await send.isEnabled());
        pics=await Promise.all([0,1,2,3].map(n=>sampleImage(p,n)));
      }
      if(count)await p.locator(".queue-details:not([hidden])").waitFor();
      for(const [width,height] of [[1920,1057],[1280,640],[1100,540],[1000,860],[880,720],[820,540]]) {
        await p.setViewportSize({width,height});
        await p.evaluate(()=>document.fonts.ready);
        if(count) await checkQueueAlignment(p,count);
        if(count===2 && width===1000) {
          const queue=p.locator(".conversation-queue");
          for(const action of await queue.getByRole("button",{name:"重试",exact:true}).all())
            await action.click({trial:true});
          await queue.screenshot({path:shots+"/queue-actions.png"});
        }
        if(busy){
          await p.locator(".photo-picker input").setInputFiles(pics);
          await p.locator(".photo-tray .photo-thumb:enabled").nth(3).waitFor();
          await checkCompactTray(p);
          const thumbs=await p.locator(".photo-tray .photo-thumb").evaluateAll(items=>items.map(el=>{
            const r=el.getBoundingClientRect(), info=el.closest(".continuation-info").getBoundingClientRect();
            return r.top>=info.top-1 && r.bottom<=info.bottom+1 && r.left>=info.left-1 && r.right<=info.right+1 &&
              el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          }));
          if(thumbs.length!==4||!thumbs.every(Boolean)) errors.push({width,height,thumbs});
          const queue=await p.locator(".queue-disclosure").evaluate(el=>{
            const r=el.getBoundingClientRect(), box=el.closest(".continuation-info").getBoundingClientRect();
            return r.top>=box.top-1 && r.bottom<=box.bottom+1 &&
              el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          });
          if(!queue) errors.push({width,height,queue});
        }
        const snap=async name=>{
          const result=await bounds(p);
          if(result.gap || result.overlap || result.hidden.length || result.overflow.length || result.scroll>1 || !result.opaque)
            errors.push({status,count,width,height,name,...result});
        };
        await snap("opened");
        if(count===2&&width===1920) {
          assert.ok(await p.locator(".continuation-info").evaluate(el=>el.scrollHeight<=el.clientHeight+1),
            "two short notices and next-round hint should fit on desktop");
        }
        if(width===1920||width===820||busy&&width===880)
          await p.locator(".action-wrap").screenshot({path:shots+"/"+status+"-"+(busy?"busy":count)+"-"+width+".png"});
        if(count>2){
          await p.locator(".conversation-queue-item").last().scrollIntoViewIfNeeded();
          await snap("tail");
          await p.locator(".queue-disclosure").click();
          await snap("folded");
          await p.locator(".queue-disclosure").click();
        }
        await textbox.focus();
        await snap("focus");
        await textbox.evaluate(el=>el.style.height="180px");
        await snap("resized");
        await textbox.evaluate(el=>el.style.removeProperty("height"));
        assert.equal(await textbox.inputValue(),"正在编辑的下一条消息");
        if(busy){
          for(let i=4;i>0;i--)await p.getByLabel("移除图片 "+i,{exact:true}).click();
        }
      }
      assert.deepEqual(await p.evaluate(()=>window.requests),busy?["上一条正在处理"]:[]);
    } finally { await p.close(); }
  }
  assert.deepEqual(errors,[],"footer controls obstructed: "+JSON.stringify(errors.slice(0,3)));
  console.log("PASS centered queue actions, footer alignment, queued sends and compact picture tray across 6 window sizes");
}

const server=await preview({configFile:false,build:{outDir:process.argv[2]||"dist"},preview:{host:"127.0.0.1",port:0}});
const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined});
try {
  await verifyFooter(browser,"http://127.0.0.1:"+server.httpServer.address().port,
    process.env.AGENTSCHAT_TEST_SHOTS || ".dev/agent-lab/footer-ui");
} finally {
  await browser.close();
  server.httpServer.close();
}
