import test from "node:test";
import assert from "node:assert/strict";
import { hasDeliveryIdentity, noticeExpanded, reconcileMessage, restoreMessages, sameTarget, retirePriorMessages, queuedTarget } from "../src/agents/projects/delivery.ts";
import { describeEntryPaths, entryGoal, mergeAppendMessages } from "../src/agents/projects/schema.ts";
import { guidanceLabel, incrementalDraft } from "../src/agents/projects/delivery.ts";

const target = { projectId:"p",roomId:"a",runId:"r",nextPlan:false };
const item = { id:"1", text:"重复要求", target, time:1, status:"processing" };
const receipt = { id:"1", time:3, sentAt:1, runId:"r", status:"applied" };

test("execution notices distinguish actual dispatch, unresolved approvals and optional extra scope", () => {
  const requested = { ...receipt, execution:"resumed", notice:"已恢复派发", guidance:"adopted", incremental:true };
  assert.equal(guidanceLabel(requested,false),"已恢复派发 · 已交给后续任务");
  assert.equal(guidanceLabel({...receipt,execution:"blocked",notice:"原调用待确认"},false),"原调用待确认");
  assert.equal(guidanceLabel({...receipt,guidance:"queued"},false),"主控已回复 · 等待后续任务采用");
  const view = { id:"r", cells:[{state:"done",title:"已修改标题"},{state:"failed",title:"不曾交付"}],
    conversation:[{role:"user",messageId:"1",text:"请继续执行并打包", imageIds:["figure"]}] };
  const draft = incrementalDraft(view,requested);
  assert.match(draft.text,/已修改标题/);
  assert.match(draft.text,/请继续执行并打包/);
  assert.doesNotMatch(draft.text,/不曾交付/);
  assert.deepEqual(draft.ids,["figure"]);
  const long = "继续执行" + "甲".repeat(3996);
  const full = incrementalDraft({ ...view, conversation:[{...view.conversation[0],text:long}] }, requested);
  assert.equal(full.text, long);
  assert.equal(incrementalDraft(view,{...requested,runId:"other"}), undefined);
  assert.equal(incrementalDraft(view,receipt), undefined);
});

test("suggest entry detection for UI work only, including an explicit no-reading boundary", () => {
  for (const goal of ["美化排版","修正前端入口","update UI theme","修复 pane.css"]) assert.equal(entryGoal(goal),true);
  for (const goal of ["汇总数字","纯文本讨论界面","不读文件，介绍 CSS","不要读取项目，给出排版建议"]) assert.equal(entryGoal(goal),false);
});

test("the entry summary keeps styles separate from the page and linked modules", () => {
  const summary = "本机识别的页面入口 index.html · 关联样式 style.css";
  assert.deepEqual(describeEntryPaths(["index.html", "style.css"]), {
    summary, styles: ["style.css"], modules: [],
  });
  for (const links of [["style.css", "src/main.tsx"], ["src/main.tsx", "style.css"]]) {
    assert.deepEqual(describeEntryPaths(["index.html", ...links, "src/App.tsx"]), {
      summary, styles: ["style.css"], modules: ["src/main.tsx", "src/App.tsx"],
    });
  }
  const styles = ["theme.less", "theme.SCSS", "theme.sass"];
  assert.deepEqual(describeEntryPaths(["index.html", ...styles]), {
    summary: "本机识别的页面入口 index.html · 关联样式 3 项", styles, modules: [],
  });
  assert.equal(describeEntryPaths(["index.html", "main.js"]).summary, "本机识别的页面入口 index.html");
  assert.equal(describeEntryPaths(["style.css"]).summary, "未确认页面入口 · 关联样式 style.css");
  assert.equal(describeEntryPaths([]), undefined);
  assert.equal(describeEntryPaths(), undefined);
});

