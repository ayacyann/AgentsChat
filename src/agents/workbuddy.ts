import { runTeam } from "./team.ts";
export const models = [
  "workbuddy/deepseek-v4.1-flash",
  "workbuddy/glm-5.3-flash",
] as const;
export type Model = (typeof models)[number];
export type Message = {
  role: "system" | "user" | "assistant";
  content: string;
};
export type Reply = {
  text: string;
  model: string;
  usage?: number;
  elapsed: number;
};
export type Request = { model: Model; messages: Message[] };
export type Transport = (body: Request, signal?: AbortSignal) => Promise<Reply>;

export function validate(input: Request) {
  if (
    !models.includes(input?.model) ||
    !Array.isArray(input.messages) ||
    !input.messages.length ||
    input.messages.length > 32 ||
    input.messages.some(
      (m) =>
        !m ||
        !["system", "user", "assistant"].includes(m.role) ||
        typeof m.content !== "string" ||
        !m.content.trim() ||
        m.content.length > 20000,
    )
  )
    throw new Error("仅允许两个已授权 WorkBuddy 模型和有效的文本消息");
}
export function parseReply(
  data: any,
  requested: Model,
  elapsed: number,
): Reply {
  const model = data?.model;
  if (model !== requested && model !== requested.slice("workbuddy/".length))
    throw new Error("响应模型与指定模型不符，已停止接力");
  const first = data.choices?.[0];
  if (first?.finish_reason === "length")
    throw new Error("回复被截断，请缩小任务范围");
  const text = first?.message?.content;
  if (typeof text !== "string" || !text.trim())
    throw new Error("没有收到可用文本");
  return { text: text.trim(), model, usage: data.usage?.total_tokens, elapsed };
}
export const stages = ["起草", "审查", "定稿"] as const;
export async function cooperate(
  task: string,
  lead: Model,
  send: Transport,
  notify: (step: number, model: Model, reply?: Reply) => void,
  signal?: AbortSignal,
) {
  return runTeam(
    task,
    lead,
    models.filter((m) => m !== lead),
    (model, messages, abort) => send({ model, messages }, abort),
    (stage, model, result) => notify(stages.indexOf(stage), model, result),
    signal,
  );
}
