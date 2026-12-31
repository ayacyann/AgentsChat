import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PROJECT_REASONING,
  getSpec,
  parseContextTokenLimit,
  initialConfig,
  member,
  memberTitle,
  agentContextKey,
  projectRoutes,
  presets,
  restoreProject,
  reasoningInProgress,
  updateProjectReasoning,
  appendPublicAgentRepliesForMembers,
} from "../src/agents/projects/schema.ts";
import {
  DEFAULT_REASONING,
  CODEX_MANUAL_REASONING,
  reasoningChoices,
  reasoningHint,
  reasoningMetaFor,
  reasoningRuntime,
  reasoningModelId,
  reasoningValue,
  UNAVAILABLE_REASONING_META,
} from "../src/agents/projects/reasoning.ts";
import {
  displayRouteModel,
  displayRouteTitle,
  disabledReason,
  isAntigravityOrchestrator,
  orchestratorOptions,
  requestRoute,
  sameConnection,
  uniqueModelEntries,
  uniqueModelRoutes,
} from "../src/agents/engines.ts";
import { restoreThread } from "../src/agents/sessions.ts";
import { matchesRemoval } from "../src/agents/pool.ts";

const route = (engine, id = engine, auth = "client") => ({
  id,
  provider: engine,
  engine,
  model: "model-" + engine,
  base: "",
  auth,
});

test("effort unlocks on waiting and terminal views but not while a call is draining", () => {
  assert.equal(reasoningInProgress(), false);
  for (const status of ["plan", "paused", "implementationApproval", "testApproval", "needsAction", "preview"]) {
    const view = { status, cells: [] };
    assert.equal(reasoningInProgress(view), false, status);
    assert.equal(reasoningInProgress({ ...view, cells: [{state:"busy"}] }), true);
    assert.equal(reasoningInProgress({ ...view, usage: [{result:"pending"}] }), true);
    assert.equal(reasoningInProgress({ ...view, appendMessages: [{status:"processing"}] }), true);
  }
  for (const status of ["working", "planning", "applying", "stopping"])
    assert.equal(reasoningInProgress({ status, cells: [] }), true);
  for (const status of ["cancelled", "done", "failed", "interrupted", "saved"])
    assert.equal(reasoningInProgress({ status, cells: [{state:"busy"}] }), false);
});

test("an old plan changes only a matching route after project reorder, even across reload", () => {
  const a = route("codex", "first"), b = route("codex", "second");
  const project = { id: "p", path: "D:/fixture", name: "p", config: {
    ...initialConfig([], "general"), members: [member(b), member(a)],
  }};
  const changed = updateProjectReasoning(project, a, "xhigh");
  assert.equal(changed.config.members[0], project.config.members[0]);
  assert.equal(project.config.members[1].reasoning, "high");
  assert.deepEqual(changed.config.members[1], { ...member(a), reasoning:"xhigh" });
  assert.equal(agentContextKey(changed.config.members[1]), agentContextKey(member(a)));
  const restored = restoreProject(JSON.parse(JSON.stringify(changed)));
  assert.deepEqual(getSpec(restored, presets[0], "继续").members.map(m => m.reasoning), ["high", "xhigh"]);
  assert.equal(updateProjectReasoning(changed, { ...a, model:"other" }, "low"), changed);
  assert.equal(updateProjectReasoning(changed, { ...a, id:"removed" }, "low"), changed);
});

test("optional token budgets survive restore and remain separate from the output length", () => {
  assert.deepEqual(parseContextTokenLimit(" "), {});
  for (const text of ["0", "-5", "3.14", "1e3", "NaN", "4294967296"]) {
    assert.match(parseContextTokenLimit(text).error, /上下文上限/);
  }
  const project = { id:"p", name:"p", path:"D:/p", config:initialConfig([route("codex")], "general") };
  const next = () => getSpec(restoreProject(JSON.parse(JSON.stringify(project))), presets[0], "核对");
  assert.equal(next().contextTokenLimit, undefined);
  const first = next().members[0].responseLimit;
  project.config.contextTokenLimit = parseContextTokenLimit(" 32768 ").value;
  assert.equal(next().contextTokenLimit, 32768);
  assert.equal(next().members[0].responseLimit, first);
  project.config.contextTokenLimit = parseContextTokenLimit("").value;
  assert.equal(next().contextTokenLimit, undefined);
});

test("supported project members expose High and unsupported routes stay unset", () => {
  for (const engine of ["codex", "antigravity", "claude", "pi"]) {
    assert.equal(member(route(engine)).reasoning, DEFAULT_PROJECT_REASONING);
  }
  for (const engine of ["dsh", "direct", "opencode"]) {
    assert.equal(member(route(engine)).reasoning, undefined);
  }
  assert.equal(DEFAULT_PROJECT_REASONING, DEFAULT_REASONING);
});

