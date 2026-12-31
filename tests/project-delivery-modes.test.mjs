import assert from "node:assert/strict";
import test from "node:test";
import { fromClient } from "../src/agents/engines.ts";
import { initialConfig, presets, getSpec } from "../src/agents/projects/schema.ts";
import { recoverAssignments } from "../src/agents/projects/recovery.ts";
import {
  canConvert, defaultDelivery, deliveryChoice, deliveryOverview, prepareDelivery,
  reportFor, reportGoal, skippedCheck, textOnly, withReport,
} from "../src/agents/projects/deliveryMode.ts";

const flow = id => presets.find(f => f.id === id);
function setup(id = "develop", permission = "write") {
  const config = initialConfig(["lead", "worker"].map(label =>
    fromClient("codex", "synthetic-" + label, label)), id);
  config.permission = permission;
  config.members.forEach(m => { m.access = permission; });
  const project = { path: "C:\\fixture\\app", id: "project-a", config };
  const spec = (goal = "检查布局并提出改进方案") =>
    getSpec(project, flow(id), goal, { worker: [{ text: "OLD_TURN" }] }, "room-a");
  return { config, project, spec };
}
const task = (stage, writes = [], enabled = true) =>
  ({ model: 1, stage, enabled, writes, reads: ["src/main.ts"], title: "fixture", after: [] });

test("default adds a prior analysis only where needed, keeping original workflow, order and seat pins", () => {
  assert.equal(defaultDelivery, "analyzeThenImplement");
  assert.equal(deliveryChoice(), defaultDelivery);
  assert.equal(deliveryChoice("not-a-mode"), defaultDelivery);
  const { config, spec } = setup();
  config.bindings["develop.0"] = "worker";
  const saved = spec();
  const original = structuredClone(saved);
  const out = prepareDelivery(saved, defaultDelivery);
  assert.equal(out.problem, "");
  assert.equal(out.spec.deliveryMode, defaultDelivery);
  assert.deepEqual(out.spec.stages.map(s => s.kind), ["analysis", "build", "test", "review", "summary"]);
  assert.deepEqual(out.spec.deliveryStageMap, [-1, 0, 1, 2, 3]);
  assert.equal(out.spec.stages[1].pinned, 2);
  assert.equal(out.spec.stages[0].access, "read");
  assert.deepEqual(original, saved);
  const full = setup("html-page", "full").spec();
  assert.deepEqual(prepareDelivery(full, defaultDelivery).spec.stages, full.stages);
  const direct = prepareDelivery(full, "implement");
  assert.equal(direct.spec.stages[0].kind, "build");
  assert.equal(direct.spec.deliveryStageMap[0], 1);
  const max = { ...saved, stages: Array.from({length:10}, () => saved.stages[0]) };
  assert.match(prepareDelivery(max, defaultDelivery).problem, /10/);
});

test("report, automatic and file modes respect text-only instructions and test workflows", () => {
  const { spec } = setup("develop", "full");
  for (const goal of ["先分析一下先不修改代码", "只读检查，给建议", "不要写入任何文件",
    "先别改，列出问题", "仅分析", "只输出数字", "纯文本，不执行代码", "Review only. No file changes."]) {
    assert.ok(textOnly(goal), goal);
    const out = prepareDelivery(spec(goal), defaultDelivery);
    assert.equal(out.spec.deliveryMode, "analysis", goal);
    assert.ok(out.spec.stages.every(s => !["build", "slides"].includes(s.kind)));
  }
  assert.equal(textOnly("创建一个纯文本文件"), false);
  assert.match(prepareDelivery(spec("只分析"), "implement").problem, /改选仅分析/);
  assert.equal(prepareDelivery(spec("看看当前项目排版"), "auto").spec.deliveryMode, "auto");
  assert.equal(prepareDelivery(spec("请修改项目代码"), "auto").spec.deliveryMode, "implement");
  const report = prepareDelivery({ ...spec("检查一下布局"), test: "node" }, "analysis");
  assert.equal(report.spec.test, "static");
  assert.equal(report.spec.deliveryMode, "analysis");
  const testOnly = setup("program-test", "full").spec("检查现有用例");
  testOnly.test = "node";
  const diagnostic = prepareDelivery(testOnly, defaultDelivery);
  assert.equal(diagnostic.spec.deliveryMode, "analysis");
  assert.equal(diagnostic.spec.test, "node");
  assert.equal(diagnostic.spec.reportOnFailure, true);
  assert.match(prepareDelivery(testOnly, "implement").problem, /没有实施阶段/);
});

test("no project, member, pinned seat or stage is promoted for implementation or conversion", () => {
  const { spec, config } = setup("develop", "read");
  assert.equal(prepareDelivery(spec(), defaultDelivery).spec.deliveryMode, "analysis");
  assert.match(prepareDelivery(spec("请更新样式"), defaultDelivery).problem, /可写权限/);
  assert.match(prepareDelivery(spec(), "implement").problem, /可写权限/);
  assert.match(prepareDelivery(spec(reportGoal), "implement", "old").problem, /可写权限/);
  config.permission = "write";
  assert.match(prepareDelivery(spec(), "implement").problem, /可写权限/);
  config.members[0].access = "write";
  config.bindings["develop.0"] = "worker";
  assert.match(prepareDelivery(spec(), "implement").problem, /可写权限/);
  config.bindings = {};
  const pinned = spec();
  pinned.stages[0].access = "read";
  assert.match(prepareDelivery(pinned, "implement").problem, /可写权限/);
  assert.equal(prepareDelivery(spec(), "implement").problem, "");
});

