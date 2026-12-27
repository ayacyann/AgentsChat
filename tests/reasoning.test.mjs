import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PROJECT_REASONING,
  getSpec,
  initialConfig,
  member,
  presets,
  restoreProject,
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
  uniqueModelEntries,
  uniqueModelRoutes,
} from "../src/agents/engines.ts";
import { restoreThread } from "../src/agents/sessions.ts";

const route = (engine, id = engine, auth = "client") => ({
  id,
  provider: engine,
  engine,
  model: "model-" + engine,
  base: "",
  auth,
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
  assert.equal(displayRouteTitle(orchestrator), "Orchestrator (Neon)");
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
