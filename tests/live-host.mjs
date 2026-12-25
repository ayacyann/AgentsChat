// Local transports for desktop streaming tests. No requests are forwarded.
import { createServer } from "node:http";
import { setTimeout as pause } from "node:timers/promises";

export const models = [
  "lab/stream-a",
  "lab/stream-b",
  "lab-codex/stream-a",
  "lab-dsh/stream-b",
];
const usage = { input_tokens: 6, output_tokens: 4, total_tokens: 10 };
export async function liveHost(handler) {
  const calls = [];
  const sockets = new Set();
  const server = createServer(async (req, res) => {
    const respond = (value, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    const url = req.url.split("?")[0];
    if (url === "/v1/models" && req.method === "GET")
      return respond({
        data: models.map((id) => ({ id, owned_by: id.split("/")[0] })),
      });
    if (req.method !== "POST") return respond({}, 404);
    try {
      let raw = "";
      for await (const data of req) raw += data;
      const request = JSON.parse(raw);
      const model =
        request.model || models.find((id) => url.includes(id)) || models[0];
      const call = {
        model,
        url,
        stream: request.stream,
        closed: false,
        started: Date.now(),
      };
      calls.push(call);
      res.on("close", () => {
        call.closed = true;
      });
      const ctx = { request, call, res, raw, respond, pause };
      const response = await handler(ctx);
      if (!response || res.destroyed) return;
      const { parts, delay = 150, asModel = model } = response;
      const answer = parts.join("");
      const event = (value, type) => {
        if (type) res.write("event: " + type + "\n");
        res.write("data: " + JSON.stringify(value) + "\n\n");
      };
      const stream = () =>
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
        });
      if (url.endsWith("/responses")) {
        const message = {
          type: "message",
          id: "msg_1",
          role: "assistant",
          content: [],
          status: "in_progress",
        };
        const data = {
          id: "resp_test",
          object: "response",
          created_at: Math.floor(Date.now() / 1000),
          status: "in_progress",
          model: asModel,
          output: [],
        };
        const part = { type: "output_text", text: "", annotations: [] };
        const pos = { item_id: message.id, output_index: 0, content_index: 0 };
        let seq = 0;
        const emit = (type, payload) =>
          event({ type, sequence_number: seq++, ...payload }, type);
        stream();
        emit("response.created", { response: data });
        emit("response.output_item.added", { output_index: 0, item: message });
        emit("response.content_part.added", { ...pos, part });
        for (const delta of parts) {
          if (res.destroyed) return;
          emit("response.output_text.delta", { ...pos, delta });
          await pause(delay);
        }
        part.text = answer;
        message.content = [part];
        message.status = "completed";
        emit("response.output_text.done", { ...pos, text: answer });
        emit("response.content_part.done", { ...pos, part });
        emit("response.output_item.done", { output_index: 0, item: message });
        emit("response.completed", {
          response: { ...data, output: [message], status: "completed", usage },
        });
        return res.end();
      }
      if (url.endsWith("/messages")) {
        const message = {
          type: "message",
          id: "msg_1",
          model: asModel,
          role: "assistant",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage,
        };
        if (!request.stream)
          return respond({
            ...message,
            content: [{ type: "text", text: answer }],
            stop_reason: "end_turn",
          });
        stream();
        const emit = (type, payload) => event({ type, ...payload }, type);
        emit("message_start", { message });
        emit("content_block_start", {
          index: 0,
          content_block: { type: "text", text: "" },
        });
        for (const text of parts) {
          if (res.destroyed) return;
          emit("content_block_delta", {
            index: 0,
            delta: { type: "text_delta", text },
          });
          await pause(delay);
        }
        emit("content_block_stop", { index: 0 });
        emit("message_delta", {
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage,
        });
        emit("message_stop", {});
        return res.end();
      }
      if (url.includes("GenerateContent") || url.includes("generateContent")) {
        const frame = (text, last) => ({
          candidates: [
            {
              index: 0,
              content: { role: "model", parts: [{ text }] },
              ...(last ? { finishReason: "STOP" } : {}),
            },
          ],
          modelVersion: asModel,
          usageMetadata: {
            promptTokenCount: 6,
            candidatesTokenCount: 4,
            totalTokenCount: 10,
          },
        });
        if (!url.includes("streamGenerateContent"))
          return respond(frame(answer, true));
        stream();
        for (const [i, text] of parts.entries()) {
          if (res.destroyed) return;
          event(frame(text, i === parts.length - 1));
          await pause(delay);
        }
        return res.end();
      }
      if (!url.endsWith("/chat/completions")) return respond({}, 404);
      const base = {
        id: "chatcmpl-1",
        model: asModel,
        created: Math.floor(Date.now() / 1000),
      };
      if (!request.stream || response.json)
        return respond({
          ...base,
          object: "chat.completion",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: answer },
              finish_reason: "stop",
            },
          ],
        });
      stream();
      const emit = (delta, finish_reason = null) =>
        event({
          ...base,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta, finish_reason }],
          usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 },
        });
      emit({ role: "assistant" });
      for (const content of parts) {
        if (res.destroyed) return;
        emit({ content });
        await pause(delay);
      }
      emit({}, "stop");
      res.end("data: [DONE]\n\n");
    } catch (error) {
      if (!res.headersSent) respond({}, 400);
      else res.destroy();
    }
  });
  server.on("connection", (sock) => {
    sockets.add(sock);
    sock.on("close", () => sockets.delete(sock));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: "http://127.0.0.1:" + server.address().port,
    calls,
    close() {
      server.close();
      for (const s of sockets) s.destroy();
    },
  };
}
