import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { discover, chat } from "./magpie.mjs";
import { models, cooperate } from "../src/agents/workbuddy.ts";
const catalog = await discover();
for (const model of models) {
  assert(catalog.includes(model));
  const n = randomInt(100, 900);
  const messages = [
    { role: "user", content: "记下编号 " + n + "，只回复这个编号。" },
  ];
  const answer = await chat({ model, messages });
  assert(answer.text.includes(String(n)));
  messages.push(
    { role: "assistant", content: answer.text },
    { role: "user", content: "刚才的编号加七是多少？只写整数。" },
  );
  const next = await chat({ model, messages });
  console.log({ model, answer: answer.text, next: next.text });
  assert(next.text.includes(String(n + 7)));
}
const task =
  "三阶段交接验证。初稿作者请自选一个三位整数，初稿只输出“编号=整数”，不要计算。审查员读初稿，计算编号乘2加7，输出“编号=原整数 校验=计算结果”，用实际数字。定稿人复核后输出同样两个字段。不要写公式。";
const { draft, review, final } = await cooperate(
  task,
  models[0],
  chat,
  (stage, model, r) => {
    if (r) console.log(stage, model, r);
  },
);
const n = Number(draft.text.match(/\d{3}/)?.[0]);
assert(n >= 100 && n <= 999);
for (const r of [review, final]) {
  const values = r.text.match(/\d+/g)?.map(Number) ?? [];
  assert(values.includes(n) && values.includes(n * 2 + 7), "交接校验失败");
}
console.log("PASS: two conversations, three handoffs, verified", n, n * 2 + 7);