test("Codex manual reasoning stays aligned with the None-to-Ultra ladder", () => {
  assert.deepEqual(CODEX_MANUAL_REASONING.map((choice) => choice.value), [
    "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra",
  ]);
  assert.equal(CODEX_MANUAL_REASONING.find((choice) => choice.value === "xhigh")?.label, "XHigh");
});

test("unsupported project routes keep the UI setting but do not send a reasoning override", () => {
  const direct = route("direct", "direct-route", "none");
  const codex = route("codex", "codex-route");
  const directSpec = getSpec(
    { id: "p", name: "p", path: "D:/p", config: initialConfig([direct], "game") },
    presets[0],
    "目标",
  );
  const codexSpec = getSpec(
    { id: "p2", name: "p2", path: "D:/p2", config: initialConfig([codex], "game") },
    presets[0],
    "目标",
  );
  assert.equal(directSpec.members[0].reasoning, undefined);
  assert.equal(codexSpec.members[0].reasoning, DEFAULT_PROJECT_REASONING);
});

test("reasoning metadata has a visible follow-default fallback", () => {
  assert.equal(reasoningRuntime(route("antigravity")), "antigravity");
  assert.equal(reasoningRuntime(route("dsh")), null);
  const meta = reasoningMetaFor(route("dsh"));
  assert.equal(meta, UNAVAILABLE_REASONING_META);
  assert.deepEqual(reasoningChoices(meta), [{ value: "", label: "跟随模型默认" }]);
  assert.equal(reasoningValue(meta, "high"), "");
});

test("legacy supported members keep a validated reasoning choice when metadata is unavailable", () => {
  const antigravityRoute = {
    ...route("antigravity", "legacy-neon"),
    model: "gemini-4-neon-high",
  };
  const project = {
    id: "legacy-reasoning",
    name: "旧项目",
    path: "D:/legacy-reasoning",
    config: {
      ...initialConfig([antigravityRoute], "game"),
      members: [{ ...member(antigravityRoute), reasoning: undefined }],
    },
  };
  const restored = restoreProject(project).config.members[0];
  assert.equal(restored.reasoning, DEFAULT_PROJECT_REASONING);
  assert.equal(
    reasoningValue(UNAVAILABLE_REASONING_META, restored.reasoning, antigravityRoute),
    DEFAULT_PROJECT_REASONING,
  );
});

test("Antigravity provider labels hide effort suffixes without changing route identity", () => {
  const antigravityRoute = {
    ...route("antigravity", "agy-neon"),
    model: "gemini-4-neon-high",
    displayName: "Gemini Neon (High)",
  };
  assert.equal(displayRouteTitle(antigravityRoute), "Gemini Neon");
  assert.equal(displayRouteModel(antigravityRoute), "gemini-4-neon");
  assert.equal(antigravityRoute.model, "gemini-4-neon-high");
  const orchestrator = {
    ...route("antigravity", "agy-orchestrator"),
    model: "gemini-pro-orchestrator-neon",
    displayName: "Orchestrator (Neon)",
  };
  assert.equal(displayRouteTitle(orchestrator), "编排模式（Orchestrator）");
  assert.equal(orchestrator.model, "gemini-pro-orchestrator-neon");
  assert.equal(uniqueModelRoutes([
    antigravityRoute,
    {
      ...antigravityRoute,
      id: "agy-neon-low",
      model: "gemini-4-neon-low",
      displayName: "Gemini Neon (Low)",
    },
  ]).length, 1);
});

const neonOrch = {
  ...route("antigravity", "legacy-neon"),
  model: "gemini-pro-orchestrator-neon", displayName: "Orchestrator (Neon)", reasoning: "high",
};
const carbonOrch = {
  ...route("antigravity", "legacy-carbon"),
  model: "gemini-pro-orchestrator", displayName: "Orchestrator (Carbon)", reasoning: "high",
};
const orchReport = (...routes) => ({
  antigravity: {
    status: "authorized", catalog: "account",
    models: routes.map((r) => ({ id: r.model, name: r.displayName })),
  },
});

