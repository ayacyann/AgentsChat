import { models, validate, parseReply } from "../src/agents/workbuddy.ts";
const base = "http://127.0.0.1:3425/v1/";
async function call(path, body, signal) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.any([
      AbortSignal.timeout(body ? 120000 : 5000),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!r.ok) throw Error("Magpie HTTP " + r.status);
  return r.json();
}
export async function discover() {
  const { data } = await call("models");
  return data
    .filter((m) => m.owned_by === "workbuddy" && models.includes(m.id))
    .map((m) => m.id);
}
let busy = false;
export async function chat(input, signal) {
  validate(input);
  if (busy) throw Error("WorkBuddy 正忙，请稍后重试");
  busy = true;
  try {
    const start = Date.now();
    const { model, messages } = input;
    if (!(await discover()).includes(model))
      throw Error("模型未在 WorkBuddy 目录中找到");
    const data = await call(
      "chat/completions",
      {
        model,
        messages: messages.map(({ role, content }) => ({ role, content })),
        stream: false,
      },
      signal,
    );
    return parseReply(data, model, Date.now() - start);
  } finally {
    busy = false;
  }
}
