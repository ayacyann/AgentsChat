import test from "node:test";
import assert from "node:assert/strict";
import { fromClient } from "../src/agents/engines.ts";
import { getSpec, initialConfig, needsFullAccess, presets, restoreWorkflow, taskAccess } from "../src/agents/projects/schema.ts";
import { taskOnly } from "../src/agents/projects/recovery.ts";

const flow = presets.find(f=>f.id==="general");
const levels = ["read","write","full"];
const path = "E:/资料 目录/研究.md";
function setup() {
  const config = initialConfig([1,2].map(id=>fromClient("codex","local-test-"+id,"route-"+id)),flow.id);
  config.members[0].access="write";
  config.members[1].access="full";
  config.permission="full";
  return {id:"synthetic",path:"C:/project",config};
}
test("project ceilings apply independently to lead and worker without raising lower grants",()=>{
  const project=setup();
  const original=structuredClone(flow);
  for (const permission of levels) {
    project.config.permission=permission;
    const spec=getSpec(project,flow,"compare sources");
    assert.deepEqual(spec.members.map(m=>m.access),[permission==="read"?"read":"write",permission]);
    assert.deepEqual(project.config.members.map(m=>m.access),["write","full"]);
    if (permission==="full") {
      for (const [i,stage] of spec.stages.entries()) {
        assert.equal(stage.access,"full");
        const item={stage:i+1,reads:[],writes:[]};
        assert.equal(taskAccess(spec,item,spec.members[1]),"full");
        assert.equal(taskAccess(spec,{...item,access:"full"},spec.members[0]),"write");
      }
    }
  }
  assert.deepEqual(flow,original);
});
test("full preset snapshots match the original workflow and never broaden an edited stage",()=>{
  const project=setup();
  const spec=getSpec(project,flow,"inspect");
  assert.equal(restoreWorkflow(project,presets,{id:"r",job:{spec}}).id,flow.id);
  const edited=structuredClone(flow);
  edited.stages[0].access="read";
  assert.equal(getSpec(project,edited,"inspect").stages[0].access,"read");
  const reordered={...flow,stages:flow.stages.map(s=>Object.fromEntries(Object.entries(s).reverse()))};
  assert.equal(getSpec(project,reordered,"inspect").stages[0].access,"full");
});
test("custom stage and task ceilings always narrow project access, including restored assignments",()=>{
  const project=setup();
  const custom={...structuredClone(flow),id:"private-workflow"};
  const task={stage:1,model:2,reads:[path],writes:["result.txt"]};
  for (const p of levels) for (const m of levels) for (const s of levels) for (const t of levels) {
    project.config.permission=p;
    project.config.members[1].access=m;
    custom.stages[0].access=s;
    const spec=getSpec(project,custom,"read files");
    assert.equal(taskAccess(spec,{...task,access:t},spec.members[1]),levels[Math.min(...[p,m,s,t].map(l=>levels.indexOf(l)))]);
  }
});
test("a restored plan keeps proposed commands and external paths, never a receipt or a live authorization",()=>{
  const task={taskId:"w",stage:1,model:2,reads:["data.md"],writes:[]};
  assert.equal(needsFullAccess(task),false);
  for (const name of [path,"C:\\docs\\foo.md","/tmp/doc.txt","\\\\share\\a"]) {
    assert.equal(needsFullAccess({...task,reads:[name]}),true);
    assert.equal(needsFullAccess({...task,writes:[name]}),true);
  }
  const commands=[{program:"node",args:["--version"],cwd:"E:/docs"}];
  const draft=taskOnly({...task,commands,commandResults:[{ok:true}],externalReads:[{path}],snapshotId:"old"});
  assert.ok(needsFullAccess(draft));
  assert.deepEqual(draft.commands,commands);
  for(const k of ["commandResults","externalReads","snapshotId"]) assert.ok(!(k in draft));
});
