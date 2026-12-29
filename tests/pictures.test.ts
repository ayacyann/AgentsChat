import {test} from "node:test";
import assert from "node:assert/strict";
import {checkPictures,imageIssue,withImagePrompt,imageArgs,pictureReferences} from "../src/agents/pictures.ts";
import {commitProjectDraft, retainProjectThreads} from "../src/agents/sessions.ts";
import {restoreMessages,reconcileMessage} from "../src/agents/projects/delivery.ts";
import type {Thread} from "../src/agents/sessions.ts";

test("pictures accept supported static MIME/size combinations and reject oversized groups",()=>{
  const jpeg={type:"image/jpeg",size:4*1024*1024};
  checkPictures([jpeg,{...jpeg,type:"image/png"},{...jpeg,type:"image/webp"}]);
  for(const invalid of [{...jpeg,size:0},{...jpeg,type:"image/svg+xml"},{...jpeg,type:"text/plain"},{...jpeg,size:5*1024*1024+1}])
    assert.throws(()=>checkPictures([invalid]));
  assert.throws(()=>checkPictures(Array(4).fill(jpeg)),/12 MB/);
  assert.throws(()=>checkPictures(Array(5).fill({...jpeg,size:5})),/4 张/);
});

test("text-only stays text-only and unsupported channels cannot silently lose images", async()=>{
  assert.deepEqual(await imageArgs(undefined),{});
  assert.equal(withImagePrompt("  ",[]),"");
  assert.equal(withImagePrompt("  ",["a"]),"请查看并分析所附图片。");
  assert.equal(withImagePrompt(" 请核对图例 ",["a"]),"请核对图例");
  assert.equal(imageIssue({engine:"antigravity",auth:"client"}),"");
  assert.match(imageIssue({engine:"antigravity",auth:"gemini"}),/无法传图/);
  await assert.rejects(imageArgs(["a"],{engine:"dsh",auth:"client"}),/无法传图/);
  await assert.rejects(imageArgs(["file:///invalid"],{engine:"codex",auth:"client"}),/找不到/);
});

test("image-only drafts survive navigation without creating tasks and references include historical turns",()=>{
  const draft={id:"room",draftProjectId:"p",pictureDraft:{ids:["photo1"],caption:""},rows:[],slots:{},mode:"team",lead:"primary"} as Thread;
  const empty={...draft,id:"empty",pictureDraft:undefined};
  assert.deepEqual(retainProjectThreads([empty,draft]),[draft]);
  const next=commitProjectDraft(draft,123,"图片");
  assert.equal(next.projectId,"p");
  assert.deepEqual(next.pictureDraft?.ids,["photo1"]);
  const room={...next,rows:[{imageIds:["photo2"],text:""}],
    jobHistory:[{view:{conversation:[{imageIds:["photo2","photo3"]}]}}]} as Thread;
  assert.deepEqual([...pictureReferences([room])],["photo1","photo2","photo3"]);
  assert.deepEqual([...pictureReferences([])],[]);
});

test("queued image recovery keeps original IDs and never replays an uncertain send",()=>{
  const target={runId:"r",projectId:"p",roomId:"room",nextPlan:false};
  const pending={id:"intent",time:2,target,text:"看看图中有什么",imageIds:["a","b"]};
  const [local]=restoreMessages([{...pending,status:"unsent"}],target);
  assert.equal(local.status,"unsent");
  assert.deepEqual(local.imageIds,pending.imageIds);
  const [lost]=restoreMessages([{...pending,status:"processing"}],target);
  assert.equal(lost.status,"unknown");
  assert.deepEqual(lost.imageIds,pending.imageIds);
  const [failed]=reconcileMessage(lost,{runId:"r",id:"intent",time:3,status:"failed"},"r");
  assert.equal(failed.status,"failed");
  assert.deepEqual(failed.imageIds,pending.imageIds);
  assert.deepEqual(reconcileMessage(lost,{runId:"r",id:"intent",time:4,status:"applied"},"r"),[]);
});
