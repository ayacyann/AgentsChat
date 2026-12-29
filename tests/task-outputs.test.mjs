import test from "node:test";
import assert from "node:assert/strict";
import { currentTaskFrame, taskDisplay, taskOutputs } from "../src/agents/projects/taskOutputs.ts";
import { projectPreview } from "../src/agents/monitorState.ts";

const reply = (attempt, text, evidenceId) => ({
  kind: "reply", attempt, time: attempt*10+2, text, accepted: true,
  evidence: { evidenceId, snapshotId: "same-candidate" },
});
const old = reply(1,"原答复","A");
const identical = reply(2,"同样的结论","B");
const current = reply(3,"同样的结论","C");
const events = ["read","runtime","checkpoint"].map(kind=>({kind, text: "记录 "+kind, attempt: 2}));
const cell = {state:"done", started:30, attempt:3, actual:"fixture", output:current.text, evidence:current.evidence,
  responses:[old,events[0],identical,events[1],events[2],current]};

test("the current reply is shown once, prior identical attempts remain, and events are not answers", () => {
  const before=structuredClone(cell);
  assert.deepEqual(taskOutputs(cell),{result:current.text,history:[identical,old],events});
  assert.deepEqual(cell,before);
  // Rejected or incomplete evidence does not change which response is current.
  for (const state of ["unverified","rejected"]) {
    const display=taskOutputs({...cell,state,responses:[old,{...current,accepted:false}]});
    assert.deepEqual(display,{result:current.text,history:[old],events:[]});
  }
  const explicit={...current,kind:"history",text:"过期答复"};
  const stale=taskOutputs({...cell,responses:[current,explicit]});
  assert.deepEqual(stale.history,[explicit]);
});

test("legacy output and reply-only profiles survive reload without promoting superseded evidence", () => {
  assert.equal(taskOutputs({state:"done",output:old.text}).result,old.text);
  const legacy={kind:"reply",text:"\n同样的结论\r\n",attempt:3};
  assert.deepEqual(taskOutputs({state:"done",attempt:3,output:current.text,responses:[identical,legacy]}),
    {result:current.text,history:[identical],events:[]});
  assert.deepEqual(taskOutputs({...cell,output:"",responses:[old,current]}),
    {result:current.text,history:[old],events:[]});
  assert.deepEqual(taskOutputs({...cell,output:"",responses:[old]}),
    {result:"",history:[old],events:[]});
  assert.deepEqual(taskOutputs({state:"failed",output:"",responses:[old,...events]}),
    {result:"",history:[old],events});
});

test("rework clears the upper slot but preserves prior replies and ignores late live frames", () => {
  const previous={mode:"finished",started:31,round:7};
  for (const state of ["pending","queued","busy"]) {
    const next={...cell,state,started:40,attempt:4,output:"",evidence:undefined};
    assert.equal(currentTaskFrame(next,previous),undefined);
    assert.deepEqual(taskOutputs(next),{result:"",history:[current,identical,old],events});
  }
  const retry={mode:"cli",started:42,round:12};
  assert.equal(currentTaskFrame({...cell,state:"busy",started:40,attempt:4},retry),retry);
  assert.equal(currentTaskFrame(cell,retry),undefined);
  assert.equal(currentTaskFrame(cell,previous),previous);
  const archived=taskOutputs({state:"pending",output:"只有旧版记录",responses:[]});
  assert.equal(archived.result,"");
  assert.equal(archived.history[0].text,"只有旧版记录");
});

test("verified output wins over clipped or different previews without losing other request information", () => {
  const report="首段\n\n"+"中间内容".repeat(4000)+"\n\n末段";
  const body=projectPreview(JSON.stringify({summary:report,tests:["额外检查"]}));
  assert.deepEqual(taskDisplay(body,report,false),{body,alternate:""});
  assert.equal(body.split("末段").length-1,1);
  assert.match(body,/额外检查/);
  for (const [preview, clipped] of [["首段…末段",true],["仅当前请求的附加说明",false]]) {
    assert.deepEqual(taskDisplay(preview,report,clipped),{body:report,alternate:preview});
  }
  assert.deepEqual(taskDisplay("正在接收","",false),{body:"正在接收",alternate:""});
});
