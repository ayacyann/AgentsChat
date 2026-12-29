import type { Frame } from "../monitorState.ts";
import type { AgentResponse, Cell } from "./schema.ts";

const isAnswer = (response: AgentResponse) =>
  response.kind === "reply" || response.kind === "history" || !response.kind;
const plain = (value: string) => value.replace(/\r\n?/g, "\n").trim();

// A slot is reused for retries, supplements and even a change of model.
// Live request rounds are therefore not interchangeable with task attempts.
export function currentTaskFrame(cell: Cell, frame?: Frame) {
  if (!frame || ["pending", "queued", "skipped"].includes(cell.state)) return;
  if (cell.started && frame.started && frame.started < cell.started) return;
  if (frame.mode !== "finished" && cell.state !== "busy") return;
  return frame;
}

// Dispatch saves a task's summary twice (cell.output and a stamped reply).
// Select one matching record. Never remove a previous attempt just because
// it happens to have identical text or the same candidate snapshot.
export function taskOutputs(cell: Cell) {
  const replies: AgentResponse[] = [];
  const events: AgentResponse[] = [];
  for (const entry of cell.responses ?? []) {
    if (!entry.text?.trim()) continue;
    (isAnswer(entry) ? replies : events).push(entry);
  }
  const waiting = ["pending", "queued", "busy", "checkpoint", "skipped"].includes(cell.state);
  const output = cell.output || "";
  const stamp = cell.evidence?.evidenceId;
  let current = -1;
  if (!waiting && (output || stamp || ["done", "rejected", "unverified"].includes(cell.state))) {
    for (let i = replies.length - 1; i >= 0; i--) {
      const entry = replies[i];
      if (entry.kind === "history") continue;
      if (stamp && entry.evidence?.evidenceId) {
        if (stamp !== entry.evidence.evidenceId) continue;
      } else {
        if (cell.attempt && entry.attempt && cell.attempt !== entry.attempt) continue;
        if (cell.started && entry.time && entry.time < cell.started) continue;
      }
      if (output && plain(entry.text) !== plain(output)) continue;
      current = i;
      break;
    }
  }
  // Very old profiles can contain an output with no corresponding response.
  // If the task has already restarted, keep that output in history only.
  if (waiting && output.trim() && !replies.some(entry => plain(entry.text) === plain(output))) {
    replies.push({ kind: "history", attempt: 0, time: 0, model: cell.actual, text: output });
  }
  return {
    result: waiting ? "" : output || replies[current]?.text || "",
    history: replies.filter((_, index) => index !== current).reverse(),
    events,
  };
}

// Keep the original scrollable preview if it already includes the whole
// answer. When a frame is clipped or differs, prefer the saved answer and
// make the distinct request preview available in the execution log.
export function taskDisplay(preview: string, result: string, clipped: boolean) {
  if (!result) return { body: preview, alternate: "" };
  if (!clipped && plain(preview).includes(plain(result))) {
    return { body: preview, alternate: "" };
  }
  return { body: result, alternate: preview === result ? "" : preview };
}
