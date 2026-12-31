import assert from "node:assert/strict";
import { test } from "node:test";
import { caseCoverage, casePlan, previewRisk, riskReason } from "../src/agents/projects/acceptancePlan.ts";
import { updateView } from "../src/agents/projects/recovery.ts";

function plan() {
  const spec = {
    goal: "完善界面布局", test: "static", permission: "full", members: [{access:"full"},{access:"full"}],
    stages: ["build","test","review"].map(kind => ({kind, access:"full"})),
  };
  const tasks = spec.stages.map(({kind},i) => ({
    taskId: "t"+i, title:kind, stage:i+1, model:i?2:1, accept:"清晰可读", goal:"优化阅读体验",
    reads:[], writes:i?[]:["src/Acceptance.tsx"], criteria:[],
  }));
  return {spec, tasks};
}
const c = {caseName:"missing", input:"{}", expected:"empty",source:"tests/read.test.mjs",required:true};

test("a green process exit alone cannot mark required cases verified", () => {
  const evidence={runId:"id",specVersion:"v",snapshotId:"s"};
  const view={id:"id",specVersion:"v",snapshotId:"s",cells:[
    {stage:1,criteria:[c,{...c,caseName:"extra",required:false}]},
    {stage:1,enabled:false,criteria:[{...c,caseName:"off"}]},
    {stage:3,criteria:[{...c,caseName:"later"}]},
  ]};
  const p={stage:2,ok:true,current:true,evidence,verifiedCases:["other"]};
  const held=caseCoverage(view,p);
  assert.equal(held.state,"unverified");
  assert.equal(held.label,"必测 0/1");
  assert.deepEqual(held.missing.map(m=>m.caseName),["missing","extra"]);
  p.verifiedCases=["missing"];
  assert.equal(caseCoverage(view,p).state,"done");
  assert.equal(caseCoverage(view,p).label,"必测 1/1");
  assert.equal(caseCoverage(view,{...p,stage:4}).label,"必测 1/2");
  for(const key of Object.keys(evidence)) {
    assert.equal(caseCoverage(view,{...p,evidence:{...evidence,[key]:"stale"}}).state,"unverified");
  }
  assert.equal(caseCoverage(view,{...p,skipped:true}).state,"skipped");
  assert.equal(caseCoverage(view,{...p,ok:false}).state,"failed");
  const failed = {...p,ok:false,failedCases:["missing","off","later"]};
  const outcome = caseCoverage(view,failed);
  assert.deepEqual(outcome.verified,[]);
  assert.deepEqual(outcome.failed.map(c=>c.caseName),["missing"]);
  assert.deepEqual(outcome.missing.map(c=>c.caseName),["extra"]);
  assert.deepEqual(caseCoverage(view,{...failed,evidence:{...evidence,runId:"old"}}).failed,[]);
  assert.deepEqual(caseCoverage(view,{...p,current:false}).missing,[]);
});

test("approval distinguishes an acceptance example from its execution and independent review", () => {
  const {spec,tasks} = plan();
  assert.equal(casePlan(spec, tasks).blocked,false);
  const t = {...tasks[0],goal:"严格保持 schema.ts 旧数据兼容，区分未覆盖和未验证"};
  assert.equal(riskReason(spec,t), "数据格式与兼容性");
  tasks[0] = previewRisk(spec,t,tasks[0]);
  let result = casePlan(spec,tasks);
  assert.deepEqual(result.missing,[0]);
  assert.ok(result.choose && result.blocked);
  assert.equal(result.suggested,"node");
  tasks[0].writes.push(c.source);
  tasks[0].criteria=[{...c,required:false}];
  result=casePlan(spec,tasks);
  assert.deepEqual(result.missing,[]);
  assert.ok(result.choose && result.blocked);
  assert.deepEqual(result.files,[c.source]);
  spec.test="node";
  assert.equal(casePlan(spec,tasks).blocked,false);
  tasks[2].enabled=false;
  assert.match(casePlan(spec,tasks).problem,/独立审查/);
  tasks[2].enabled=true;
  tasks[1].enabled=false;
  assert.match(casePlan(spec,tasks).problem,/运行检查/);
  tasks[1].enabled=true;
  tasks[1].access="read";
  assert.match(casePlan(spec,tasks).problem,/完全权限/);
  tasks[0].enabled=false;
  assert.ok(!casePlan(spec,tasks).blocked);
  assert.ok(casePlan(spec,tasks,"node").blocked);
});

