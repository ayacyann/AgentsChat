// Synthetic provider protocol with a real, one-shot, local Node command.
// Invoked only from the desktop harness in its empty WebView2 and TEMP.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { taskOnly } from "../src/agents/projects/recovery.ts";

export async function verifyExternal({launch,call,project,routes,room,local,stored,phase,capture,readRequests,button,runState}) {
  const directory = local("temp/项目外 资料");
  fs.mkdirSync(directory);
  const base = directory.replaceAll("\\","/");
  const source = base+"/原始 文档.md";
  const dest = base+"/交付结果.txt";
  const counter = base+"/执行次数.txt";
  fs.writeFileSync(source, "AC_SOURCE_OK");
  fs.writeFileSync(base+"/额外依据.md", "AC_EXTRA_OK");
  fs.writeFileSync(dest, "ORIGINAL");
  const command = "const fs=require('node:fs');fs.appendFileSync('执行次数.txt','1');console.log('RECEIPT='+fs.readFileSync('原始 文档.md','utf8'))";
  const cmd = {program:"node",args:["-e",command],cwd:directory};
  fs.writeFileSync(local("local-scope.json"),JSON.stringify({base,source,dest,cmd}));
  project.name = "外部资料权限样本";
  project.config.members.forEach((m,i) => {m.access=i===0 ? "write" : "full";});
  project.config.permission="full";
  const guard = () => {
    assert.equal(fs.readFileSync(source,"utf8"),"AC_SOURCE_OK");
    assert.equal(fs.existsSync(path.join(project.path,"交付结果.txt")),false);
  };
  const checkNoEffects = () => {
    guard();
    assert.equal(fs.existsSync(counter),false);
    assert.equal(fs.readFileSync(dest,"utf8"),"ORIGINAL");
  };
  await launch(async page => {
    assert.ok(!(await stored(page,"projects.1"))?.length);
    await page.evaluate(({project,routes,room}) => {
      for (const [k,v] of Object.entries({"projects.1":[project],"routes":routes,"rooms.2":[room],"active-room.1":room.id}))
        localStorage.setItem("agentschat." + k, JSON.stringify(v));
    },{project,routes,room});
    await page.reload();
    await page.locator(".project-aside .recheck:enabled").waitFor();
    const cap = page.getByLabel("项目权限",{exact:true});
    const lead = page.getByLabel("快速权限 规划员",{exact:true});
    const worker = page.getByLabel("快速权限 资料员",{exact:true});
    assert.equal(await worker.inputValue(),"full");
    assert.equal(await lead.inputValue(),"write");
    for (const permission of ["read","write"]) {
      await cap.selectOption(permission);
      for (const seat of [worker,lead]) {
        assert.equal(await seat.inputValue(),permission);
        assert.ok(await seat.locator('option[value="full"]').isDisabled());
      }
    }
    await cap.selectOption("full");
    assert.equal(await worker.inputValue(),"full");
    assert.equal(await lead.inputValue(),"write");
    await worker.selectOption("read");
    await worker.selectOption("full");
    await page.reload();
    await page.locator(".project-aside .recheck:enabled").waitFor();
    assert.equal(await worker.inputValue(),"full");
    assert.equal(await lead.inputValue(),"write");
    console.log("PASS project caps and independent member grants persisted");
    // This fixture requests a three-stage direct write with an external grant.
    await page.getByLabel("交付模式",{exact:true}).selectOption("implement");
    await page.getByLabel("项目目标").fill("AC_LOCAL_SCOPE 请根据"+directory+"目录下的资料执行核验，写入交付结果。");
    await button(page,"生成计划").click();
    await phase(page,"plan");
    const {spec,view}=await runState(page);
    assert.deepEqual(spec.members.map(m=>m.access),["write","full","full"]);
    assert.ok(spec.stages.every(s=>s.access==="full"));
    assert.equal(view.cells[0].model,2);
    assert.equal(readRequests().length,1);
    assert.equal(readRequests()[0].listed,false);
    const firstCard=page.locator('.plan-task[data-task="0"]');
    assert.equal(await firstCard.locator(".plan-task-toggle").getAttribute("aria-expanded"),"false");
    assert.match(await firstCard.innerText(),/读取 .*外部.*写入 .*外部/);
    assert.match(await firstCard.innerText(),/1 条本机命令待确认/);
    const model=firstCard.getByLabel("任务模型 1",{exact:true});
    assert.ok(await model.isVisible());
    assert.ok(await model.locator('option[value="1"]').evaluate(option=>option.disabled));
    assert.equal(await firstCard.getByLabel("任务权限 1",{exact:true}).inputValue(),"full");
    checkNoEffects();
    await capture(page,"external-collapsed");
    console.log("PASS collapsed plan shows external access and command warning, disallows underprivileged member");
    const approve=button(page,"批准并执行 3 项任务");
    const sheet=page.locator(".external-scope");
    const confirm=button(page,"确认授权并执行");
    await approve.click();
    await sheet.waitFor();
    const text=await sheet.innerText();
    for (const value of ["资料员",source,dest,"node.exe",directory,command]) assert.ok(text.includes(value),value);
    await capture(page,"external-confirm");
    const cdp=await page.context().newCDPSession(page);
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride",{width:820,height:590,deviceScaleFactor:1,mobile:false});
      await confirm.click({trial:true});
      assert.ok(await sheet.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
      await capture(page,"external-confirm-narrow");
    } finally {
      await cdp.send("Emulation.clearDeviceMetricsOverride");
      await cdp.detach();
    }
    await page.keyboard.press("Escape");
    await sheet.waitFor({state:"hidden"});
    await approve.click();
    await button(page,"返回检查").click();
    await sheet.waitFor({state:"hidden"});
    checkNoEffects();
    assert.equal(readRequests().length,1);
    console.log("PASS visible scope, narrow window, Escape and cancel without execution");
    await approve.click();
    await confirm.click();
    await phase(page,"working");
    await page.locator('.board:is([data-phase="preview"],[data-phase="blocked"],[data-phase="failed"],[data-phase="done"])').waitFor({timeout:40000});
    const latest = (await runState(page)).view;
    if (latest.status!=="preview") console.error(latest.status,latest.failures,latest.cells.map(c=>[c.state,c.issue]));
    assert.equal(latest.status,"preview");
    const first=latest.cells[0];
    assert.deepEqual(first.externalReads.map(r=>r.directory),[true,false]);
    assert.equal(first.commandResults.length,1);
    assert.equal(first.commandResults[0].ok,true);
    assert.equal(first.commandResults[0].output,"RECEIPT=AC_SOURCE_OK");
    const rows=readRequests();
    assert.deepEqual(rows.map(r=>r.stage),[0,1,1,1,2,3]);
    assert.ok(rows[3].external && rows[3].command);
    assert.equal(rows[4].candidate,true);
    assert.ok(!rows[5].external && !rows[5].command && !rows[5].full && !rows[5].source);
    const diff=await call(page,"flow_diff",{id:latest.id,path:dest});
    assert.equal(diff.before,"ORIGINAL");
    assert.equal(diff.after,"AC_CANDIDATE_OK");
    assert.equal(fs.readFileSync(counter,"utf8"),"1");
    assert.equal(fs.readFileSync(dest,"utf8"),"ORIGINAL");
    await button(page,"验收并应用 1 个文件").click();
    await button(page,"确认写入").click();
    await phase(page,"done");
    guard();
    assert.equal(fs.readFileSync(dest,"utf8"),"AC_CANDIDATE_OK");
    console.log("PASS live local command exactly once, dynamic directory and file, reviewed preview and confirmed external write");
    for (const lower of ["read","write"]) {
      for (const plane of ["member","project","task","stage"]) {
        const request=structuredClone(spec);
        request.roomId=randomUUID();
        const tasks=structuredClone(view.cells.map(taskOnly));
        if (plane==="project") request.permission=lower;
        if (plane==="member") request.members[1].access=lower;
        if (plane==="task") tasks[0].access=lower;
        if (plane==="stage") request.stages[0].access=lower;
        // Restoring an invalid history is allowed for editing. Authorization
        // must still fail at approval, before any work or new model call.
        const restored=await call(page,"flow_restore_plan",{spec:request,tasks});
        assert.equal(restored.status,"plan");
        const params={id:restored.id,version:restored.version};
        await assert.rejects(call(page,"flow_action",{...params,action:"approve"}),/完全权限|权限不足|无写权限/);
        await call(page,"flow_action",{...params,action:"cancel"});
      }
    }
    assert.equal(readRequests().length,rows.length);
    assert.equal(fs.readFileSync(counter,"utf8"),"1");
    console.log("PASS native checks rejected forged grants at all four ceilings without another request");
  });
  await launch(async page=>{
    await phase(page,"done");
    assert.equal((await runState(page)).view.cells[0].commandResults[0].ok,true);
    assert.equal(fs.readFileSync(counter,"utf8"),"1");
    assert.equal(readRequests().length,6);
    guard();
    console.log("PASS restart retained the receipt and did not execute the command again");
    const spec=structuredClone((await runState(page)).spec);
    spec.roomId=randomUUID();
    spec.members[0].access="full";
    spec.members[1].access="read";
    spec.stages=[{...spec.stages[0],kind:"analysis",pinned:1}];
    spec.deliveryMode="analysis";
    spec.goal="AC_LOCAL_SCOPE LEAD_DISCOVERY 请根据"+directory+"目录下的资料执行只读核验";
    async function settle(view) {
      for (let n=0; n<180 && ["working","planning"].includes(view.status); n++) {
        await delay(125);
        view=await call(page,"flow_status",{id:view.id});
      }
      return view;
    }
    const plan=await settle(await call(page,"flow_plan",{spec}));
    assert.equal(plan.status,"plan",plan.message);
    assert.equal(plan.cells[0].model,1);
    assert.deepEqual(plan.cells[0].reads,[]);
    const done=await settle(await call(page,"flow_action",{id:plan.id,version:plan.version,action:"approve"}));
    assert.equal(done.status,"done",done.message);
    assert.equal(done.cells[0].externalReads[0].path,source);
    const calls=readRequests().slice(6);
    assert.deepEqual(calls.map(r=>r.stage),[0,1,1]);
    assert.ok(calls[0].listed && !calls[0].source && !calls[0].external);
    assert.ok(calls[1].full && !calls[1].source && calls[2].source);
    assert.equal(fs.readFileSync(counter,"utf8"),"1");
    console.log("PASS unrestricted lead sees external names during planning, then reads actual contents only after approval");
  });
}