test("only unsent siblings of the confirmed origin follow a plan successor", () => {
  const first = {...item,target:{...target,nextPlan:true}};
  const sibling = {...first,id:"2",time:2,lead:"lead",status:"queued",imageIds:["pic"],allowPlanner:true};
  const next = {...target,runId:"next"};
  const ack = {...receipt,needsPlan:true,successor:next.runId};
  const view = {id:next.runId,projectId:"p",roomId:"a",sourceRunId:"r",status:"planning",appendMessages:[ack]};
  const forward = (options={}) => queuedTarget(options.item || sibling,options.target || next,
    {...view,...options.view},options.lead || "lead",options.first || first);
  assert.deepEqual(forward(),{...sibling,target:next,noticeRun:"next"});
  for (const status of ["processing","failed","unsent","unknown","stopped","nextPlan","archived"]) {
    const existing = {...sibling,status};
    assert.equal(forward({item:existing}),existing);
  }
  for (const diff of [{lead:"other"},{view:{roomId:"b"}},{view:{projectId:"other"}},
    {view:{sourceRunId:"different"}},{view:{appendMessages:[]}},{first:{...first,id:"other"}},
    {item:{...sibling,target:{...sibling.target,retryOf:"expired"}}},
    ...[{sentAt:2},{runId:"bad"},{id:"other"},{status:"unknown"},{needsPlan:false},{successor:"x"}]
      .map(overrides=>({view:{appendMessages:[{...ack,...overrides}]}}))]) {
    const held = forward(diff);
    assert.equal(held.status,"unsent");
    assert.deepEqual(held.imageIds,["pic"]);
    assert.equal(held.id,sibling.id);
  }
});
test("waiting messages survive natural completion but never start a run after a stop or changed lead", () => {
  const waiting = {...item,lead:"lead",status:"queued"};
  const destination = {...target,nextPlan:true};
  for (const status of ["done","partial","cancelled","interrupted","saved","failed"]) {
    const result = queuedTarget(waiting,destination,{id:"r",status},"lead");
    assert.equal(result.status,["done","partial"].includes(status) ? "queued" : "unsent");
  }
  assert.equal(queuedTarget(waiting,target,{id:"r",status:"working"},"another").status,"unsent");
});
test("only a bound preflight rejection can return pictures to the composer", () => {
  const picture = {...item,imageIds:["sample"]};
  const blocked = {...receipt,status:"failed",imageNotSent:true};
  assert.equal(reconcileMessage(picture,blocked,"r")[0].status,"unsent");
  assert.equal(reconcileMessage(item,blocked,"r")[0].status,"failed");
  for (const diff of [{status:"unknown"},{sentAt:2},{id:"lost"},{runId:"wrong"}]) {
    assert.equal(reconcileMessage(picture,{...blocked,...diff},"r")[0].status,"unknown");
  }
});

