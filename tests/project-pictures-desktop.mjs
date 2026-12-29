// Entry point: AGENTSCHAT_TEST_EXE=... node tests/project-effort-context-desktop.mjs --pictures
// Only called with a disposable WebView profile, synthetic project and CLI overrides.
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {createServer} from "node:http";
import fs from "node:fs";
import {fromClient} from "../src/agents/engines.ts";
import {sampleImage,pasteOrDrop,inspectPreview,menuPalette,button,checkImageAlignment,checkCompactTray,plannerSettings} from "./project-pictures-ui.mjs";

const wire = ({buffer,mimeType})=>({id:createHash("sha256").update(buffer).digest("hex"),mime:mimeType,data:buffer.toString("base64")});
const thumbs = p=>p.locator(".photo-strip.editing .photo-thumb:enabled");
const feed = p=>p.locator(".live-collaboration:not(.historical-live-collaboration)");
const more = p=>p.getByLabel("继续与主控对话",{exact:true});

// Match the reported sequence: an unsupported orchestrator picture, another
// instruction queued during negotiation, then a photo after restoring defaults.
async function verifyQueuedPictures(p,h,samples) {
  const {project,routes,room,phase,local,readRequests,stored,call,capture}=h;
  const copy=structuredClone(project);
  const lead=fromClient("antigravity","@orchestrator","fixture-orchestrator");
  copy.id=randomUUID();
  copy.config.members[0]={...copy.config.members[0],route:lead,reasoning:undefined};
  const draft={...room,id:randomUUID(),draftProjectId:copy.id};
  const key="pending-project-messages."+draft.id;
  const job=async()=>(await stored(p,"rooms.2")).find(t=>t.id===draft.id).job;
  const settings=local("home/.gemini/antigravity-cli/settings.json");
  const configured=JSON.stringify({model:"Orchestrator (Neon)",
    orchestrator:{planner:"Gemini 4 Neon (XHigh)",executor:"Gemini 4 Hydrogen (Medium)"}});
  fs.writeFileSync(settings,configured);
  fs.writeFileSync(local("picture-mode"),"planner-project");
  await p.evaluate(({copy,routes,draft})=>{
    for (const [k,v] of Object.entries({"projects.1":[copy],routes,"rooms.2":[draft],"active-room.1":draft.id}))
      localStorage.setItem("agentschat."+k,JSON.stringify(v));
  },{copy,routes:[lead,...routes.slice(1)],draft});
  await p.reload();
  await p.locator(".project-aside .recheck:enabled").waitFor();
  const {option,dialog}=await plannerSettings(p,false);
  await button(dialog,"取消").click();
  const goal=p.getByLabel("项目目标");
  await goal.fill("AC_OFFLINE_FIXTURE 排队图片协议检查，只读");
  await button(p,"生成计划").click();
  await phase(p,"plan");
  const original=(await job()).view;
  const follow=more(p);
  const before=readRequests().length;
  const posted=()=>readRequests().slice(before).filter(r=>r.stage==="pictures");
  fs.writeFileSync(local("hold-picture"),"1");
  try {
    await pasteOrDrop(follow,samples[0]);
    await checkCompactTray(p);
    await follow.fill("AC_BLOCKED_PICTURE 合成未授权的图文");
    await follow.press("Enter");
    await button(p,"继续发送").waitFor();
    await follow.fill("AC_REVISION_FIXTURE 首条预检结束后处理此条");
    await button(p,"继续发送").click();
    await follow.fill("本条取消排队");
    await follow.press("Enter");
    await button(p.locator(".conversation-queue-item").filter({hasText:"本条取消排队"}),"取消排队").click();
    assert.deepEqual((await stored(p,key)).map(r=>r.status),["processing","queued"]);
    assert.equal(await button(p,"核对状态").count(),0);
    await capture(p,"desktop-picture-queue");
  } finally {fs.unlinkSync(local("hold-picture"));}
  await button(p,"放回输入框").waitFor();
  await p.waitForFunction(k=>JSON.parse(localStorage.getItem("agentschat."+k))?.length===1,key);
  const first=(await stored(p,key))[0];
  assert.equal(first.status,"unsent");
  assert.equal(posted().length,0,"planner disabled: the photo must stay local");
  const ack=await call(p,"flow_receipt",{id:original.id,roomId:draft.id,projectId:copy.id,messageId:first.id});
  assert.ok(ack.imageNotSent && ack.status==="failed");
  const after=(await job()).view;
  assert.equal(after.id,original.id);
  assert.equal(after.status,"plan");
  assert.ok(after.version>original.version);
  assert.deepEqual(after.appendMessages.map(r=>r.status),["failed","applied"]);
  assert.ok(!JSON.stringify(after.agentContext).includes("AC_BLOCKED_PICTURE"));
  await button(p,"放回输入框").click();
  await checkCompactTray(p);
  await plannerSettings(p,false);
  await button(dialog,"恢复默认").click();
  assert.equal(await option.isChecked(),true);
  await capture(p,"desktop-image-settings");
  await button(dialog,"保存设置").click();
  await checkCompactTray(p);
  assert.equal(await follow.inputValue(),first.text);
  await follow.fill("AC_REVISION_FIXTURE 改用已授权的合成示意图");
  await capture(p,"desktop-picture-role");
  await follow.press("Enter");
  await button(p,"继续发送").waitFor();
  await pasteOrDrop(follow,samples[1]);
  await checkCompactTray(p);
  await follow.fill("留在输入框，不属于前一条");
  await p.locator(".conversation-queue").waitFor({state:"detached"});
  assert.equal(await follow.inputValue(),"留在输入框，不属于前一条");
  assert.deepEqual(posted().map(row=>[row.protocol,row.model,row.ids]),[
    ["antigravity-acp",{model:"gemini-4-neon",thought_level:"xhigh"},[wire(samples[0]).id]]]);
  assert.equal(fs.readFileSync(settings,"utf8"),configured);
  assert.equal((await job()).view.id,original.id);
  assert.deepEqual((await job()).view.appendMessages.map(r=>r.status),["failed","applied","applied"]);
  await button(p,"放弃").click();
  await button(p,"确认放弃").click();
  await phase(p,"cancelled");
  console.log("PASS same plan, blocked upload, queued revision, cancellation, saved image settings, exact planner and image");
}

