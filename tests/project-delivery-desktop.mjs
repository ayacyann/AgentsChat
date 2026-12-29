// Only the guarded temporary profile and stub CLIs supplied by
// project-effort-context-desktop.mjs may be used here.
import assert from "node:assert/strict";
import fs from "node:fs";
import { presets } from "../src/agents/projects/schema.ts";
import { reportGoal } from "../src/agents/projects/deliveryMode.ts";

export async function verifyDelivery({launch,project,routes,room,local,stored,phase,capture,readRequests,button,runState}) {
  assert.equal(fs.readFileSync(local("fixture-only"),"utf8"),"local");
  fs.writeFileSync(local("delivery-mode"),"fixture");
  fs.writeFileSync(local("project/layout.txt"),"AC_ORIGINAL_LAYOUT");
  const output = local("project/result.txt");
  project.name = "交付模式回归";
  project.config.permission = "write";
  project.config.members.forEach(m => { m.access = "write"; });
  project.config.flowId = "develop";
  room.workflow = presets.find(f => f.id === "develop");
  const select = page => page.getByLabel("交付模式",{exact:true});
  const goal = page => page.getByLabel("项目目标",{exact:true});
  const current = async page => (await stored(page,"rooms.2")).find(r=>r.id===room.id);
  const view = async (page,expected) => {
    await page.locator('.board:not([data-phase="planning"]):not([data-phase="working"]):not([data-phase="applying"])')
      .waitFor({timeout:45000});
    const job = await runState(page);
    assert.equal(job.view.status,expected,JSON.stringify([job.view.status,job.view.message,job.view.failures]));
    return job;
  };
  async function narrow(page,name,action) {
    const cdp=await page.context().newCDPSession(page);
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride",{width:820,height:590,deviceScaleFactor:1,mobile:false});
      await action.click({trial:true});
      for (const node of await page.locator(".delivery-select,.delivery-tools,.delivery-overview,.delivery-reference,.run-actions").all()) {
        if (await node.isVisible()) assert.ok(await node.evaluate(e=>e.scrollWidth<=e.clientWidth+1),await node.getAttribute("class"));
      }
      if (await page.locator(".delivery-tools").isVisible()) {
        assert.ok(await page.locator(".delivery-tools .photo-add svg").isVisible());
        const example=await page.getByTitle("填入示例任务").boundingBox();
        const primary=await action.boundingBox();
        assert.ok(Math.abs(example.y+example.height/2-primary.y-primary.height/2)<2,"example and submit should be aligned");
      }
      await capture(page,"delivery-"+name+"-narrow");
    } finally {
      await cdp.send("Emulation.clearDeviceMetricsOverride");
      await cdp.detach();
    }
  }
  let source, priorCalls;
  await launch(async page=>{
    assert.ok(!(await stored(page,"projects.1"))?.length,"refusing to touch a populated profile");
    await page.evaluate(({project,routes,room})=>{
      for (const [k,v] of Object.entries({"projects.1":[project],routes,"rooms.2":[room],"active-room.1":room.id}))
        localStorage.setItem("agentschat."+k, JSON.stringify(v));
    },{project,routes,room});
    await page.reload();
    await page.locator(".project-aside .recheck:enabled").waitFor();
    assert.equal(await select(page).inputValue(),"analyzeThenImplement");
    assert.deepEqual(await select(page).locator("option").allTextContents(),["先分析后实施","直接实施","仅分析","自动判断"]);
    await goal(page).fill("AC_ORIGINAL 检查合成布局，看看有什么可以完善的地方");
    await select(page).selectOption("auto");
    await page.reload();
    await page.locator(".project-aside .recheck:enabled").waitFor();
    assert.equal(await select(page).inputValue(),"auto");
    await select(page).selectOption("analyzeThenImplement");
    const start = button(page,"生成计划");
    await capture(page,"delivery-draft");
    await narrow(page,"draft",start);
    assert.equal(readRequests().length,0);
    await start.click();
    await phase(page,"plan");
    const first = await runState(page);
    assert.equal(first.spec.deliveryMode,"analyzeThenImplement");
    assert.deepEqual(first.spec.stages.map(s=>s.kind),["analysis","build","test","review","summary"]);
    assert.deepEqual(first.view.cells[1].after,[1]);
    const overview=page.getByLabel("计划交付概览");
    assert.match(await overview.innerText(),/写入\s*1/);
    assert.match(await overview.innerText(),/预计新建\s*1/);
    const approve=button(page,"批准并执行 5 项任务");
    await capture(page,"delivery-plan");
    await narrow(page,"plan",approve);
    const writer = page.getByLabel("本轮执行任务 2",{exact:true});
    await writer.uncheck();
    assert.match(await overview.innerText(),/缺少写入/);
    assert.ok(await button(page,"批准并执行 4 项任务").isDisabled());
    await writer.check();
    const analysis = page.getByLabel("本轮执行任务 1",{exact:true});
    await analysis.uncheck();
    assert.match(await overview.innerText(),/分析任务/);
    assert.ok(await button(page,"批准并执行 4 项任务").isDisabled());
    await analysis.check();
    assert.equal(readRequests().length,1);
    assert.ok(!fs.existsSync(output));
    await approve.click();
    await phase(page,"working");
    const candidate=await view(page,"preview");
    assert.equal(candidate.view.changes.length,1);
    assert.ok(!fs.existsSync(output));
    assert.deepEqual(readRequests().map(r=>r.kind),["plan","analysis","build","test","review","summary"]);
    assert.ok(readRequests().find(r=>r.kind==="build").inherited,"analysis missing in writer's request");
    await button(page,"验收并应用 1 个文件").click();
    await button(page,"确认写入").click();
    await phase(page,"done");
    assert.equal(fs.readFileSync(output,"utf8"),"fixture delivered");
    assert.equal(await page.locator(".run-actions .convert-report").count(),0);
    console.log("PASS default mode, pins, disabled writer/analysis, 1 plan, analysis handed to writer, preview and confirmed write");
    await select(page).selectOption("analysis");
    const composer=page.getByLabel("继续与主控对话");
    await composer.fill("AC_ORIGINAL 再给出本轮布局的完整分析报告。");
    await button(page,"发送并生成下一轮计划").click();
    await phase(page,"plan");
    const second=await runState(page);
    assert.equal(second.spec.deliveryMode,"analysis");
    assert.equal(second.spec.roomId,first.spec.roomId);
    assert.ok(second.view.cells.every(c=>!c.writes.length));
    assert.match(await overview.innerText(),/文字报告/);
    await button(page,"批准并执行 4 项任务").click();
    await phase(page,"working");
    const report=await view(page,"done");
    source=report.view.id;
    assert.ok(report.view.summary.length>4000 && report.view.summary.includes("AC_PUBLIC_END"));
    assert.ok(report.view.summary.includes("合成材料缺口"));
    assert.ok(report.view.tests[0].skipped && !report.view.tests[0].ok);
    assert.equal(report.view.changes.length,0);
    assert.equal(fs.readFileSync(output,"utf8"),"fixture delivered");
    const convert=page.locator(".run-actions .convert-report");
    await composer.fill("未发送草稿");
    assert.ok(await convert.isDisabled());
    await composer.fill("");
    await capture(page,"delivery-report");
    await narrow(page,"report",convert);
    priorCalls=readRequests().length;
    await convert.click();
    await page.getByLabel("引用分析报告").waitFor();
    assert.equal(await goal(page).inputValue(),reportGoal);
    assert.equal(await select(page).inputValue(),"implement");
    assert.ok(await select(page).isDisabled());
    await goal(page).fill("沿用合成报告，仅处理布局留白并更新 result.txt");
    await button(page,"取消引用").click();
    assert.match(await goal(page).inputValue(),/仅处理布局留白/);
    await goal(page).fill("");
    const last=page.locator(".project-history-item").first();
    await last.locator("summary").first().click();
    await last.getByRole("button",{name:"转为实施计划"}).click();
    await button(page,"取消引用").click();
    assert.equal(await goal(page).inputValue(),"");
    await last.getByRole("button",{name:"转为实施计划"}).click();
    await goal(page).fill("按分析报告调整布局留白，生成可核对的更改。");
    const draft=await current(page);
    assert.equal(draft.reportSourceId,source);
    assert.ok(!draft.job && !draft.seed.includes("AC_PUBLIC"));
    assert.equal(draft.jobHistory.filter(j=>j.view.id===source).length,1);
    assert.equal(readRequests().length,priorCalls);
    console.log("PASS same-room report, gaps retained, no spurious checks, existing draft protected, convert and detach without any model call");
  });
  await launch(async page=>{
    await page.getByLabel("引用分析报告").waitFor();
    assert.equal((await current(page)).reportSourceId,source);
    assert.equal(await goal(page).inputValue(),"按分析报告调整布局留白，生成可核对的更改。");
    const generate=button(page,"生成实施计划");
    await capture(page,"delivery-convert");
    await narrow(page,"convert",generate);
    assert.equal(readRequests().length,priorCalls);
    await generate.evaluate(el=>{ el.click(); el.click(); });
    await phase(page,"plan");
    const converted = await runState(page);
    assert.equal(converted.spec.deliveryMode,"implement");
    assert.equal(converted.spec.reportSourceId,source);
    assert.ok(!("reportText" in converted.spec));
    assert.ok(converted.view.id!==source && converted.spec.roomId===room.id);
    const calls=readRequests().slice(priorCalls);
    assert.equal(calls.length,1);
    assert.deepEqual(calls[0].phases,["build","test","review","summary"]);
    assert.ok(calls[0].conversion && calls[0].start===1 && calls[0].end===1);
    assert.ok(!calls[0].previous && !calls[0].inherited);
    assert.match(await page.getByLabel("计划交付概览").innerText(),/已引用分析报告/);
    assert.match(await page.getByLabel("计划交付概览").innerText(),/预计新建\s*0/);
    assert.equal((await current(page)).jobHistory.filter(j=>j.view.id===source).length,1);
    assert.equal(fs.readFileSync(output,"utf8"),"fixture delivered");
    await capture(page,"delivery-direct");
    await button(page,"放弃").click();
    await button(page,"确认放弃").click();
    await page.locator('.board:not([data-phase="plan"])').waitFor();
    assert.equal(readRequests().length,priorCalls+1);
    console.log("PASS restart from referenced draft, full >4k report once, one planning call even on double click, no analysis replay or unapproved writes");
  });
  await launch(async page=>{
    // Recreate the old room format in this temporary profile only. The
    // original grant must not override a subsequently lowered project limit.
    const saved=await current(page);
    const old=structuredClone(saved.jobHistory.find(j=>j.view.id===source));
    delete old.spec.deliveryMode;
    delete old.spec.deliveryStageMap;
    old.spec.stages[0]={...room.workflow.stages[0],pinned:0};
    const check=old.view.tests[0];
    delete check.skipped;
    Object.assign(check,{ok:true,fileCount:0,command:"静态检查",text:"已检查 0 个候选文件。仅检查静态结构，未执行项目代码。"});
    const imported={...saved,job:old,jobHistory:[],deliveryMode:undefined,reportSourceId:undefined,seed:undefined};
    const limited=structuredClone(project);
    limited.config.permission="read";
    await page.evaluate(({imported,limited})=>{
      localStorage.setItem("agentschat.rooms.2",JSON.stringify([imported]));
      localStorage.setItem("agentschat.projects.1",JSON.stringify([limited]));
      localStorage.setItem("agentschat.active-room.1",JSON.stringify(imported.id));
    },{imported,limited});
    await page.reload();
    await phase(page,"done");
    await page.locator(".project-aside .recheck:enabled").waitFor();
    await page.locator(".run-tabs button").filter({hasText:"改动与测试"}).click();
    assert.match(await page.locator(".proof .state").first().innerText(),/未执行/);
    await page.locator(".run-actions .convert-report").click();
    await page.getByLabel("引用分析报告").waitFor();
    const generate=button(page,"生成实施计划");
    assert.ok(await generate.isDisabled());
    assert.match(await page.locator(".compose-project .attention").innerText(),/可写权限/);
    assert.equal((await current(page)).jobHistory[0].view.id,source);
    await capture(page,"delivery-legacy-read");
    await page.getByLabel("项目权限",{exact:true}).selectOption("write");
    assert.ok(await generate.isEnabled());
    assert.equal(readRequests().length,priorCalls+1);
    assert.equal(fs.readFileSync(output,"utf8"),"fixture delivered");
    console.log("PASS legacy report conversion, old empty static check, current permission ceiling and no automated requests");
  });
}
