// Built UI, isolated profile and synthetic PNGs. No network/model requests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { preview } from "vite";
import { chromium } from "playwright";
import { fromClient, clientIds } from "../src/agents/engines.ts";
import { models } from "../src/agents/workbuddy.ts";
import { initialConfig, presets } from "../src/agents/projects/schema.ts";
import { configured, direct, seedProfile } from "./sample-pool.mjs";

export const button = (page, name) => page.getByRole("button", { name, exact: true });
export async function plannerSettings(p, expected) {
  await button(p.locator("nav footer"), "设置").click();
  const dialog = p.getByRole("dialog", { name: "设置", exact: true });
  await button(dialog, "更多设置").click();
  const option = dialog.getByRole("checkbox", { name: "编排不支持图片时使用规划主模型" });
  await option.waitFor();
  assert.equal(await option.isChecked(), expected);
  return { option, dialog };
}

export async function checkCompactTray(p) {
  const tray = p.locator(".photo-tray");
  await tray.locator(".photo-thumb:enabled").first().waitFor();
  assert.equal(await tray.getByRole("checkbox").count(), 0);
  assert.doesNotMatch(await tray.innerText(), /规划主模型|标题模型|将交给 Antigravity 客户端/);
}
const picker = p => p.locator('.photo-picker input[type=file]');
const visible = loc => loc.waitFor({ state:"visible" });
const get = (p, key) => p.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const calls = p => p.evaluate(() => window.sent);
const sha = data => createHash("sha256").update(data).digest("hex");

export async function sampleImage(p, index=0, mimeType="image/png") {
  const base64 = await p.evaluate(({ index, mimeType }) => {
    const canvas = document.createElement("canvas");
    canvas.width = index === 1 ? 430 : 1080;
    canvas.height = index === 1 ? 1280 : 680;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = ["#e2efe9","#ffebcc","#dddafb","#c2e2f2"][index % 4];
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = "#194649";
    ctx.font = "bold 44px sans-serif";
    ctx.fillText("本机样本 " + (index+1), 40, 78);
    ctx.font = "32px sans-serif";
    ctx.fillText("预览检查 · 仅合成", 40, canvas.height - 35);
    for (let i=0; i<5; i++) {
      ctx.fillStyle = ["#43837e","#89aab0","#486379","#bf995e","#91553f"][i];
      const w = (canvas.width - 120)/5, h = (canvas.height-240)*(.4+.14*i);
      ctx.fillRect(40+i*(w+10),canvas.height-105-h,w,h);
    }
    return canvas.toDataURL(mimeType,.92).split(",")[1];
  },{index,mimeType});
  const buffer = Buffer.from(base64,"base64");
  return { name: "测试图-" + index + "." + mimeType.split("/")[1], mimeType, buffer };
}

export async function pasteOrDrop(target, image, type="paste") {
  await target.evaluate((el, {name, mimeType, data, type}) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(data), c=>c.charCodeAt(0))],name,{type:mimeType}));
    const opts = { bubbles:true,cancelable:true };
    el.dispatchEvent(type === "paste"
      ? new ClipboardEvent(type,{...opts,clipboardData:dt})
      : new DragEvent(type,{...opts,dataTransfer:dt}));
  },{name:image.name,mimeType:image.mimeType,data:image.buffer.toString("base64"),type});
}