async function verifyTransports(p, {call, readRequests, local}, samples) {
  const images=samples.map(wire);
  const messages=[{role:"user",content:"HISTORY"},{role:"assistant",content:"ok"},{role:"user",content:"PICTURE_ONLY_WIRE"}];
  const ask=(route,photos=images)=>call(p,"route_chat",{route,messages,images:photos,requestId:randomUUID()});
  const received=[];
  const localServer=createServer(async(req,res)=>{
    const parts=[];
    for await(const chunk of req) parts.push(chunk);
    const body=JSON.parse(Buffer.concat(parts).toString());
    received.push({path:req.url,...body});
    if (body.model==="reject-image") {res.writeHead(415);res.end();return;}
    res.writeHead(200,{"content-type":"application/json"});
    res.end(JSON.stringify({model:body.model,choices:[{message:{role:"assistant",content:"TEST_WIRE_OK"},finish_reason:"stop"}]}));
  });
  await new Promise((resolve,reject)=>localServer.once("error",reject).listen(0,"127.0.0.1",resolve));
  const direct={engine:"direct",auth:"none",base:"http://127.0.0.1:"+localServer.address().port+"/v1",model:"fixture-images",id:"d-local"};
  try {
    assert.equal(await ask(direct),"TEST_WIRE_OK");
    assert.equal(received.length,1);
    const input=received[0];
    assert.equal(input.path,"/v1/chat/completions");
    assert.deepEqual(input.messages.slice(0,2),messages.slice(0,2));
    assert.deepEqual(input.messages.at(-1).content,[{type:"text",text:"PICTURE_ONLY_WIRE"},
      ...images.map(i=>({type:"image_url",image_url:{url:"data:"+i.mime+";base64,"+i.data}}))]);
    await assert.rejects(ask({...direct,model:"reject-image"}),/415/);
    await assert.rejects(ask(direct,[{...images[0],id:"f".repeat(64)}]),/损坏|格式|变更/);
    await assert.rejects(ask(direct,Array(5).fill(images[0])),/4 张/);
    await assert.rejects(ask(fromClient("dsh","@default","not-supported")),/不能传图/);
    assert.equal(received.length,2,"bad or refused images must not trigger text retries");
  } finally {localServer.closeAllConnections();localServer.close();}
  const cases=[
    ["codex-app-server",fromClient("codex","gpt-synthetic","wire-codex")],
    ["codex-exec",{...fromClient("codex","gpt-synthetic-review","wire-exec"),reasoning:"medium"}],
    ["claude",fromClient("claude","claude-synthetic","wire-claude")],
    ["antigravity-acp",fromClient("antigravity","gemini-synthetic-medium","wire-agy")],
  ];
  const ids=images.map(p=>p.id);
  for (const [protocol,route] of cases) {
    const before=readRequests().length;
    assert.match(await ask(route),/TEST_WIRE_OK/);
    const posted=readRequests().slice(before);
    assert.equal(posted.length,1);
    assert.equal(posted[0].protocol,protocol);
    assert.deepEqual(posted[0].ids,ids);
    if (protocol==="antigravity-acp") assert.deepEqual(posted[0].model,{model:"gemini-synthetic",thought_level:"medium"});
    console.log("PASS desktop IPC",protocol,"original digests",ids.length);
  }
  const agy=cases.at(-1)[1];
  const orch=fromClient("antigravity","@orchestrator","wire-orchestrator");
  const mode=value=>fs.writeFileSync(local("picture-mode"),value);
  const count=readRequests().length;
  mode("no-image");
  await assert.rejects(ask(agy),/未提供图片/);
  mode("wrong-model");
  await assert.rejects(ask(agy),/未确认/);
  await assert.rejects(ask(orch),/未确认/);
  assert.equal(readRequests().length,count);
  mode("orchestrator");
  assert.equal(await ask(orch),"TEST_WIRE_OK");
  assert.deepEqual(readRequests().at(-1).ids,ids);
  assert.equal(readRequests().at(-1).model.model,"gemini-pro-orchestrator-neon");
  mode("truncated");
  await assert.rejects(ask(agy),/未返回完整/);
  assert.equal(readRequests().length,count+2);
  const settingsFile=local("home/.gemini/antigravity-cli/settings.json");
  const old=fs.readFileSync(settingsFile);
  const configured=JSON.stringify({model:"Orchestrator (Neon)",
    orchestrator:{planner:"Gemini 4 Neon (XHigh)",executor:"Gemini 4 Hydrogen (Medium)"}});
  const authorized=images.map(image=>({...image,allowPlanner:true}));
  const unchanged=()=>assert.equal(fs.readFileSync(settingsFile,"utf8"),configured);
  try {
    fs.writeFileSync(settingsFile,configured);
    for (const wireMode of ["offer-orchestrator","legacy-orchestrator"]) {
      mode(wireMode);
      const before=readRequests().length;
      assert.equal(await ask(orch,authorized),"TEST_WIRE_OK");
      assert.equal(readRequests().length,before+1);
      assert.equal(readRequests().at(-1).model.model,"gemini-pro-orchestrator-neon");
      unchanged();
    }
    const before=readRequests().length;
    mode("refuse-orchestrator");
    await assert.rejects(ask(orch,authorized),/未发送图片.*未确认/);
    mode("planner-only");
    await assert.rejects(ask(orch),/未发送图片.*编排模式/);
    await assert.rejects(ask(orch,[images[0],...authorized.slice(1)]),/未发送图片/);
    mode("planner-refuse");
    await assert.rejects(ask(orch,authorized),/未发送图片.*未确认/);
    assert.equal(readRequests().length,before,"disabled/ambiguous routes never send attachments");
    mode("planner-only");
    assert.equal(await ask(orch,authorized),"TEST_WIRE_OK");
    assert.deepEqual(readRequests().at(-1).model,{model:"gemini-4-neon",thought_level:"xhigh"});
    assert.deepEqual(readRequests().at(-1).ids,ids);
    unchanged();
    await assert.rejects(ask(orch),/未发送图片.*编排模式/);
    mode("planner-change");
    await assert.rejects(ask(orch,authorized),/未发送图片.*配置不一致/);
    assert.equal(readRequests().length,before+1,"consent is per message and selection must remain current");
    console.log("PASS native orchestrator first, scoped planner consent, exact effort and unchanged settings");
  } finally {
    fs.writeFileSync(settingsFile,old);
  }
  mode("fixture");
  console.log("PASS loopback exact payload, refusals, ACP mode/role guard, interrupted reply, no silent replay");
}

