import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cooperate,
  models,
  parseReply,
  validate,
} from "../src/agents/workbuddy.ts";
test("strict WorkBuddy allowlist excludes auto and invalid prompts", () => {
  const messages = [{ role: "user", content: "测试" }];
  assert.throws(() =>
    validate({ model: "auto/deepseek-v4.1-flash", messages }),
  );
  assert.throws(() => validate({ model: models[0], messages: [] }));
  assert.throws(() =>
    validate({ model: models[1], messages: [{ role: "tool", content: "hi" }] }),
  );
  for (const model of models) validate({ model, messages });
});
test("no model substitution or incomplete answers", () => {
  const reply = { model: models[0], choices: [{ message: { content: "ok" } }] };
  assert.equal(parseReply(reply, models[0], 32).text, "ok");
  assert.throws(() => parseReply(reply, models[1], 32));
  reply.choices[0].finish_reason = "length";
  assert.throws(() => parseReply(reply, models[0], 32));
});
for (const lead of models)
  test("review receives draft, author receives both: " + lead, async () => {
    const calls = [];
    await cooperate(
      "plan",
      lead,
      async (body) => {
        calls.push(body);
        return {
          text: ["draft-code-78", "review-87", "delivery"][calls.length - 1],
          model: body.model,
          elapsed: 0,
        };
      },
      () => {},
    );
    assert.deepEqual(
      calls.map((c) => c.model),
      [lead, models.find((m) => m !== lead), lead],
    );
    assert.match(calls[1].messages.at(-1).content, /draft-code-78/);
    assert.match(calls[2].messages.at(-1).content, /review-87/);
    assert.match(calls[2].messages.at(-2).content, /draft-code-78/);
  });
test("cancel prevents further dispatch", async () => {
  const c = new AbortController();
  let n = 0;
  await assert.rejects(
    cooperate(
      "test",
      models[0],
      async () => {
        n++;
        c.abort();
        return { text: "ignored" };
      },
      () => {},
      c.signal,
    ),
  );
  assert.equal(n, 1);
});
test("review failure blocks delivery", async () => {
  let n = 0;
  await assert.rejects(
    cooperate(
      "test",
      models[0],
      async () => {
        if (++n === 2) throw Error("rate");
        return { text: "draft" };
      },
      () => {},
    ),
    /rate/,
  );
  assert.equal(n, 2);
});

test("oversized cross-agent task blocks before the first dispatch", async () => {
  let calls = 0;
  await assert.rejects(
    cooperate(
      "x".repeat(20_001),
      models[0],
      async () => {
        calls++;
        return { text: "unexpected" };
      },
      () => {},
    ),
    /完整消息.*阻断/,
  );
  assert.equal(calls, 0);
});

test("the cross-agent task limit accepts the exact boundary", async () => {
  let calls = 0;
  await cooperate(
    "x".repeat(20_000),
    models[0],
    async (body) => {
      calls++;
      return { text: "ok", model: body.model, elapsed: 0 };
    },
    () => {},
  );
  assert.equal(calls, 3);
});

import { runTeam } from "../src/agents/team.ts";
import { familyFor, defaultName } from "../src/agents/catalog.ts";
test("five reviewers each see only the draft, final includes all responses", async () => {
  const records = [];
  await runTeam(
    "test",
    "author",
    ["a", "b", "c", "d", "e"],
    async (member, messages) => {
      records.push({ member, messages });
      return { text: "from-" + member };
    },
    () => {},
  );
  assert.equal(records.length, 7);
  for (const r of records.slice(1, -1)) {
    assert.equal(r.messages.length, 3);
    assert.match(r.messages[2].content, /from-author/);
  }
  assert.deepEqual(
    records
      .at(-1)
      .messages.slice(-5)
      .map((m) => m.content.split("\n").pop()),
    ["from-a", "from-b", "from-c", "from-d", "from-e"],
  );
});
test("model family lookup and defaults", () => {
  for (const [model, family] of Object.entries({
    "workbuddy/deepseek-v4.1-flash": "deepseek",
    "gpt-6-sol": "gpt",
    "claude-sonnet": "claude",
    "gemini-pro": "gemini",
    "openai/qwen3": "qwen",
    "glm-5": "glm",
    "moonshot/kimi-k2": "kimi",
  }))
    assert.equal(familyFor(model), family);
  assert.equal(defaultName(models[0]), "DeepSeek V4.1 Flash");
});

test("extra model families map to their own artwork", () => {
  for (const id of [
    "minimax",
    "grok",
    "doubao",
    "ernie",
    "mistral",
    "hunyuan",
    "llama",
    "gemma",
    "perplexity",
  ])
    assert.equal(familyFor("gateway/" + id + "-latest"), id);
});