async function setup(p, kind) {
  const flow = presets.find(f => f.id === "general");
  const seats = kind === "unsupported" ? [fromClient("dsh","synthetic","dsh-screen"),direct[0]] : direct;
  const project = {id:"fixture",name:"图文样本",path:"C:/synthetic/pictures",config:initialConfig(seats,flow.id)};
  const draft = {id:"image-room",draftProjectId:project.id,mode:"team",lead:"primary",slots:{},rows:[],workflow:flow};
  const conversations = kind === "team" ? configured["agentschat.rooms.2"] : [draft];
  await seedProfile(p, {...configured, "agentschat.projects.1":[project], "agentschat.rooms.2":conversations,
    "agentschat.active-room.1":conversations[0].id});
  await p.addInitScript(({models, ids}) => {
    window.isTauri=true;
    window.sent=[];
    window.__TAURI_INTERNALS__={async invoke(method,args) {
      if (method==="available_agents") return Object.fromEntries(ids.map(k=>[k,true]));
      if (method==="inspect_agent")return {status:"authorized",version:"1.0"};
      if (method==="inspect_magpie")return {status:"online",base:"http://127.0.0.1:3425/v1",bindings:{},models};
      if (method==="credential_status") return {};
      if (method==="flow_live") return [];
      if (method==="flow_status") return window.view || JSON.parse(localStorage.getItem("agentschat.rooms.2"))[0].job.view;
      if (method==="route_chat" || method==="flow_plan" || method==="flow_message") {
        window.sent.push({method,model:args.route?.model,images:args.images?.map(i=>({id:i.id,mime:i.mime,bytes:atob(i.data).length})),
          text:args.message ?? args.spec?.goal,body:JSON.stringify(args.messages || args.spec)});
        if (window.rejectNext) { window.rejectNext=false; throw Error("本机合成失败"); }
        if (method==="route_chat") return "离线图片接收测试已完成";
        const now = Date.now();
        const status = "working";
        if (method==="flow_plan") {
          window.view = { id:"fixture-plan",projectId:args.spec.projectId,roomId:args.spec.roomId,status,version:1,
            changes:[],tests:[],events:[],fileCount:0,started:now,ended:0,peak:0,calls:1,message:"合成执行中",summary:"",
            cells:[],conversation:[{time:now,role:"user",text:args.spec.goal,imageIds:args.images?.map(i=>i.id)}]};
        } else {
          await new Promise(r => setTimeout(r,300));
          window.view.conversation.push({messageId:args.messageId,time:args.sentAt,role:"user",text:args.message,imageIds:args.images?.map(i=>i.id)});
          window.view.appendMessages=[{runId:args.id,id:args.messageId,time:now,sentAt:args.sentAt,status:"applied"}];
        }
        return structuredClone(window.view);
      }
      throw Error("unavailable "+method);
    }};
  },{models,ids:clientIds});
}

export async function menuPalette(p, name, expected) {
  await button(p,"文件夹选项 "+name).click();
  const select = p.getByLabel("默认工作流 "+name,{exact:true});
  await visible(select);
  const results = await select.evaluate(el => {
    const c = document.createElement("canvas").getContext("2d", {willReadFrequently:true});
    function rgba(color) {
      c.clearRect(0,0,1,1);
      c.fillStyle = color;
      c.fillRect(0,0,1,1);
      return [...c.getImageData(0,0,1,1).data];
    }
    function lum(values) {
      return values.slice(0,3).reduce((n,v,i) => {
        v /= 255;
        return n+[.2126,.7152,.0722][i]*(v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
      },0);
    }
    return [el.closest(".project-context-menu"),el,el.options[0]].map(node => {
      const s = getComputedStyle(node), bg=rgba(s.backgroundColor), ink=rgba(s.color);
      const a=lum(bg), b=lum(ink);
      return { scheme:s.colorScheme, bg, ink, contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05) };
    });
  });
  for (const result of results) {
    assert.equal(result.scheme, expected);
    assert.equal(result.bg[3],255);
    assert.ok(result.contrast >= 4.5, JSON.stringify(result));
    assert.equal(result.bg[0] > result.ink[0], expected==="light");
  }
  console.log("menu",expected,"min contrast",Math.min(...results.map(i=>i.contrast)).toFixed(1));
  return select;
}

export async function inspectPreview(p, host, capture) {
  const first = host.locator(".photo-thumb").first();
  await first.focus();
  await p.keyboard.press("Enter");
  const dlg = p.getByRole("dialog",{name:"图片预览"});
  await visible(dlg.locator("img"));
  const fits = await dlg.evaluate(el => {
    const r = el.getBoundingClientRect(), b=el.querySelector("button").getBoundingClientRect();
    return el.matches(":modal") && r.width<=innerWidth+1 && r.height<=innerHeight+1 &&
      !!document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest("button");
  });
  assert.ok(fits);
  if (capture) await capture();
  await button(dlg,"放大图片").click();
  assert.match(await dlg.innerText(),/125%/);
  await button(dlg,"适应窗口").click();
  if (await host.locator(".photo-thumb").count()>1) {
    await p.keyboard.press("ArrowRight");
    await visible(dlg.getByText(/测试图-1/));
    await p.keyboard.press("ArrowLeft");
  }
  await p.keyboard.press("Escape");
  await dlg.waitFor({state:"detached"});
  assert.ok(await first.evaluate(el=>document.activeElement===el),"preview should restore keyboard focus");
  await first.click();
  await button(dlg,"关闭图片预览").click();
  await dlg.waitFor({state:"detached"});
  await first.click();
  await visible(dlg.locator("img"));
  await dlg.locator("img").click();
  assert.match(await dlg.innerText(),/200%/);
  await button(dlg,"适应窗口").click();
  // Click the empty part of the stage, away from the visible image.
  const point=await dlg.locator(".photo-stage").evaluate(el=>{
    const r=el.getBoundingClientRect(), img=el.querySelector("img").getBoundingClientRect();
    return [{x:r.x+4,y:r.y+4},{x:r.right-5,y:r.bottom-5}]
      .find(pt=>pt.x<img.left||pt.y<img.top||pt.x>=img.right||pt.y>=img.bottom);
  });
  if (point) await p.mouse.click(point.x,point.y);
  else await p.keyboard.press("Escape");
  await dlg.waitFor({state:"detached"});
}

