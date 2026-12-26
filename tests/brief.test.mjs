import { test } from "node:test";
import assert from "node:assert/strict";
import { blank, toggle, missingFields } from "../src/agents/projects/brief.ts";
import { getSpec, initialConfig, presets } from "../src/agents/projects/schema.ts";
import { recoverAssignments } from "../src/agents/projects/recovery.ts";

const flow=presets[0];
const project={id:"p",name:"同名",path:"C:/demo",config:initialConfig([],flow.id)};
const history={person:[{text:"此前的完整公开历史"}]};
const selection={compact:true,refs:[{id:"choice",version:1,fiction:"approved"}]};
test("only a confirmed reference leaves the room, never a frontend completion claim",()=>{
  const old=getSpec(project,flow,"原目标",history,"r");
  const next=getSpec(project,flow,"本轮原文",history,"r",selection);
  assert.deepEqual(next.brief,{compact:true,refs:[{id:"choice",version:1}]});
  assert.deepEqual(next.agentContext,{});
  assert.equal(next.goal,"本轮原文");
  assert.equal(old.agentContext.person[0].text,"此前的完整公开历史");
  assert(!("brief" in old));
  assert.equal(getSpec(project,flow,"全文",history,"r",{...selection,compact:false}).agentContext,history);
});
test("changing an assignment recovery selection is an approval change",()=>{
  const old=getSpec(project,flow,"恢复目标",history,"r",selection);
  const job={spec:old,view:{cells:[]}};
  const recovery=recoverAssignments(project,flow,job,"r",{compact:false,refs:[{id:"choice",version:2}]});
  assert.equal(recovery.spec.brief.refs[0].version,2);
  assert(recovery.changed);
  assert.equal(job.spec.brief.refs[0].version,1);
});
test("new revisions replace a selection only by opt-in and incomplete handoffs flag the missing constraint",()=>{
  const rev={id:"choice",version:2};
  assert.deepEqual(toggle(selection.refs,rev),[rev]);
  assert.deepEqual(toggle([rev],rev),[]);
  assert.deepEqual(missingFields({...blank("handoff"),risks:"无需联网",progress:"生成索引",next:"整体验收",missing:"无"}),["限制"]);
});
