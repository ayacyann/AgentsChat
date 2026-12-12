import { invoke } from "@tauri-apps/api/core";
import type { BotMessage, BotScope } from "./botsClient";

export type BotTaskTemplateInput = {
  id: string;
  title: string;
  prompt: string;
  sourceMessageId?: string | null;
  expectedRevision?: number;
};

export interface BotTaskTemplate extends Omit<BotTaskTemplateInput, "expectedRevision"> {
  revision: number;
  updatedAt: number;
}

type Call = <T>(command: string, args: Record<string, unknown>) => Promise<T>;

export function createTaskTemplateClient(call: Call = invoke) {
  return {
    list: (scope: BotScope) => call<BotTaskTemplate[]>("list_bot_task_templates", { scope }),
    save: (scope: BotScope, input: BotTaskTemplateInput) =>
      call<BotTaskTemplate>("save_bot_task_template", { scope, input }),
    remove: (scope: BotScope, { id, revision }: BotTaskTemplate) =>
      call<void>("delete_bot_task_template", { scope, id, expectedRevision: revision }),
  };
}

export const taskTemplateClient = createTaskTemplateClient();

// Preserve the user's own prompt only. A reused message must not silently
// reattach private files, old recipients, previous replies or actions.
export function templateFromMessage(message: Pick<BotMessage, "id" | "text">, id = crypto.randomUUID() as string): BotTaskTemplateInput {
  const prompt = message.text.trim();
  return { id, title: Array.from(prompt.split(/\r?\n/u, 1)[0]).slice(0, 40).join(""), prompt, sourceMessageId: message.id };
}

// Match simple placeholder names only. JSON, expressions and shell syntax
// are plain text. A replacement is never evaluated or interpreted recursively.
const token = /\{\{\s*([\p{L}_][\p{L}\p{M}\p{N}_.-]{0,39})\s*\}\}/gu;

export function templateParameters(prompt: string): string[] {
  return [...new Set(Array.from(prompt.matchAll(token), match => match[1]))];
}

export function fillTaskTemplate(prompt: string, values: ReadonlyMap<string, string>): string {
  const text = prompt.replace(token, (_, key: string) => {
    const value = values.get(key);
    if (!value?.trim()) throw new Error("请填写参数「" + key + "」");
    return value;
  }).trim();
  if (!text || text.includes("\0")) throw new Error("请输入有效的任务指令");
  if (Array.from(text).length > 12_000) throw new Error("替换参数后的指令超过 12000 字，请缩短内容");
  return text;
}
