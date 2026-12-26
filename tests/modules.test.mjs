import { test } from "node:test";
import assert from "node:assert/strict";
import { assignModule, moduleLayout, moduleWarning, prerequisites } from "../src/agents/projects/modules.ts";
import { taskOnly, recoverAssignments } from "../src/agents/projects/recovery.ts";
import { getSpec, initialConfig, presets } from "../src/agents/projects/schema.ts";
import { fromMagpie } from "../src/agents/engines.ts";

const flow = presets.find(f => f.id === "develop");
const routes = ["dev","audit"].map(n => fromMagpie("direct", "fixture/"+n, n, "http://127.0.0.1/v1"));
const project = {id:"p",path:"C:/demo",config:initialConfig(routes,flow.id)};
const base = getSpec(project,flow,"导出",{},"r");
const spec = {...base,moduleMode:true};
const jobs = ["a.txt","b.txt","index.json",""].map((path,i) => ({
  taskId:String(i+1), stage:path?1:3, model:path?1:2, reads:[],writes:path?[path]:[], after:[],
}));
const grouped = ["导出","导出","索引"].reduce((tasks,name,i)=>assignModule(tasks,i,name),jobs);
grouped[3] = {...grouped[3],integration:{criterion:"核对清单",index:{path:"index.json",exportModule:"导出"}}};

test("flat plans remain default and grouping uses existing tasks without new privileges",()=>{
  assert(!base.moduleMode);
  assert.equal(moduleWarning(base,jobs),"");
  assert.equal(moduleLayout(jobs).size,0);
  assert.equal(moduleWarning(spec,grouped),"");
  assert.match(moduleWarning(base,grouped),/未启用/);
  assert.deepEqual([...moduleLayout(grouped)],[["导出",[0,1]],["索引",[2]]]);
  const scope = t => [t.taskId,t.stage,t.model,t.reads,t.writes,t.after];
  assert.deepEqual(grouped.map(scope),jobs.map(scope));
  assert.deepEqual(grouped.slice(0,3).map(t=>t.module.owner),[false,true,true]);
  assert.deepEqual(prerequisites(grouped,1),[1]);
  assert.deepEqual(prerequisites(grouped,3),[1,2,3]);
  const changed = assignModule(grouped,1,"索引");
  assert.deepEqual(prerequisites(changed,1),[]);
  assert.deepEqual(prerequisites(changed,2),[2]);
  assert.deepEqual(changed.slice(0,3).map(t=>t.module.owner),[true,false,true]);
  assert.equal(assignModule(changed,1,"")[1].module,undefined);
  assert.equal(grouped[1].module.name,"导出");
});
test("a combined review must be independent, after all children and for the other module's index",()=>{
  const warn = (i,patch)=>moduleWarning(spec,grouped.map((t,n)=>n===i?{...t,...patch}:t));
  assert.match(warn(3,{model:1}),/独立成员/);
  assert.match(warn(3,{stage:1}),/之后/);
  assert.match(warn(0,{enabled:false}),/停用/);
  assert.match(warn(3,{integration:undefined}),/判据/);
  assert.match(warn(3,{integration:{criterion:"x",index:{exportModule:"索引",path:"index.json"}}}),/另一模块/);
  assert.match(moduleWarning(spec,assignModule(assignModule(grouped,1,""),2,"")),/至少/);
});
test("restore carries scope and criteria, never acceptance or pauses, and mode change requires approval",()=>{
  const cells=grouped.map(t=>({...t,state:"done",evidence:{accepted:true},review:{decision:"pass"},paused:true}));
  const job={spec,view:{cells,modules:[{state:"integrated"}]}};
  const next=recoverAssignments(project,flow,job,"r");
  assert.equal(next.problem,"");
  assert(next.changed);
  assert.equal(recoverAssignments({...project,config:{...project.config,moduleMode:true}},flow,job,"r").changed,false);
  assert.deepEqual(next.entries[0].task.module,grouped[0].module);
  assert.deepEqual(taskOnly(cells[3]).integration,grouped[3].integration);
  assert(next.entries.every(({task})=>!["review","evidence","state","paused"].some(key=>key in task)));
});