test("native agy has a single stable orchestration choice across catalogs and saved seats", () => {
  const [fresh] = projectRoutes([], orchReport(neonOrch, carbonOrch));
  assert.equal(fresh.model, "@orchestrator");
  for (const models of [[neonOrch, carbonOrch], [carbonOrch, neonOrch], [carbonOrch], [neonOrch], [fresh]]) {
    const report = orchReport(...models);
    assert.deepEqual(projectRoutes([], report), [fresh]);
    assert.deepEqual(projectRoutes([carbonOrch], report), [carbonOrch]);
    for (const r of [neonOrch, carbonOrch, fresh]) assert.equal(disabledReason(r, report), "");
  }
  assert.match(disabledReason(fresh, orchReport(route("antigravity"))), /没有此模型/);
  assert.equal(sameConnection(neonOrch, carbonOrch), false);
  assert.deepEqual(projectRoutes([carbonOrch, neonOrch], orchReport(fresh)), [carbonOrch]);
  assert.ok(matchesRemoval(neonOrch, fresh));
  assert.ok(matchesRemoval(carbonOrch, fresh));
  const selected = { route: carbonOrch, selected: true };
  assert.deepEqual(uniqueModelEntries([{ route: fresh }, selected, { route: neonOrch }]), [selected]);
  assert.deepEqual(orchestratorOptions([neonOrch, carbonOrch], carbonOrch), [carbonOrch]);
  assert.equal(displayRouteModel(carbonOrch), "跟随客户端配置");
  assert.equal(displayRouteTitle({ ...neonOrch, displayName: "我的编排" }), "我的编排");
});

test("orchestration restoration removes both effort overrides but preserves bindings and memory keys", () => {
  const flow = presets[0];
  const original = initialConfig([neonOrch, carbonOrch], flow.id);
  original.members = [neonOrch, carbonOrch].map((r) => ({
    ...member(r), route: r, label: r.displayName, reasoning: "high",
  }));
  original.bindings[flow.id + ".0"] = carbonOrch.id;
  const project = { id: "p", name: "兼容", path: "D:/p", config: original };
  const restored = restoreProject(JSON.parse(JSON.stringify(project)));
  const keys = original.members.map(agentContextKey);
  assert.deepEqual(restored.config.members.map(agentContextKey), keys);
  assert.deepEqual(restored.config.bindings, original.bindings);
  assert.equal(restoreProject(restored), restored);
  for (const source of [project, restored]) {
    const messages = { [keys[1]]: [{ role: "user", text: "old" }] };
    const spec = getSpec(source, flow, "续聊", messages, "room");
    assert.equal(spec.stages[0].pinned, 2);
    assert.deepEqual(spec.agentContext, messages);
    for (const m of spec.members) {
      assert.equal(memberTitle(m), "编排模式（Orchestrator）");
      assert.equal(m.reasoning, undefined);
      assert.equal(m.route.reasoning, undefined);
      assert.equal(reasoningRuntime(m.route), null);
      assert.equal(reasoningValue(undefined, "high", m.route), "");
      assert.match(reasoningHint(undefined, m.route), /主模型.*子模型.*思考等级.*客户端.*\/model/);
    }
  }
  assert.equal(requestRoute(neonOrch).reasoning, undefined);
  assert.equal(neonOrch.reasoning, "high");
  assert.equal(original.members[0].reasoning, "high");
  assert.equal(memberTitle({ ...original.members[0], label: "审批人" }), "审批人");
});

test("only native Orchestrator IDs and legacy labels inherit the client", () => {
  for (const r of [neonOrch, carbonOrch]) {
    assert.ok(isAntigravityOrchestrator({ ...r, model: r.displayName }));
    assert.equal(member(r).reasoning, undefined);
  }
  for (const r of [
    { ...neonOrch, auth: "gemini" },
    { ...neonOrch, auth: "none", viaMagpie: true },
    { ...neonOrch, engine: "codex" },
    { ...neonOrch, model: "@default" },
    { ...neonOrch, model: "gemini-4-neon-xhigh" },
    { ...neonOrch, model: "gemini-pro-orchestrator-preview" },
  ]) {
    assert.equal(isAntigravityOrchestrator(r), false);
    assert.equal(matchesRemoval({ ...r, id: "other-route" }, neonOrch), false);
    assert.equal(requestRoute(r), r);
    assert.equal(member(r).reasoning, "high");
    assert.equal(uniqueModelRoutes([neonOrch, carbonOrch, r]).length, 2);
  }
});

test("Antigravity effort variants query ACP with the canonical base model", () => {
  assert.equal(reasoningModelId({ ...route("antigravity"), model: "gemini-4-neon-high" }), "gemini-4-neon");
  assert.equal(reasoningModelId({ ...route("antigravity"), model: "gemini-helium-xhigh" }), "gemini-helium");
  assert.equal(reasoningModelId({ ...route("antigravity"), model: "gemini-pro-orchestrator-neon" }), "gemini-pro-orchestrator-neon");
  assert.equal(reasoningModelId({ ...route("codex"), model: "gemini-4-neon-high" }), "gemini-4-neon-high");
});

