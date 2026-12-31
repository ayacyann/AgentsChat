import assert from "node:assert/strict";
import { test } from "node:test";
import { canRecheckWritten, writtenRecheck } from "../src/agents/projects/writtenRecheck.ts";
import { casePlan } from "../src/agents/projects/acceptancePlan.ts";

function sample() {
  const members = Array.from({length: 4}, (_,i) => ({
    access: "full", route: { id: "member-"+i, model: "synthetic-"+i, engine:"direct", base:"http://127.0.0.1", auth:"none" }
  }));
  const spec = { main:1, members, permission:"full", test:"static", root:"synthetic", roomId:"room",
    projectId:"project", goal:"检查示例交付", stages:[{kind:"build"},{kind:"test"},{kind:"review"}] };
  const cells = [1,2,3].map(n => {
    const file = "tests/acceptance-"+n+".test.mjs";
    return { title:"模块 "+n, accept:"满足要求", stage:1, model:1, reads:["C:/unrelated.txt"],
      writes:[n+".ts", n+".css", file, ...(n===3 ? ["extra.ts"] : [])],
      commands:[{program:"old"}], output:"NOT_ACCEPTED", taskId:"old-id-"+n,
      criteria:[1,2,3].map(k=>({caseName:n+"-"+k, source:file, required:true, input:"{ }", expected:"empty"})) };
  });
  const changes = cells.flatMap(c=>c.writes).map(path=>({path,author:1,nature:"modify",binary:false}));
  cells.push({stage:3,model:2,writes:[],reads:[],output:"OLD_REVIEW_FAILED"});
  const view = {status:"interrupted",offlineFrom:"needsAction",previewWritten:true,filesApplied:false,
    changes,cells,contributions:[{path:changes[0].path, member:2,current:false}]};
  return {view,spec};
}

test("offline written files produce a fresh read-only plan and keep required checks without old execution permissions",()=>{
  const old = sample();
  const before = structuredClone(old);
  const {spec,tasks} = writtenRecheck(old,{...old.spec,deliveryMode:"implement",agentContext:{secret:["OLD_HISTORY"]},brief:{refs:[1]}});
  assert.equal(canRecheckWritten(old.view),true);
  assert.deepEqual(old,before);
  assert.equal(tasks.length,6);
  assert.deepEqual(spec.stages.map(s=>s.kind),["analysis","test","review","summary"]);
  assert.equal(spec.stages[2].pinned,3);
  assert.equal(tasks.at(-2).model,3);
  assert.equal(tasks.at(-2).reads.length,10);
  assert.equal(tasks.at(-1).model,1);
  assert.ok(tasks.every(t=>!t.writes.length && !t.commands.length && !t.taskId));
  assert.doesNotMatch(JSON.stringify([spec,tasks]), /NOT_ACCEPTED|OLD_HISTORY|unrelated\.txt|OLD_REVIEW_FAILED/);
  const pending = casePlan(spec,tasks);
  assert.equal(pending.choose,true);
  assert.equal(pending.problem,"");
  assert.equal(pending.planned.length,9);
  assert.equal(pending.matched,"node");
  assert.equal(casePlan({...spec,test:"node"},tasks,"node").blocked,false);
});

test("no recheck across projects, live ownership, ambiguous writes, unknown authors, external files or aliased reviewers",()=>{
  for (const changes of [{filesApplied:true},{status:"needsAction"},{previewWritten:false},{offlineFrom:"applying"},{offlineFrom:"stopping"}])
    assert.ok(!canRecheckWritten({...sample().view,...changes}));
  for (const key of ["projectId","roomId","root"]) {
    const job=sample();
    assert.throws(()=>writtenRecheck(job,{...job.spec,[key]:"other"}),/原项目/);
  }
  for (const change of [{path:"../escape"},{path:"C:/escape"},{binary:true},{nature:"delete"},{author:77}]) {
    const job = sample();
    Object.assign(job.view.changes[0], change);
    assert.throws(()=>writtenRecheck(job,job.spec));
  }
  const job = sample();
  const base = structuredClone(job.spec);
  base.members[2].route.model=base.members[0].route.model;
  base.members.pop();
  assert.throws(()=>writtenRecheck(job,base),/审查成员/);
  const current = structuredClone(job.spec);
  current.stages[2].pinned=1;
  assert.throws(()=>writtenRecheck(job,current),/审查成员/);
});