export async function checkImageAlignment(p) {
  const measured = await p.locator(".continuation-box").evaluate(box => {
    const center = sel => {
      const r = box.querySelector(sel).getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    };
    const target = center("textarea"), icon = center(".photo-add svg"), button = center(".photo-add");
    return { row:Math.abs(target.y-button.y), x:Math.abs(icon.x-button.x), y:Math.abs(icon.y-button.y) };
  });
  assert.ok(Object.values(measured).every(n=>n<=1), "image alignment "+JSON.stringify(measured));
  console.log("image alignment", measured);
}

export async function verifyPictures(browser, origin, shots) {
  for (const kind of ["project","team","unsupported"]) {
    const p = await browser.newPage({viewport:{width:1440,height:940}});
    p.setDefaultTimeout(6000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    const grab = name=>p.screenshot({path:shots+"/"+name+".png"});
    try {
      await setup(p,kind);
      await p.goto(origin);
      const a=await sampleImage(p), b=await sampleImage(p,1,"image/jpeg"), c=await sampleImage(p,2,"image/webp");
      const expected = pics=>pics.map(v=>({id:sha(v.buffer),mime:v.mimeType,bytes:v.buffer.length}));
      const input = p.getByLabel(kind==="team"?"输入消息":"项目目标",{exact:true});
      await visible(input);
      if (kind==="unsupported") {
        await picker(p).setInputFiles(a);
        await visible(p.locator(".photo-tray [role=alert]"));
        await input.fill("此消息不能变成纯文本");
        await input.press("Enter");
        assert.equal((await calls(p)).length,0);
        assert.match(await p.locator(".photo-tray").innerText(),/无法传图/);
        await button(p,"移除图片 1").click();
        assert.equal(await p.locator(".photo-strip").count(),0);
        continue;
      }
      if (kind==="team") {
        await input.fill("图上的数字有哪些？");
        await pasteOrDrop(input,a);
        await visible(p.locator(".photo-strip .photo-thumb:enabled"));
        await button(p,"发送").click();
        await p.waitForFunction(()=>window.sent.length===3);
        const sent=await calls(p);
        assert.deepEqual(sent[0].images,expected([a]));
        assert.ok(sent.slice(1).every(call=>!call.images));
        assert.ok(sent.every(call=>!call.body.includes("data:image")));
        await inspectPreview(p,p.locator(".mine.image-message"));
        await grab("team-images");
        assert.equal(errors.length,0,errors.join("\n"));
        continue;
      }
      for (const theme of ["light","dark"]) {
        const select = await menuPalette(p,"图文样本",theme);
        await grab("menu-"+theme);
        const old=await select.inputValue();
        await select.focus();
        await select.press("Home");
        if (old==="develop") await select.press("ArrowDown");
        assert.notEqual(await select.inputValue(),old);
        await p.keyboard.press("Escape");
        await select.waitFor({state:"hidden"});
        await button(p,theme==="light"?"切换到深色":"切换到浅色").click();
      }
      await input.fill("不要丢掉图片后只发文字");
      await picker(p).setInputFiles({name:"bad.png",mimeType:"image/png",buffer:Buffer.from("not image")});
      await visible(p.locator(".photo-tray [role=alert]"));
      assert.equal(await p.locator(".photo-thumb").count(),0);
      await input.press("Enter");
      assert.equal((await calls(p)).length,0);
      await picker(p).setInputFiles({...b,name:"renamed.png",mimeType:"image/png"});
      await visible(p.locator(".photo-tray [role=alert]"));
      assert.ok(await button(p,"生成计划").isDisabled());
      await input.fill("");
      await picker(p).setInputFiles(a);
      await visible(p.locator(".photo-thumb:enabled"));
      await pasteOrDrop(input,b);
      await visible(p.locator(".photo-thumb:enabled").nth(1));
      await pasteOrDrop(input,c,"drop");
      await visible(p.locator(".photo-thumb:enabled").nth(2));
      await button(p,"移除图片 3").click();
      await inspectPreview(p,p.locator(".photo-tray"),()=>grab("preview"));
      const draft = await get(p,"agentschat.rooms.2");
      assert.equal(draft[0].pictureDraft.ids.length,2);
      assert.ok(!draft[0].projectId && !draft[0].job);
      assert.equal((await calls(p)).length,0);
      await button(p,"新任务 图文样本").click();
      await p.locator('.project-entry.active:not([data-room="image-room"])').waitFor();
      assert.equal(await p.locator(".photo-thumb").count(),0);
      await p.locator('[data-room="image-room"] .project-room').click();
      await visible(p.locator(".photo-thumb:enabled").nth(1));
      await p.reload();
      await visible(p.locator(".photo-thumb:enabled").nth(1));
      await input.fill("请只读核对这两张图的差异");
      await grab("draft-pictures");
      await p.evaluate(()=>{window.rejectNext=true;});
      await button(p,"生成计划").click();
      await visible(p.getByText(/本机合成失败/).first());
      assert.equal(await p.locator(".photo-thumb").count(),2);
      await button(p,"生成计划").click();
      const live=p.locator(".live-collaboration:not(.historical-live-collaboration)");
      await visible(live.locator(".photo-thumb:enabled").nth(1));
      const plans=await calls(p);
      assert.equal(plans.length,2);
      assert.deepEqual(plans[1].images,expected([a,b]));
      assert.ok(!plans[1].body.includes("base64"));
      const more=p.getByLabel("继续与主控对话",{exact:true});
      await pasteOrDrop(more,c);
      await visible(p.locator(".photo-tray .photo-thumb:enabled"));
      await more.press("Enter");
      await more.fill("稍后再发送的草稿");
      await p.waitForFunction(()=>window.sent.length===3 && JSON.parse(localStorage.getItem("agentschat.rooms.2")).some(t=>t.job?.view?.conversation.length===2));
      assert.equal(await more.inputValue(),"稍后再发送的草稿");
      const last=(await calls(p)).at(-1);
      assert.deepEqual(last.images,expected([c]));
      assert.equal(last.method,"flow_message");
      assert.equal(last.text,"请查看并分析所附图片。");
      assert.ok(await p.evaluate(()=>Object.values(localStorage).every(v=>!v.includes("data:image") && !v.includes("iVBORw0K"))));
      assert.equal(await live.locator(".photo-thumb").count(),3);
      await inspectPreview(p,live.locator(".photo-strip").first());
      await checkImageAlignment(p);
      await grab("live-pictures");
      await more.evaluate(el=>el.style.height="126px");
      await checkImageAlignment(p);
      await more.evaluate(el=>el.style.removeProperty("height"));
      await p.setViewportSize({width:880,height:720});
      await pasteOrDrop(more,b);
      await visible(p.locator(".photo-tray .photo-thumb:enabled"));
      await checkImageAlignment(p);
      await grab("live-pictures-narrow");
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await p.reload();
      await visible(p.locator(".photo-tray .photo-thumb:enabled"));
      assert.equal(await more.inputValue(),"稍后再发送的草稿");
      assert.equal((await calls(p)).length,0);
      // Simulate an unavailable original between selecting and sending. This
      // disposable browser profile contains synthetic inputs only.
      await p.evaluate(id=>new Promise((ok,fail)=>{
        const req=indexedDB.open("agentschat.pictures");
        req.onerror=()=>fail(req.error);
        req.onsuccess=()=>{
          const tx=req.result.transaction("files","readwrite");
          tx.oncomplete=()=>{req.result.close();ok();};
          tx.onabort=()=>fail(tx.error);
          tx.objectStore("files").delete(id);
        };
      }),sha(b.buffer));
      await more.press("Enter");
      await visible(button(p,"放回输入框"));
      assert.equal((await calls(p)).length,0);
      assert.equal(await button(p,"核对状态").count(),0);
      await more.fill("保留新输入");
      assert.ok(await button(p,"放回输入框").isDisabled());
      await more.fill("");
      await button(p,"放回输入框").click();
      assert.equal(await more.inputValue(),"稍后再发送的草稿");
      await button(p,"移除图片 1").click();
      await pasteOrDrop(more,b);
      await visible(p.locator(".photo-tray .photo-thumb:enabled"));
      assert.equal((await calls(p)).length,0);
      assert.equal(errors.length,0,errors.join("\n"));
    } catch (e) {
      await grab("error-"+kind).catch(()=>{});
      console.error("fixture",kind,errors.slice(0,4),await p.locator(".photo-tray,.project-error,.problem,.phase-msg").allTextContents().catch(()=>[]));
      throw e;
    } finally { await p.close(); }
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const shots=process.env.AGENTSCHAT_TEST_SHOTS || ".dev/agent-lab/picture-ui";
  await mkdir(shots,{recursive:true});
  const server=await preview({configFile:false,preview:{host:"127.0.0.1",port:0}});
  const browser=await chromium.launch({channel:process.platform==="win32"?"msedge":undefined});
  try {
    await verifyPictures(browser,"http://127.0.0.1:"+server.httpServer.address().port,shots);
    console.log("PASS project/lead pictures, menu themes and zoom");
  } finally {
    await browser.close();
    server.httpServer.close();
  }
}
