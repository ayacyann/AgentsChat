import assert from "node:assert/strict";
import { spawn } from "node:child_process";

// This probe performs only ACP initialize/session/new and config-option
// changes. It never sends a prompt, so it cannot replay a failed Helium call.
const executable = process.env.AGENTSCHAT_ANTIGRAVITY_CLI || "agy";
const child = spawn(executable, ["acp"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
let buffer = "";
let nextId = 1;
const pending = new Map();
const timeout = setTimeout(() => finish(new Error("Antigravity ACP probe timed out")), 20_000);

function finish(error) {
  clearTimeout(timeout);
  for (const { reject } of pending.values()) reject(error || new Error("ACP probe ended"));
  pending.clear();
  try { child.kill(); } catch {}
  if (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

child.on("error", finish);
child.stdout.on("data", (chunk) => {
  buffer += chunk.toString();
  for (;;) {
    const end = buffer.indexOf("\n");
    if (end < 0) return;
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (!line.trim()) continue;
    let frame;
    try { frame = JSON.parse(line); } catch (error) { finish(error); return; }
    if (frame.method && frame.id == null) continue;
    const settle = pending.get(frame.id);
    if (!settle) continue;
    pending.delete(frame.id);
    if (frame.error) settle.reject(new Error(frame.error.message || "ACP request failed"));
    else settle.resolve(frame.result);
  }
});

function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}

try {
  await request("initialize", {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: "agentschat-catalog-probe", version: "0" },
  });
  const session = await request("session/new", { cwd: process.cwd(), mcpServers: [] });
  const sessionId = session.sessionId;
  assert(sessionId, "ACP session/new must return a session id");
  for (const [model, expected] of [
    ["gemini-helium", ["low", "medium", "high", "xhigh"]],
    ["claude-opus-5-5", ["low", "medium", "high"]],
  ]) {
    const response = await request("session/set_config_option", {
      sessionId,
      configId: "model",
      value: model,
    });
    const options = response.configOptions || response.config_options || [];
    const thought = options.find((item) => item.id === "thought_level" || item.category === "thought_level");
    assert(thought, `${model} must publish thought_level through ACP`);
    assert.deepEqual(thought.options.map((item) => item.value), expected, `${model} ACP levels`);
    assert(!thought.options.some((item) => item.value === "max"), `${model} must not invent Max`);
  }
  console.log("PASS Antigravity ACP model-dependent thought levels");
} finally {
  finish();
}