test("same high-risk signals apply to manual edits and never affect a read-only analysis", () => {
  const {spec,tasks} = plan();
  for (const [word,reason] of [["修改权限","权限与鉴权"],["并发写冲突","并发写入"],
      ["跨模块契约","跨模块契约"],["SCHEMA.ts","数据格式与兼容性"]]) {
    const edit = {...tasks[0],accept:word};
    assert.equal(riskReason(spec,edit),reason);
    const marked=previewRisk(spec,edit,tasks[0]);
    assert.ok(marked.highRisk);
    assert.ok(!previewRisk(spec,{...marked,accept:"只调文字颜色"},marked).highRisk);
    assert.ok(!previewRisk(spec,{...edit,writes:[]},tasks[0]).highRisk);
    assert.ok(!previewRisk(spec,{...marked,enabled:false},marked).highRisk);
  }
});

test("invalid, duplicate and missing test cases cannot enable approval", () => {
  const {spec,tasks}=plan();
  spec.test="python";
  tasks[0].writes.push(c.source);
  for (const bad of [{...c,source:"missing.py"},{...c,expected:" "},{...c,caseName:"x\ny"},{...c,input:"x".repeat(251)}]) {
    tasks[0].criteria=[bad];
    assert.deepEqual(casePlan(spec,tasks).missing,[0]);
  }
  tasks[0].criteria=[c,c];
  assert.deepEqual(casePlan(spec,tasks).missing,[0]);
  for (const [source,recipe] of [["test_old.py","python"],["tests/compat.rs","cargo"],["app.test.js","node"]]) {
    tasks[0].writes=[source];
    tasks[0].criteria=[{...c,source}];
    const result=casePlan({...spec,test:"static"},tasks);
    assert.equal(result.suggested,recipe);
    assert.equal(result.choose,true);
  }
});

test("existing test files determine the one-run choice before the implementation language", () => {
  const {spec,tasks}=plan();
  const source="test_missing.py";
  tasks[0].writes.push(source);
  tasks[0].criteria=[{...c,source}];
  const found=casePlan(spec,tasks);
  assert.equal(found.matched,"python");
  assert.equal(found.suggested,"python");
  assert.match(casePlan({...spec,test:"node"},tasks).problem,/无法覆盖/);
  assert.ok(!casePlan({...spec,test:"python"},tasks).blocked);
  tasks[0].writes.push(c.source);
  tasks[0].criteria.push({...c,caseName:"two"});
  assert.match(casePlan(spec,tasks).problem,/无法覆盖/);
  tasks[0].criteria[1].source="E:/outside.test.mjs";
  tasks[0].reads.push("E:/outside.test.mjs");
  assert.deepEqual(casePlan(spec,tasks).missing,[0]);
});

test("a validated plan consumes its own draft once, keeping later edits during polling", () => {
  const {spec,tasks}=plan();
  const view={id:"a",version:4,status:"plan",cells:tasks};
  const draft=tasks.map(t=>({...t,accept:"保留手工验收条件"}));
  let job=updateView({view,spec,draft},{...view,version:5,acceptanceRevision:5,cells:draft});
  assert.equal(job.draft,undefined);
  assert.equal(job.view.cells[0].accept,"保留手工验收条件");
  job={...job,draft};
  assert.equal(updateView(job,{...job.view}).draft,draft);
  assert.equal(updateView(job,{...job.view,version:6,message:"仅状态变化"}).draft,draft);
  assert.equal(updateView(job,{...job.view,version:6,cells:tasks.map(t=>({...t,taskId:t.taskId+"-new"}))}).draft,undefined);
});