export async function verifyDesktopPictures(h) {
  const {launch,project,routes,room,call,local,stored,phase,capture,readRequests}=h;
  const posted=()=>readRequests().filter(row=>row.stage==="pictures");
  let samples,ids;
  const job=async p=>(await stored(p,"rooms.2")).find(t=>t.id===room.id).job;
  await launch(async p=>{
    assert.ok(!(await stored(p,"projects.1"))?.length,"not an empty fixture profile");
    await p.evaluate(({project,routes,room})=>{
      for (const [k,v] of Object.entries({"projects.1":[project],routes,"rooms.2":[room],"active-room.1":room.id}))
        localStorage.setItem("agentschat."+k,JSON.stringify(v));
    },{project,routes,room});
    await p.reload();
    await p.locator(".project-aside .recheck:enabled").waitFor();
    for (const theme of ["light","dark"]) {
      await menuPalette(p,project.name,theme);
      await capture(p,"desktop-menu-"+theme);
      await p.keyboard.press("Escape");
      await button(p,theme==="light"?"切换到深色":"切换到浅色").click();
    }
    samples=[await sampleImage(p),await sampleImage(p,1,"image/jpeg"),await sampleImage(p,2,"image/webp")];
    ids=samples.map(file=>wire(file).id);
    const goal=p.getByLabel("项目目标");
    await p.locator(".photo-picker input[type=file]").setInputFiles(samples[0]);
    await thumbs(p).first().waitFor();
    await pasteOrDrop(goal,samples[1]);
    await thumbs(p).nth(1).waitFor();
    await goal.fill("AC_OFFLINE_FIXTURE 对照附图检查合成清单，只读");
    await inspectPreview(p,p.locator(".photo-tray"),()=>capture(p,"desktop-image-preview"));
    await capture(p,"desktop-draft");
    const {option,dialog}=await plannerSettings(p,true);
    await option.uncheck();
    await button(dialog,"保存设置").click();
    const draft=(await stored(p,"rooms.2"))[0];
    assert.equal(draft.projectId,undefined);
    assert.deepEqual(draft.pictureDraft.ids,ids.slice(0,2));
    assert.ok(!draft.job);
    assert.equal(readRequests().length,0);
  });
  await launch(async p=>{
    await thumbs(p).nth(1).waitFor();
    const {dialog}=await plannerSettings(p,false);
    await button(dialog,"取消").click();
    assert.equal(readRequests().length,0,"restart must not send a draft");
    await button(p,"生成计划").click();
    await phase(p,"plan");
    assert.equal(posted().length,1);
    assert.deepEqual(posted()[0].ids,ids.slice(0,2));
    assert.deepEqual((await job(p)).view.conversation[0].imageIds,ids.slice(0,2));
    await feed(p).locator(".photo-thumb:enabled").nth(1).waitFor();
    await feed(p).scrollIntoViewIfNeeded();
    await checkImageAlignment(p);
    await capture(p,"desktop-centered");
    const follow=more(p);
    await pasteOrDrop(follow,samples[2],"drop");
    await thumbs(p).first().waitFor();
    await follow.fill("AC_REVISION_FIXTURE 请结合第三张图片修订");
    await follow.press("Enter");
    await follow.fill("下一条未发送");
    await p.waitForFunction(()=>document.querySelector(".phase-msg")?.textContent.includes("重新生成计划"));
    assert.equal(await follow.inputValue(),"下一条未发送");
    assert.deepEqual(posted().map(r=>r.ids),[ids.slice(0,2),[ids[2]]]);
    const revised=await job(p);
    const turn=revised.view.conversation.find(t=>t.text.startsWith("AC_REVISION_FIXTURE"));
    assert.deepEqual(turn.imageIds,[ids[2]]);
    const duplicate={id:revised.view.id,projectId:project.id,roomId:room.id,message:turn.text,sentAt:turn.time,messageId:turn.messageId};
    await call(p,"flow_message",{...duplicate,images:[wire(samples[2])]});
    await assert.rejects(call(p,"flow_message",{...duplicate,images:[wire(samples[0])]}),/冲突/);
    assert.equal(posted().length,2,"same ID cannot resend or switch attachments");
    fs.writeFileSync(local("hold-reread"),"1");
    await button(p,"批准并执行 3 项任务").click();
    await phase(p,"working");
    await pasteOrDrop(follow,samples[0]);
    await thumbs(p).first().waitFor();
    await follow.fill("实时追加，只核对图中的标题");
    await follow.press("Enter");
    await p.waitForFunction(()=>document.querySelector(".continuation-box")?.textContent.includes("主控已回复"));
    fs.unlinkSync(local("hold-reread"));
    assert.ok(posted().some(row=>row.ids.length===1 && row.ids[0]===ids[0]));
    await phase(p,"done");
    const completed=await job(p);
    assert.equal(completed.view.conversation.filter(turn=>turn.imageIds?.length).length,3);
    assert.ok(!JSON.stringify(completed).includes(wire(samples[0]).data.slice(0,64)));
    assert.ok(posted().filter(row=>row.model!=="gpt-synthetic").every(row=>!row.ids.length));
    assert.equal(posted().filter(row=>row.ids.length).length,3);
    await feed(p).scrollIntoViewIfNeeded();
    await inspectPreview(p,feed(p).locator(".photo-strip").first());
    await follow.evaluate(el=>el.style.height="110px");
    await checkImageAlignment(p);
    await follow.evaluate(el=>el.style.removeProperty("height"));
    await capture(p,"desktop-live");
    await pasteOrDrop(follow,samples[1]);
    await thumbs(p).first().waitFor();
    await follow.fill("AC_OFFLINE_FIXTURE 本机图文新一轮");
    await checkImageAlignment(p);
    await capture(p,"desktop-follow");
    console.log("PASS desktop draft, lossless upload, revision, guidance, deduplication, original preview, member isolation");
  });
  const before=posted().length;
  await launch(async p=>{
    await phase(p,"done");
    await thumbs(p).first().waitFor();
    assert.equal(await more(p).inputValue(),"AC_OFFLINE_FIXTURE 本机图文新一轮");
    assert.equal(posted().length,before);
    await feed(p).locator(".photo-thumb:enabled").nth(3).waitFor();
    await more(p).press("Enter");
    await phase(p,"plan");
    assert.deepEqual(posted().slice(before).map(row=>row.ids),[[ids[1]]]);
    const next=await job(p);
    assert.equal(next.view.roomId,room.id);
    assert.deepEqual(next.view.conversation.at(-1).imageIds,[ids[1]]);
    const old=p.locator(".historical-round").first();
    await old.locator("summary").first().click();
    await old.locator(".photo-thumb:enabled").nth(3).waitFor();
    await inspectPreview(p,old.locator(".photo-strip").first());
    await button(p,"放弃").click();
    await button(p,"确认放弃").click();
    await phase(p,"cancelled");
    console.log("PASS restart, retained historical thumbnails, next round sends only new image");
    await verifyTransports(p,h,samples);
    await verifyQueuedPictures(p,h,samples);
  });
}
