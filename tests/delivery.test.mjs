import test from "node:test";
import assert from "node:assert/strict";
import { reconcileMessage, restoreMessages, sameTarget } from "../src/agents/projects/delivery.ts";
import { mergeAppendMessages } from "../src/agents/projects/schema.ts";

const target = { projectId:"p",roomId:"a",runId:"r",nextPlan:false };
const item = { id:"1", text:"重复要求", target, time:1, status:"processing" };
const receipt = { id:"1", time:3, sentAt:1, runId:"r", status:"applied" };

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
test("no replay on lost response, receipt for another run or timestamp", () => {
  for(const p of [undefined,{...receipt,runId:"z"},{...receipt,sentAt:10}])
    assert.equal(reconcileMessage(item,p,"r")[0].status,"unknown");
  assert.deepEqual(reconcileMessage(item,receipt,"r"),[]);
  const next = {...item,target:{...target,nextPlan:true}};
  assert.equal(reconcileMessage(next,{...receipt,needsPlan:true},"r")[0].status,"nextPlan");
  assert.deepEqual(reconcileMessage(next,{...receipt,needsPlan:true,successor:"s"},"s"),[]);
});
test("late receipt cannot reverse terminal status or guidance adoption", () => {
  const started = {...receipt,guidance:"queued"};
  const adopted = {...receipt,guidance:"adopted",updated:5};
  assert.deepEqual(mergeAppendMessages([started],[adopted],[started],[{...receipt,status:"failed"}]),[adopted]);
});
