import test from "node:test";
import assert from "node:assert/strict";
import { getSpec, initialConfig, isDiagnostic, presets } from "../src/agents/projects/schema.ts";
import { loadSchedulingDefaults, parseScheduling, schedulingDraft, schedulingKey } from "../src/agents/projects/scheduling.ts";
import { direct } from "./sample-pool.mjs";

test("project scheduling preserves zero, validates exclusive boundaries and leaves token limits unset by default", () => {
  const draft = schedulingDraft();
  assert.equal(draft.maxRollback, "2");
  assert.equal(draft.repair, true);
  assert.equal(parseScheduling(draft).value.contextTokenLimit, undefined);
  for (const maxRollback of [0, 1, 2, 8]) {
    const next = parseScheduling({ ...draft, maxRollback: String(maxRollback) });
    assert.equal(next.value.maxRollback, maxRollback);
    assert.equal(next.value.repair, true);
    assert.equal(schedulingDraft(next.value).maxRollback, String(maxRollback));
  }
  for (const [field, invalid] of [
    ["maxRollback", ["", "-1", "9", "1.2", "1e0"]],
    ["parallel", ["", "-1", "0", "1.5", "17"]],
    ["accountLimit", ["", "0", "17", "2e0"]],
    ["contextTokenLimit", ["0", "9.8", "-1", "4294967296"]],
  ]) {
    for (const value of invalid) {
      const result = parseScheduling({ ...draft, [field]: value });
      assert.ok(result.error, field + " rejected " + value);
      assert.equal(result.value, undefined);
    }
  }
});

test("new-project defaults only restore known scheduling parameters, never access or member data", (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  let saved = "{";
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => key === schedulingKey ? saved : null,
  } });
  const standard = parseScheduling(schedulingDraft()).value;
  assert.deepEqual(loadSchedulingDefaults(), standard);
  saved = JSON.stringify({
    maxRollback: 99, repair: "yes", parallel: 0, accountLimit: 1.5, orderMode: "__proto__",
    contextTokenLimit: -23, permission: "full", members: [], moduleMode: "yes",
  });
  assert.deepEqual(loadSchedulingDefaults(), standard);
  const options = { ...standard, maxRollback: 0, parallel: 16, accountLimit: 1,
    orderMode: "serial", moduleMode: true, contextTokenLimit: 32000 };
  saved = JSON.stringify({ ...options, members: [], permission: "full", test: "node", main: 33, flowId: "bad" });
  const restored = loadSchedulingDefaults();
  assert.deepEqual(restored, options);
  const project = { id: "p", path: "fixture", config: { ...initialConfig(direct, "develop"), ...restored } };
  const spec = getSpec(project, presets.find(p => p.id === "develop"), "test");
  assert.equal(spec.maxRollback, 0);
  assert.equal(spec.repair, true);
  assert.equal(spec.permission, "read");
  assert.equal(spec.test, "static");
  assert.equal(spec.contextTokenLimit, 32000);
  assert.equal(spec.members.length, direct.length);
  assert.equal(spec.parallel, 16);
  assert.equal(spec.orderMode, "serial");
  assert.equal(getSpec(project, presets.find(isDiagnostic), "test").repair, false);
  const disabled = parseScheduling({ ...schedulingDraft(restored), repair: false, maxRollback: "7" }).value;
  assert.equal(disabled.repair, false);
  assert.equal(disabled.maxRollback, 7);
});
