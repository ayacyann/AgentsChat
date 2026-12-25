import { request } from "node:http";
import { models, validate, parseReply } from "../src/agents/workbuddy.ts";
const base = "http://127.0.0.1:3425/v1/";
// For text generation use a dedicated loopback request. The fetch client's
// implicit headers/body deadlines must not cut off a silent model.
function generate(body, signal) {
  return new Promise((resolve, reject) => {
    const req = request(
      base + "chat/completions",
      {
        method: "POST",
        agent: false,
        signal,
        headers: { "Content-Type": "application/json" },
      },
      async (res) => {
        try {
          if (res.statusCode !== 200)
            throw Error("Magpie HTTP " + res.statusCode);
          const chunks = [];
          let size = 0;
          for await (const bytes of res) {
            if ((size += bytes.length) > 4 * 1024 * 1024)
              throw Error("供应商响应过长");
            chunks.push(bytes);
          }
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch (error) {
          res.destroy();
          reject(error);
        }
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
export async function discover(signal) {
  const r = await fetch(base + "models", {
    redirect: "error",
    signal: AbortSignal.any([
      AbortSignal.timeout(5000),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!r.ok) throw Error("Magpie HTTP " + r.status);
  const { data } = await r.json();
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
    if (!(await discover(signal)).includes(model))
      throw Error("模型未在 WorkBuddy 目录中找到");
    const data = await generate(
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