test("Antigravity model catalogs expose exact levels and explain omitted levels", () => {
  const helium = {
    choices: [
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium" },
      { value: "high", label: "High" },
      { value: "xhigh", label: "XHigh" },
    ],
    locked: false,
    source: "catalog",
  };
  const opus = {
    choices: [
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium" },
      { value: "high", label: "High" },
    ],
    locked: false,
    source: "catalog",
  };
  assert.deepEqual(reasoningChoices(helium).map((choice) => choice.value), ["low", "medium", "high", "xhigh"]);
  assert.deepEqual(reasoningChoices(opus).map((choice) => choice.value), ["low", "medium", "high"]);
  assert.match(reasoningHint(helium, route("antigravity")), /Max/);
  assert.match(reasoningHint(opus, route("antigravity")), /XHigh/);
  assert.match(reasoningHint(opus, route("antigravity")), /Max/);
});

test("model catalog dedupe keeps selected variants and separates real endpoints", () => {
  const high = {
    ...route("antigravity", "agy-high"),
    model: "gemini-4-neon-high",
    displayName: "Gemini Neon (High)",
  };
  const low = {
    ...high,
    id: "agy-low",
    model: "gemini-4-neon-low",
    displayName: "Gemini Neon (Low)",
  };
  const selected = uniqueModelEntries([
    { route: high, selected: false },
    { route: low, selected: true },
  ]);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].route.id, "agy-low");
  const separateEndpoint = { ...low, id: "agy-remote", base: "https://agy.example.invalid" };
  assert.equal(uniqueModelRoutes([high, separateEndpoint]).length, 2);
  const defaults = [
    { ...route("antigravity", "agy-default-a"), model: "@default" },
    { ...route("antigravity", "agy-default-b"), model: "@default" },
  ];
  assert.equal(uniqueModelRoutes(defaults).length, 2);
});

test("old Antigravity project members migrate generated effort labels on load", () => {
  const antigravityRoute = route("antigravity", "old-agy");
  antigravityRoute.model = "gemini-4-neon-high";
  antigravityRoute.displayName = "Gemini Neon (High)";
  const project = {
    id: "old-project",
    name: "旧项目",
    path: "D:/old-project",
    config: {
      ...initialConfig([antigravityRoute], "game"),
      members: [{ ...member(antigravityRoute), label: "Gemini Neon (High)" }],
    },
  };
  assert.equal(restoreProject(project).config.members[0].label, "Gemini Neon");
  assert.equal(restoreProject(project).config.members[0].route.model, "gemini-4-neon-high");
});

test("Antigravity selected effort survives project reload and remains on the original request route", () => {
  const antigravityRoute = {
    ...route("antigravity", "saved-helium"),
    model: "gemini-helium-high",
    displayName: "Gemini Helium (High)",
  };
  const project = {
    id: "saved-effort",
    name: "思考等级持久化",
    path: "D:/saved-effort",
    config: {
      ...initialConfig([antigravityRoute], "game"),
      members: [{ ...member(antigravityRoute), reasoning: "xhigh" }],
    },
  };
  const restored = restoreProject(project);
  assert.equal(restored.config.members[0].reasoning, "xhigh");
  const spec = getSpec(restored, presets[0], "继续执行");
  assert.equal(spec.members[0].reasoning, "xhigh");
  assert.equal(spec.members[0].route.model, "gemini-helium-high");
});

test("legacy session routes remain addressable while display labels are normalized", () => {
  const oldRoute = {
    ...route("antigravity", "legacy-session-neon"),
    model: "gemini-4-neon-high",
    displayName: "Gemini Neon (High)",
  };
  const restored = restoreThread({
    id: "legacy-session",
    mode: "primary",
    lead: "primary",
    slots: { primary: oldRoute },
    rows: [{ id: "user-row", text: "旧消息", kind: "user" }],
  });
  assert.equal(restored.slots.primary.model, "gemini-4-neon-high");
  assert.equal(displayRouteTitle(restored.slots.primary), "Gemini Neon");
});

test("next-round public replies are carried to every member without duplicating turns", () => {
  const members = [
    member(route("codex", "astra-route")),
    member(route("antigravity", "neon-route")),
    member(route("codex", "sol-route")),
  ];
  members[0].label = "Astra";
  members[1].label = "Neon";
  members[2].label = "Sol";
  const cells = [
    { model: 1, responses: [{ time: 10, attempt: 1, model: "gpt-6.3-astra", kind: "reply", text: "按类别分区摆放书籍" }] },
    { model: 2, responses: [{ time: 11, attempt: 1, model: "gemini-4-neon-high", kind: "reply", text: "按书脊颜色渐变排列，每格留白更清爽" }] },
  ];
  const first = appendPublicAgentRepliesForMembers(undefined, members, cells);
  const second = appendPublicAgentRepliesForMembers(first, members, cells);
  for (const target of members) {
    const turns = second[`${target.label}::${target.route.id}`];
    assert.deepEqual(turns.map((turn) => turn.text), [
      "按类别分区摆放书籍",
      "按书脊颜色渐变排列，每格留白更清爽",
    ]);
  }
});