test("a finished legacy report with gaps remains usable as data only in its own room, with no duplicated history", () => {
  const { spec } = setup();
  const report = "START\n" + "证据".repeat(3200) + "\nEND";
  const original = {
    spec: spec("只分析"),
    view: { id:"old", status:"done", cells:[{ ...task(1), gaps:["missing input"] }], summary:report, changes:[] },
  };
  const history = [original];
  const before = structuredClone(history);
  assert.ok(canConvert(original, "project-a", "room-a", "c:/FIXTURE/app/"));
  const draft = prepareDelivery(spec(reportGoal), defaultDelivery, "old").spec;
  assert.equal(draft.deliveryMode, "implement");
  assert.deepEqual(draft.agentContext, {});
  assert.equal(reportFor(draft,history),original);
  assert.equal(withReport(draft,history).reportText, report);
  assert.ok(!JSON.stringify(draft).includes("START"));
  assert.deepEqual(history, before);
  assert.throws(() => withReport(draft,[]), /未发送/);
  for (const override of [{ root: "D:/else" }, { projectId: "other" }, { roomId: "other" },
    { deliveryMode:"analysis" }, { reportSourceId: "missing" }]) {
    assert.throws(() => withReport({...draft, ...override},history), /未发送/);
  }
  for (const override of [{filesApplied:true}, {previewWritten:true}, {changes:[{path:"f"}]},
    {status:"working"}, {status:"partial"}, {summary:" "}, {cells:[task(1,["f"])]}]) {
    assert.ok(!canConvert({...original,view:{...original.view,...override}}));
  }
  assert.match(prepareDelivery(spec("不要改动文件"),"implement","old").problem,/取消引用/);
});

test("approval recomputes unique path counts, unknown targets and enabled writers after edits", () => {
  const selected = prepareDelivery(setup().spec(), defaultDelivery).spec;
  const items = [task(1), task(2,["a.txt","A.TXT","x\\b.ts"]), task(2,["unseen"]), task(3,["disabled"],false)];
  const view = { plannedTargets:{"a.txt":"modify","x/b.ts":"add"} };
  assert.deepEqual(deliveryOverview(selected,items,view), {read:1, write:3, added:1, unknown:1, problem:""});
  const readOnly = items.map((item,i) => i === 1 ? {...item,access:"read"} : item);
  assert.match(deliveryOverview(selected,readOnly,view).problem,/任务 #2.*写入路径.*只读/);
  const lowered = {...selected,permission:"read"};
  assert.match(deliveryOverview(lowered,items,view).problem,/写入路径.*只读/);
  items[0].enabled = false;
  assert.match(deliveryOverview(selected,items,view).problem,/分析任务/);
  items[1].enabled = items[2].enabled = false;
  assert.match(deliveryOverview(selected,items,view).problem,/写入文件/);
  const report = {...selected,deliveryMode:"analysis"};
  assert.match(deliveryOverview(report,[task(1,["file"])],view).problem,/仅分析/);
  assert.match(deliveryOverview(report,[{...task(1),commands:[{}]}],view).problem,/命令/);
  assert.equal(deliveryOverview({...selected,deliveryMode:undefined},[task(1)],{}).problem,"");
});

test("resume uses the original stage indices after inserting or removing planning stages", () => {
  for (const [id, mode, index] of [["develop",defaultDelivery,0],["html-page","implement",1]]) {
    const { project, config, spec } = setup(id);
    config.bindings[id+"."+index] = "worker";
    const source = mode === "implement" ? "old" : undefined;
    const saved = prepareDelivery(spec(reportGoal),mode,source).spec;
    const job = {spec:saved,view:{cells:saved.stages.map((stage,i) => task(i+1))}};
    const copy = recoverAssignments(project,flow(id),job,"room-a").spec;
    assert.equal(copy.deliveryMode,mode);
    assert.equal(copy.reportSourceId,source);
    assert.equal(copy.stages.find(stage=>stage.kind==="build").pinned,2);
    assert.equal(copy.stages.at(-1).pinned,1);
    if(mode===defaultDelivery) assert.equal(copy.stages[0].pinned,0);
  }
});

test("no false static success on new or archived zero-candidate checks", () => {
  assert.ok(skippedCheck({skipped:true}));
  assert.ok(skippedCheck({fileCount:0,command:"静态检查 · JSON",text:"已检查 0 个候选文件。"}));
  assert.ok(!skippedCheck({fileCount:0,command:"静态检查",text:"已检查读取清单中的 2 份文件"}));
  assert.ok(!skippedCheck({fileCount:0,command:"npm test",text:"PASS"}));
});
