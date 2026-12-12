import test from "node:test";
import assert from "node:assert/strict";
import { createTaskTemplateClient, fillTaskTemplate, templateFromMessage, templateParameters } from "../src/botTaskTemplates.ts";

test("收藏原任务只读取消息文字与来源，不带附件、引用、授权和成员", () => {
  const original = { id: "m1", text: "  检查 {{版本}}\n核对 {{平台}}  ", attachments: ["secret.pdf"], recipients: ["other"], runs: [{ text: "sensitive" }] };
  assert.deepEqual(templateFromMessage(original, "template"), {
    id: "template", title: "检查 {{版本}}", prompt: "检查 {{版本}}\n核对 {{平台}}", sourceMessageId: "m1",
  });
  assert.equal(templateFromMessage({ id: "m", text: "🌊".repeat(60) }).title, "🌊".repeat(40));
});

test("模板参数按首次出现排序，重复使用、中文与字面量均保留", () => {
  const prompt = '发布 {{ 版本 }} · {{平台}} {{版本}} {{constructor}} {"k":{"v":1}} {{a+b}}';
  assert.deepEqual(templateParameters(prompt), ["版本", "平台", "constructor"]);
  assert.equal(fillTaskTemplate(prompt, new Map([["版本", "$&"], ["平台", "{{版本}}"], ["constructor", "macOS"]])),
    '发布 $& · {{版本}} $& macOS {"k":{"v":1}} {{a+b}}');
  assert.equal(fillTaskTemplate("仅审核", new Map()), "仅审核");
});

test("缺失或超长的模板参数不会带入待发送草稿", () => {
  assert.throws(() => fillTaskTemplate("{{环境}}", new Map()), /环境/);
  assert.throws(() => fillTaskTemplate("{{环境}}", new Map([["环境", "    "]])), /环境/);
  assert.throws(() => fillTaskTemplate("{{说明}}", new Map([["说明", "文".repeat(12001)]])), /12000/);
  assert.throws(() => fillTaskTemplate("a\0b", new Map()), /有效/);
});

test("模板增删改携带作用域和版本，不触发 Bot 派发", async () => {
  const requests: unknown[] = [];
  const client = createTaskTemplateClient(async <T>(command: string, args: Record<string, unknown>) => {
    requests.push([command, args]);
    return undefined as T;
  });
  const scope = { kind: "group" as const, id: "release" };
  const input = { id: "template", expectedRevision: 3, title: "审核", prompt: "审核 {{项目}}" };
  await client.list(scope);
  await client.save(scope, input);
  await client.remove(scope, { ...input, revision: 4, updatedAt: 100 });
  assert.deepEqual(requests, [
    ["list_bot_task_templates", { scope }],
    ["save_bot_task_template", { scope, input }],
    ["delete_bot_task_template", { scope, id: input.id, expectedRevision: 4 }],
  ]);
});