test("elapsed time, missing target and switching rooms never requeue an intent", () => {
  assert.equal(restoreMessages([item],target)[0].status,"unknown");
  assert.equal(restoreMessages([{...item,target:undefined}],target)[0].status,"unknown");
  const waiting = {...item,status:"queued"};
  assert.equal(restoreMessages([waiting],target)[0].status,"queued");
  for(const diff of [{projectId:"q"},{runId:"s"},{roomId:"b"},{nextPlan:true}]) {
    assert(!sameTarget(target,{...target,...diff}));
    assert.equal(restoreMessages([waiting],{...target,...diff})[0].status,"unknown");
  }
});
test("legacy records without a complete identity stay out of automatic delivery", () => {
  assert.equal(hasDeliveryIdentity(target), true);
  for (const field of ["runId", "projectId", "roomId"]) {
    assert.equal(hasDeliveryIdentity({ ...target, [field]: "" }), false, field);
  }
  assert.equal(hasDeliveryIdentity(undefined), false);
  const legacy = restoreMessages([{ ...item, target: { ...target, projectId: "" } }], target);
  assert.equal(legacy[0].status, "unknown");
});
test("no replay on lost response, receipt for another run or timestamp", () => {
  for(const p of [undefined,{...receipt,runId:"z"},{...receipt,sentAt:10}])
    assert.equal(reconcileMessage(item,p,"r")[0].status,"unknown");
  assert.deepEqual(reconcileMessage(item,receipt,"r"),[]);
  const next = {...item,target:{...target,nextPlan:true}};
  assert.equal(reconcileMessage(next,{...receipt,needsPlan:true},"r")[0].status,"nextPlan");
  assert.deepEqual(reconcileMessage(next,{...receipt,needsPlan:true,successor:"s"},"s"),[]);
});
test("folding a receipt is reversible across reloads, isolated by run, and never replays", () => {
  const unknown = { ...item, status:"unknown" };
  assert.ok(noticeExpanded([unknown], "r"));
  const folded = restoreMessages([{...unknown, folded:true, noticeRun:"r"}],target);
  assert.ok(!noticeExpanded(folded, "r"));
  assert.equal(folded[0].text, item.text);
  assert.equal(folded[0].status, "unknown");
  const restored = restoreMessages([unknown], {...target,runId:"restored"});
  assert.ok(!noticeExpanded(restored, "restored"));
  assert.equal(restored[0].status, "unknown");
  assert.ok(noticeExpanded([{...restored[0],folded:false,noticeRun:"restored"}], "restored"));
  assert.ok(noticeExpanded([...folded,{...item,id:"2",status:"queued"}],"r"));
  assert.deepEqual(reconcileMessage(folded[0],receipt,"r"),[]);
});
test("late receipt cannot reverse terminal status or guidance adoption", () => {
  const started = {...receipt,guidance:"queued"};
  const adopted = {...receipt,guidance:"adopted",updated:5};
  assert.deepEqual(mergeAppendMessages([started],[adopted],[started],[{...receipt,status:"failed"}]),[adopted]);
});
test("an actual restart retires only older deliveries in this room, even after multiple plan restores", () => {
  const original = {...item,status:"unknown",noticeRun:"new",folded:false};
  const current = {...target,runId:"new"};
  const history = [{view:{id:"r"}},{view:{id:"second"}}];
  const queue = [
    original,
    {...item,id:"2",target:{...target,runId:"second"},status:"queued"},
    {...item,id:"3",target:current,status:"unknown"},
    {...item,id:"4",target:current,status:"queued"},
    {...item,id:"5",target:{...target,roomId:"b"}},
    {...item,id:"6",target:{...target,projectId:"other"}},
    {...item,id:"7",target:undefined},
  ];
  for (const status of ["planning","plan","interrupted","saved","cancelled","failed"]) {
    assert.deepEqual(retirePriorMessages(queue,current,{id:"new",status,calls:1},history),queue);
  }
  const retired = retirePriorMessages(queue,current,{id:"new",status:"working"},history);
  assert.deepEqual(retired.slice(2),queue.slice(2));
  assert.deepEqual(retired.slice(0,2).map(m => m.status),["archived","archived"]);
  assert.equal(retired[0].text,original.text);
  assert.equal(retired[0].target.runId,"r");
  assert.ok(!noticeExpanded(retired.slice(0,2),"new"));
  assert.ok(noticeExpanded(retired,"new"));
  assert.equal(restoreMessages(JSON.parse(JSON.stringify(retired)),current)[0].status,"archived");
  assert.deepEqual(reconcileMessage(retired[0],undefined,"new"),[retired[0]]);
  assert.deepEqual(retirePriorMessages(retired,current,{id:"new",status:"working"},history),retired);
});
test("background completion, direct resume and old saves retire stale notices without inferring execution from a plan", () => {
  const old = {...item,status:"unknown"};
  const current = {...target,runId:"new"};
  for (const view of [
    {status:"working",sourceRunId:"r"},
    {status:"paused"},
    {status:"preview"},
    {status:"done"},
    {status:"interrupted",offlineFrom:"working"},
    {status:"failed",snapshotId:"confirmed-snapshot"},
    {status:"cancelled",stage:1},
  ]) {
    const records = retirePriorMessages([old],current,{...view,id:"new"},view.sourceRunId ? [] : [{view:{id:"r"}}]);
    assert.equal(records[0].status,"archived",view.status);
  }
  const previous = {view:{id:"r",conversation:[{messageId:old.id,role:"user",text:old.text}]}};
  assert.deepEqual(retirePriorMessages([old],current,{id:"new",status:"working"},[previous]),[]);
  assert.deepEqual(retirePriorMessages([old],current,{id:"new",status:"working"},[]),[old]);
});
test("deterministic replan failure is terminal and exposes a safe retry path", () => {
  const failed = reconcileMessage(item, {
    ...receipt,
    status: "failed",
    error: "测试工作流需要在读取清单中列出至少一份已有的源文件或测试文件",
  }, "r");
  assert.equal(failed.length, 1);
  assert.equal(failed[0].status, "failed");
  assert.match(failed[0].error, /读取清单/);
  const restored = restoreMessages([{ ...item, status: "failed", error: failed[0].error }], target);
  assert.equal(restored[0].status, "failed");
});
