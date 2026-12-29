import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Element, Root } from "hast";
import { UsagePanel } from "./UsagePanel";
import { ModulePanel } from "./ModulePanel";
import { prerequisites } from "./modules";
import { invoke } from "@tauri-apps/api/core";
import {
  CaretRight,
  Clock,
  CheckCircle,
  Timer,
  GitBranch,
  Files,
  ShieldCheck,
  Stop,
  Pause,
  Play,
  ArrowsClockwise,
  Warning,
  ArrowRight,
  Check,
  Lightning,
  Flask,
} from "@phosphor-icons/react";
import { MonitorButton, useFrames, OutputHint, TaskOutput, OutputBody } from "../Monitor";
import { currentTaskFrame, taskOutputs } from "./taskOutputs";
import { Portrait, UserPortrait } from "../Portrait";
import { MarkdownBody } from "../../components/MarkdownBody";
import { labels, describeRoute, routeModelLabel, ORCHESTRATOR_ID, ORCHESTRATOR_TITLE } from "../engines";
import { Sheet, mark } from "./Theme";
import { archivedReport, elapsedTime, interrupt, offlineMessage, recoveryMode, taskOnly } from "./recovery";
import {
  commands,
  taskAccess,
  phases,
  ended,
  levels,
  type Task,
  type Cell,
  type Job,
  type View,
  type Diff,
  type AgentResponse,
  type PreconditionEvidence,
  type AppendMessage,
  type ConversationTurn,
  mergeAgentContexts,
} from "./schema";
type ScopeBlock = { blockedFile: string; line: number; reason: string };
function isScopeBlock(e: unknown): e is ScopeBlock {
  if (!e || typeof e !== "object") return false;
  const b = e as Partial<ScopeBlock>;
  return (
    typeof b.blockedFile === "string" &&
    typeof b.reason === "string" &&
    typeof b.line === "number" &&
    Number.isSafeInteger(b.line) &&
    b.line > 0
  );
}

type LiveChatItem = {
  imageIds?: string[];
  time: number;
  side: "left" | "right";
  label: string;
  model?: string;
  stage?: string;
  text: string;
  route?: Job["spec"]["members"][number]["route"];
  user?: boolean;
  status?: boolean;
  outcome?: string;
  final?: boolean;
};

import { hasDeliveryIdentity, noticeExpanded, reconcileMessage, restoreMessages, retirePriorMessages, sameTarget, type PendingUserMessage } from "./delivery";
import { PictureStrip, usePictureComposer, type PictureProps } from "../PictureComposer";
import { PictureError } from "../pictures";
import type { DeliveryTarget } from "./schema";
import { ContinueExecution, Issues, Resolution } from "./Resolution";
import { Acceptance, reviewWarning } from "./Acceptance";

const sourcePathLine = /^\s*(?:#{1,6}\s*)?(?:[\w.@~-]+[\\/])+[\w.@~-]+\.(?:html?|css|js|jsx|ts|tsx|json|py|rs|md|mjs|cjs)\s*$/i;
const structuredLabels: Record<string, string> = {
  summary: "摘要",
  message: "说明",
  result: "结果",
  actual: "实际完成",
  tests: "检查",
  files: "文件",
  changes: "变更",
  status: "状态",
  tasks: "任务",
  plan: "计划",
  steps: "步骤",
  artifacts: "产物",
  responses: "答复",
  reads: "读取",
  writes: "写入",
  permissions: "权限",
};
function readableStructuredValue(label: string, value: unknown): string[] {
  if (value == null || value === "") return [];
  if (!Array.isArray(value) && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .slice(0, 12)
      .flatMap(([key, entry]) => readableStructuredValue(key, entry).map((line) => `- ${key}：${line}`));
  }
  if (Array.isArray(value)) {
    if (value.every((entry) => ["string", "number", "boolean"].includes(typeof entry))) {
      return [`${label}：${value.map(String).join("、")}`];
    }
    return value.slice(0, 20).flatMap((entry, index) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const fields = Object.entries(entry as Record<string, unknown>)
          .filter(([, field]) => field != null && field !== "")
          .slice(0, 6)
          .map(([key, field]) => `${key}：${Array.isArray(field) ? field.map(String).join("、") : String(field)}`)
          .join(" · ");
        return [`${label} ${index + 1}：${fields}`];
      }
      return [`${label} ${index + 1}：${String(entry)}`];
    });
  }
  return [`${label}：${String(value)}`];
}
function structuredReply(text: string) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
  for (const candidate of [text, fenced || ""]) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const fields = Object.keys(parsed).filter((key) => key in structuredLabels);
        const lines = fields.flatMap((key) =>
          readableStructuredValue(structuredLabels[key] || key, parsed[key]),
        );
        if (lines.length) return lines.join("\n");
      }
    } catch {
      // Public agent replies are often Markdown rather than JSON.
    }
  }
}
function compactAgentReply(raw: string) {
  const text = raw.replace(/\r\n/g, "\n").trim();
  const structured = structuredReply(text);
  if (structured) return structured;
  const withoutCode = text
    .replace(/```[\s\S]*?```/g, "")
    .split("\n")
    .filter((line) => !sourcePathLine.test(line))
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line, index, all) => all.indexOf(line) === index)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return withoutCode || "已完成本阶段工作，结果已写入任务产物。";
}
function shortAgentReply(raw: string, limit = 240) {
  const text = compactAgentReply(raw);
  if (text.length <= limit) return text;
  return text.slice(0, limit).trimEnd() + "…";
}

// Preserve the Markdown block boundaries. Removing blank lines before a
// horizontal rule turns the preceding paragraph into a Setext heading.
// Take the excerpt from parsed text nodes, never from half an inline token.
function replyPreview() {
  return (tree: Root) => {
    let remaining = 240;
    function trim(parent: Root | Element) {
      for (let i = 0; i < parent.children.length; i++) {
        const node = parent.children[i];
        if (!remaining || (node.type === "element" && node.tagName === "hr" && remaining < 240)) {
          parent.children.length = i;
          break;
        }
        if (node.type === "element") {
          // Never offer a copy button for a truncated code block.
          if (node.tagName === "pre" || node.tagName === "table") {
            const label = node.tagName === "pre" ? "展开查看代码" : "展开查看表格";
            parent.children.splice(i, Infinity, { type: "text", value: label });
            break;
          }
          trim(node);
        } else if (node.type === "text" && node.value.trim()) {
          const chars = Array.from(node.value);
          if (chars.length > remaining) node.value = chars.slice(0, remaining).join("").trimEnd() + "…";
          remaining = Math.max(0, remaining - chars.length);
        }
      }
    }
    trim(tree);
  };
}

const LiveReply = memo(function LiveReply({ id, text, folded }: {
  id: string; text: string; folded: boolean;
}) {
  // Avoid parsing a multi-megabyte report on every status refresh. A generous
  // lookahead keeps the first blocks intact for the short preview.
  const source = folded ? (structuredReply(text.trim()) ?? text).slice(0, 4096) : text;
  return <MarkdownBody
    id={id}
    className={folded ? "rendered-markdown reply-preview" : "rendered-markdown"}
    rehypePlugins={folded ? [replyPreview] : undefined}
    components={{ img: () => null, a: ({ children }) => <span>{children}</span> }}
  >{source}</MarkdownBody>;
});
// The most recent task result belongs to the scrollable output. Only earlier
// replies appear below the task. Runtime notes and read/checkpoint requests
// are audit events, so they live behind the execution log.
function ResponseRecord({ entry, history }: { entry: AgentResponse; history: boolean }) {
  const [expanded, expand] = useState(false);
  const title = history ? "历史答复" : entry.kind === "read" ? "补读请求"
    : entry.kind === "checkpoint" ? "待裁决问题" : "运行信息";
  const text = entry.text.trim();
  const preview = text.slice(0, 160).replace(/\s+/g, " ");
  return <details
    className={"agent-response-entry " + (history ? "agent-public" : "agent-runtime")}
    onToggle={e => expand(e.currentTarget.open)}
  >
    <summary>
      <CaretRight size={13} aria-hidden="true" />
      <small>{title}{entry.attempt > 0 && " · 第 " + entry.attempt + " 次"}</small>
      <span>{preview}{text.length > 160 ? "…" : ""}</span>
    </summary>
    {expanded && <>
      <div className="record-source">
        <small>{[entry.time && time(entry.time), entry.model, entry.evidence?.snapshotId?.slice(0, 10)]
          .filter(Boolean).join(" · ")}</small>
        <button type="button" className="soft compact-copy"
          onClick={() => void navigator.clipboard?.writeText(entry.text)}>复制原文</button>
      </div>
      <MarkdownBody className="rendered-markdown" components={{
        img: () => null, a: ({ children }) => <span>{children}</span>,
      }}>{entry.text}</MarkdownBody>
    </>}
  </details>;
}

function ResponseRecords({ entries, history = false }: {
  entries: AgentResponse[]; history?: boolean;
}) {
  if (!entries.length) return null;
  return <div className={history ? "agent-response-history" : "task-log-events"}>
    {history && <strong>历史答复 · {entries.length}</strong>}
    {entries.map((entry, i) => <ResponseRecord
      key={entry.evidence?.evidenceId || [entry.kind, entry.time, entry.attempt, history ? entries.length - i : i].join("-")}
      entry={entry}
      history={history}
    />)}
  </div>;
}

// A restarted or reused job has its persisted result but no live transport.
// Don't invent a heartbeat, request count or acceptance for such a result.
function SavedTaskOutput({ result, events, outcome }: {
  result: string; events: AgentResponse[]; outcome: string;
}) {
  if (!result && !events.length) return null;
  const title = outcome === "done" || outcome === "findings" ? "本次输出" : "未采纳的输出";
  return <section className="task-live saved-task-output" aria-label={result ? title : "任务执行记录"}>
    {result && <>
      <div className="live-head"><strong>{title}</strong><span>{result.length} 字</span></div>
      <OutputBody body={result} />
    </>}
    {events.length > 0 && <details className="task-execution-log">
      <summary>执行记录 · {events.length}</summary>
      <ResponseRecords entries={events} />
    </details>}
    {result && <div className="live-foot"><button type="button" className="copy-task-result"
      onClick={() => void navigator.clipboard?.writeText(result)}>复制原文</button></div>}
  </section>;
}

function cleanRuntimeText(raw: string) {
  const normalized = raw
    .replace(/\r/g, "")
    // Streaming providers sometimes join event separators as `****` or `__`.
    // Keep ordinary Markdown in replies, while making public progress text
    // readable and line-oriented.
    .replace(/\*{3,}|_{3,}/g, "\n")
    .replace(/\*{2}|_{2}/g, "")
    .trim();
  const parts = normalized
    .split(/\n+|(?<=[。！？.!?])\s+(?=[A-Z\u4e00-\u9fff])/u)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.filter((part, index) => parts.indexOf(part) === index).join("\n\n");
}

function hasStageReport(v: View) {
  return !!v.summary && (v.status === "partial" || v.status === "needsAction" ||
    (ended(v) && v.status !== "done" && v.summary.startsWith("## 阶段交付报告")));
}

const findingsLabel = "已交付 · 有缺口";
const hasFindings = (cell: Cell) => cell.enabled !== false && cell.state === "done" && !!cell.gaps?.length;
const hasReportGaps = (view: View) => view.status === "done" && view.cells.some(hasFindings);

function StageReport({ report, fileStatus }: { report: string; fileStatus: string }) {
  const [copyState, setCopyState] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setCopyState("报告已复制");
    } catch {
      setCopyState("请选中报告正文手动复制");
    }
  }
  return (
    <section className="deliverable stage-report" aria-label="阶段交付报告">
      <div className="inline">
        <Warning size={18} /> 部分交付 · 未全部验收
        <button type="button" className="soft compact-copy" onClick={() => void copy()}>复制报告</button>
        <small role="status">{copyState}</small>
      </div>
      <small>{fileStatus}</small>
      <details open>
        <summary>阶段交付报告</summary>
        <div className="stage-report-content" tabIndex={0} role="region" aria-label="报告正文">
          <MarkdownBody className="rendered-markdown">{report.replace(/^## 阶段交付报告\s*/, "")}</MarkdownBody>
        </div>
      </details>
    </section>
  );
}

function LiveCollaboration({
  job,
  userAvatar,
  userName,
  pendingUserMessages = [],
  heading = "实时协作对话",
  subheading = "主控与用户在右侧，执行成员在左侧",
  live = true,
}: {
  job: Job;
  userAvatar?: string;
  userName?: string;
  pendingUserMessages?: PendingUserMessage[];
  heading?: string;
  subheading?: string;
  live?: boolean;
}) {
  const { spec, view: v } = job;
  const conversationId = useId();
  const expansionKey = `agentschat.live-expanded.${v.id}`;
  const collapseKey = `agentschat.live-collapsed.${v.id}`;
  const [expandedReplies, setExpandedReplies] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(expansionKey) || "[]");
      return new Set(Array.isArray(saved) ? saved.filter((item) => typeof item === "string") : []);
    } catch {
      return new Set();
    }
  });
  const [collapsedReplies, setCollapsedReplies] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(collapseKey) || "[]");
      return new Set(Array.isArray(saved) ? saved.filter((item) => typeof item === "string") : []);
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(expansionKey, JSON.stringify([...expandedReplies]));
    } catch {
      // A private browsing context may disable storage. The control still works in memory.
    }
  }, [expandedReplies, expansionKey]);
  useEffect(() => {
    try {
      localStorage.setItem(collapseKey, JSON.stringify([...collapsedReplies]));
    } catch {
      // A private browsing context may disable storage. The control still works in memory.
    }
  }, [collapsedReplies, collapseKey]);
  const lead = spec.members[spec.main - 1];
  if (!lead) return null;
  const items: LiveChatItem[] = [];
  const addConversation = (turn: ConversationTurn) => {
    const isUser = turn.role === "user";
    const isMember = turn.role === "member";
    items.push({
      time: turn.time,
      side: isUser || !isMember ? "right" : "left",
      label: isUser ? userName || "用户" : turn.agent || lead.label || "主控",
      model: isUser ? undefined : turn.model || lead.route.model,
      text: turn.text,
      imageIds: isUser ? turn.imageIds : undefined,
      route: isUser ? undefined : isMember ? spec.members.find((m) => m.label === turn.agent)?.route || lead.route : lead.route,
      user: isUser,
    });
  };
  for (const turn of v.conversation || []) addConversation(turn);

  // Render the user's message immediately while the lead processes it. The
  // backend also persists the turn, so consume an optimistic entry as soon
  // as the persisted conversation contains the same message. This keeps a
  // single send from appearing twice while still preserving queued repeats.
  const persisted = new Set((v.conversation || []).map(t => t.messageId).filter(Boolean));
  for (const pending of pendingUserMessages) {
    if (!persisted.has(pending.id)) {
      items.push({
        time: pending.time,
        side: "right",
        label: userName || "用户",
        text: pending.text,
        imageIds: pending.imageIds,
        user: true,
        status: pending.status !== "archived",
      });
    }
    if (!["queued", "processing"].includes(pending.status)) continue;
    const planningText =
      v.status === "plan" || v.status === "planning"
        ? "主控正在根据追加要求重新规划当前计划…"
        : "主控正在接收追加消息并思考下一步…";
    items.push({
      time: pending.time + 1,
      side: "right",
      label: lead.label || "主控",
      model: lead.route.model,
      text: planningText,
      route: lead.route,
      status: true,
    });
  }

  for (const cell of v.cells) {
    const member = spec.members[cell.model - 1];
    if (!member) continue;
    for (const response of cell.responses || []) {
      if (response.kind !== "reply") continue;
      const author = response.model && response.model !== member.route.model
        ? spec.members.find(m => m.route.model === response.model) : member;
      items.push({
        time: response.time,
        side: author === lead ? "right" : "left",
        label: author?.label || response.model || member.label,
        model: response.model || member.route.model,
        stage: cell.title,
        text: response.text,
        route: author?.route,
        outcome: response.accepted === false ? "未验收" :
          response.attempt !== cell.attempt ? "历史答复" :
            ["unverified", "failed", "rejected"].includes(cell.state) ? "未验收" :
              hasFindings(cell) ? findingsLabel : undefined,
        final: /定稿|交付/.test(cell.title),
      });
    }
    if (["busy", "queued"].includes(cell.state)) {
      items.push({
        time: cell.started || v.started,
        side: cell.model === spec.main ? "right" : "left",
        label: member.label,
        model: member.route.model,
        stage: cell.title,
        text: cell.note ||
          (cell.state === "busy" ? "正在执行已派发任务…" : "等待执行空位…"),
        route: member.route,
        status: true,
      });
    }
  }
  const latestEvent = [...v.events]
    .reverse()
    .find((event) => /规划|派发|阶段|检查|回退|完成|修订/.test(event.text));
  const bodyTexts = new Set(
    v.cells.flatMap((cell) => (cell.responses || []).map((response) => cleanRuntimeText(response.text))),
  );
  const statusParts = [v.message, latestEvent?.text]
    .map((text) => text ? cleanRuntimeText(text) : "")
    .filter((text): text is string => !!text)
    .filter((text, i, all) => all.indexOf(text) === i)
    .filter((text) => !bodyTexts.has(text))
    // The final summary is rendered as its own final item below. Avoid
    // echoing it in the runtime status when the backend used the same text.
    .filter((text) => !ended(v) || text !== cleanRuntimeText(v.summary));
  const statusText = statusParts.join("\n\n");
  if (statusText) {
    items.push({
      time: latestEvent?.time || v.ended || v.started,
      side: "right",
      label: lead.label || "主控",
      model: lead.route.model,
      text: statusText,
      route: lead.route,
      status: !ended(v) && !["paused", "plan", "needsAction", "testApproval", "preview"].includes(v.status),
      outcome: hasReportGaps(v) ? findingsLabel : v.status === "done" ? undefined : phases[v.status],
    });
  }
  // The active panel presents a local report separately from model replies.
  const summaryText = v.summary && !(live && hasStageReport(v)) ? cleanRuntimeText(v.summary) : "";
  if (summaryText && ended(v) && !bodyTexts.has(summaryText)) {
    items.push({
      time: v.ended || Date.now(),
      side: "right",
      label: hasStageReport(v) ? "阶段交付报告" : lead.label || "主控",
      model: hasStageReport(v) ? undefined : lead.route.model,
      text: v.summary,
      route: lead.route,
      status: false,
      outcome: hasReportGaps(v) ? findingsLabel : v.status === "done" ? undefined : phases[v.status],
      final: true,
    });
  }
  const sorted = items
    .filter((item) => item.text.trim() || item.imageIds?.length)
    .map((item, order) => ({ item, order }))
    .sort((a, b) => a.item.time - b.item.time || a.order - b.order)
    .map(({ item }) => item);
  return (
    <section
      className={`live-collaboration ${live ? "" : "historical-live-collaboration"}`}
      aria-label={heading}
      aria-live={live ? "polite" : undefined}
    >
      <div className="conversation-heading">
        <strong>{heading}</strong>
        <small>{subheading}</small>
      </div>
      <div className="live-chat-feed">
        {sorted.map((item, index) => {
          const key = `${item.time}-${item.label}-${item.model || ""}-${item.text}`;
          const collapsible = !item.user && item.text.length > 240;
          const expanded = item.final
            ? !collapsedReplies.has(key)
            : expandedReplies.has(key);
          const contentId = `${conversationId}-reply-${index}`;
          return (
            <article
              key={key}
              className={["live-chat-message", item.side, item.status && "status", collapsible && "long-reply"].filter(Boolean).join(" ")}
            >
              {item.user ? (
                <UserPortrait src={userAvatar} size={42} label={userName} />
              ) : item.route ? (
                <Portrait route={item.route} size={42} />
              ) : null}
              <div className={`live-chat-body ${item.user ? "user-message" : ""}`}>
                {!item.user && (
                  <header>
                    <span className="live-chat-author">
                      <b title={item.label}>{item.label}</b>
                      {item.model && <small title={item.model}>{item.route && item.route.model === item.model
                        ? routeModelLabel(item.route) : item.model}</small>}
                    </span>
                    <span className={"live-chat-state " + (item.status || item.outcome ? "active" : "complete")}>
                      {item.outcome || (item.status ? "进行中" : collapsible && !expanded ? "已收起" : "已完成")}
                    </span>
                    {collapsible && (
                      <button
                        type="button"
                        className="live-chat-toggle"
                        aria-expanded={expanded}
                        aria-controls={contentId}
                        onClick={() => {
                          if (item.final) {
                            setCollapsedReplies((current) => {
                              const next = new Set(current);
                              if (next.has(key)) next.delete(key); else next.add(key);
                              return next;
                            });
                          } else {
                            setExpandedReplies((current) => {
                              const next = new Set(current);
                              if (next.has(key)) next.delete(key); else next.add(key);
                              return next;
                            });
                          }
                        }}
                      >
                        {expanded ? "收起" : "展开答复"}<CaretRight size={12} aria-hidden="true" />
                      </button>
                    )}
                  </header>
                )}
              <PictureStrip ids={item.imageIds} />
              <LiveReply id={contentId} text={item.text} folded={collapsible && !expanded} />
              </div>
            </article>
          );
        })}
        {!sorted.length && (
          <p className="caption">主控会在这里解释目标并显示后续派发。</p>
        )}
      </div>
    </section>
  );
}

function HistoricalRounds({ history, userName, archived }: {
  history: Job[]; userName?: string; archived: PendingUserMessage[];
}) {
  if (!history.length) return null;
  return (
    <section className="historical-rounds" aria-label="上一轮项目会话">
      <div className="conversation-heading">
        <strong>上一轮项目会话</strong>
        <small>保留规划、执行成员和对应的实时对话</small>
      </div>
      <div className="historical-round-list">
        {history.slice().reverse().map((item, index) => (
          <details key={item.view.id} className="historical-round">
            <summary>
              <span className="historical-round-title">
                <b>{item.spec.title || `第 ${history.length - index} 轮规划`}</b>
                <small>
                  {item.view.cells.length} 项任务 · {hasReportGaps(item.view) ? findingsLabel : ended(item.view) ? phases[item.view.status] : "执行中"}
                </small>
              </span>
              <span className="historical-round-actors">
                {item.spec.members.slice(0, 5).map((member) => (
                  <Portrait key={member.route.id} route={member.route} size={27} />
                ))}
              </span>
            </summary>
            <div className="historical-round-body">
              <MarkdownBody className="historical-round-goal rendered-markdown">
                {visibleGoal(item.spec.goal)}
              </MarkdownBody>
              <div className="historical-round-plan" aria-label="上一轮任务规划">
                {item.view.cells.map((cell, taskIndex) => {
                  const member = item.spec.members[cell.model - 1];
                  return (
                    <div className="historical-task" key={`${item.view.id}-${taskIndex}`}>
                      {member?.route && <Portrait route={member.route} size={28} />}
                      <span>
                        <b>#{taskIndex + 1} {cell.title}</b>
                        <small>{member?.label || "未指定模型"} · {hasFindings(cell) ? findingsLabel : cellStatus[cell.state] || cell.state}</small>
                      </span>
                    </div>
                  );
                })}
              </div>
              <LiveCollaboration
                job={item}
                userName={userName}
                pendingUserMessages={archived.filter(message => message.target?.runId === item.view.id)}
                heading="上一轮实时对话"
                subheading="按原轮次保留主控、用户和执行成员消息"
                live={false}
              />
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

function visibleGoal(goal: string) {
  return goal.replace(/\n主控模型建议：[\s\S]*$/u, "").trim();
}
const pathKey = (file: string) => file.replace(/\\/g, "/").toLowerCase();
function affectedTasks(data: Task[], file: string) {
  const matches = (path: string) => pathKey(path) === pathKey(file);
  return data.flatMap((t, i) => {
    const access = t.writes.some(matches)
      ? "writes"
      : t.reads.some(matches)
        ? "reads"
        : null;
    return access ? [{ i, access }] : [];
  });
}
const cellStatus: Record<string, string> = {
  pending: "待执行",
  queued: "排队",
  checkpoint: "待主控复核",
  busy: "执行中",
  done: "已完成",
  failed: "失败",
  cancelled: "已停止",
  skipped: "本轮跳过",
  rejected: "已退回",
  unverified: "待核验",
};
export const seconds = (n: number) =>
  n >= 60000
    ? Math.floor(n / 60000) + " 分 " + Math.floor((n % 60000) / 1000) + " 秒"
    : (n / 1000).toFixed(1) + " 秒";
const time = (stamp: number) =>
  new Date(stamp).toLocaleTimeString("zh-CN", { hour12: false });
function DiffPanel({
  data,
  close,
  nature,
  applied,
  state,
}: {
  data: Diff;
  close: () => void;
  nature?: string;
  applied?: boolean;
  state?: string;
}) {
  const a = data.before.split("\n"),
    b = data.after.split("\n");
  let start = 0,
    last = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (
    last < a.length - start &&
    last < b.length - start &&
    a[a.length - last - 1] === b[b.length - last - 1]
  )
    last++;
  const [whole, all] = useState(false);
  const full = whole || !data.before;
  return (
    <Sheet
      wide
      title={data.path}
      hint={
        data.binary
          ? "幻灯片 • 页面内容预览"
          : data.before
            ? "原始内容和候选版本 · 红色删除，绿色新增"
            : "新增文件 · 候选内容"
      }
      onClose={close}
      footer={
        <>
          {!!data.before && (
            <button className="soft" onClick={() => all(!whole)}>
              {whole ? "只看变更范围" : "显示完整文件"}
            </button>
          )}
          <button className="strong" onClick={close}>
            返回
          </button>
        </>
      }
    >
      <div className="diff-meta" role="status">
        <span className={applied ? "diff-state applied" : "diff-state candidate"}>
          {state || (applied ? "已应用" : "候选 · 尚未应用")}
        </span>
        <span>{nature === "add" ? "新增文件" : nature === "delete" ? "删除文件" : "前后版本"}</span>
        <span className="mono-path" title={data.path}>{data.path}</span>
      </div>
      <div className="diff-view">
        {start > 0 && (
          <pre>
            {a.slice(full ? 0 : Math.max(0, start - 3), start).join("\n")}
          </pre>
        )}
        {data.before && a.length - last > start && (
          <pre className="deleted">
            {a
              .slice(start, a.length - last)
              .map((l) => "− " + l)
              .join("\n")}
          </pre>
        )}
        {b.length - last > start && (
          <pre className="added">
            {b
              .slice(start, b.length - last)
              .map((l) => (data.binary ? l : "+ " + l))
              .join("\n")}
          </pre>
        )}
        {last > 0 && (
          <pre>
            {b
              .slice(b.length - last, full ? undefined : b.length - last + 3)
              .join("\n")}
          </pre>
        )}
      </div>
    </Sheet>
  );
}
function PreconditionPanel({ items }: { items: PreconditionEvidence[] }) {
  const listId = useId();
  const passed = items.filter(item => item.status === "passed").length;
  const pending = items.filter(item => item.status === "candidate").length;
  const problems = items.filter(item => !["passed", "candidate"].includes(item.status));
  // Ignore polling timestamps. Reopen only for a changed set of blockers.
  const signature = JSON.stringify(problems.map(item => [item.task, item.operation, item.path, item.status]));
  const [choice, toggle] = useState<{ signature: string; open: boolean }>();
  const open = choice?.signature === signature ? choice.open : problems.length > 0;
  const failed = problems.filter(item => item.status === "failed").length;
  const unknown = problems.length - failed;
  const status = [
    `通过 ${passed}/${items.length}`,
    pending && `待生成 ${pending}`,
    failed && `未通过 ${failed}`,
    unknown && `未知 ${unknown}`,
  ].filter(Boolean).join(" · ");
  return (
    <section className="precondition-panel" aria-label="关键前置检查">
      <button type="button" className="precondition-toggle" aria-expanded={open}
        aria-controls={listId} onClick={() => toggle({ signature, open: !open })}>
        <strong><CaretRight aria-hidden="true" />关键前置检查</strong>
        <span data-problem={problems.length > 0}>{status}</span>
        <small>最近核对 {time(Math.max(...items.map(item => item.checked)))}</small>
      </button>
      <ul id={listId} hidden={!open}>
        {items.map(item => (
          <li key={`${item.task}-${item.operation}-${item.path}`} data-status={item.status}>
            <b>{item.status === "passed" ? "通过" : item.status === "candidate" ? "待生成" :
              item.status === "failed" ? "未通过" : "未知"}</b>
            <span>任务 #{item.task} · {item.operation} · {item.path}</span>
            <small>{item.evidence}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function RunPanel({
  job,
  pictureDraft,
  onPictures,
  pictureRoute,
  projectId,
  onUpdate,
  onDraft,
  onRestore,
  restoring,
  savingReasoning,
  onActivity,
  unsaved,
  routeProblem,
  again,
  report,
  continueConversation,
  queueKey,
  userAvatar,
  userName,
  history = [],
}: PictureProps & {
  job: Job;
  pictureRoute?: Job["spec"]["members"][number]["route"];
  projectId: string;
  onUpdate: (v: View) => void;
  onDraft: (tasks: Task[]) => void;
  onRestore: (intent?: "continue" | "restart") => void;
  restoring: boolean;
  savingReasoning: boolean;
  onActivity: (active: boolean) => void;
  unsaved: boolean;
  routeProblem: (id: number) => string;
  again: (goal: string) => void;
  report: (error: string) => void;
  continueConversation: (message: string, sentAt?: number, messageId?: string, target?: DeliveryTarget, imageIds?: string[]) => Promise<View | void>;
  queueKey?: string;
  userAvatar?: string;
  userName?: string;
  history?: Job[];
}) {
  const { spec, view: v } = job;
  const visibleAgentContext = mergeAgentContexts([
    ...history.map((item) => item.view.agentContext),
    v.agentContext,
  ]);
  const draft = job.draft;
  const edit = (tasks: Task[]) => onDraft(tasks.map(taskOnly));
  const mode = recoveryMode(v);
  const stageReport = hasStageReport(v) ? v.summary : archivedReport(v);
  const restartWithReview = !!v.reusableTaskIds?.length || v.status === "partial" ||
    v.status === "failed" || !!v.failures?.length || v.offlineFrom === "needsAction";
  const [tab, pick] = useState<"tasks" | "files" | "events">("tasks");
  const [acting, set] = useState(false);
  const loading = acting || savingReasoning;
  const [confirmation, confirmAction] = useState<{
    action: string; id: string; version: number; snapshotId?: string;
  } | null>(null);
  const decision = confirmation?.action;
  const [diff, show] = useState<Diff | null>(null);
  const [now, clock] = useState(Date.now());
  const [fail, error] = useState("");
  const board = useRef<HTMLDivElement>(null);
  const [blocked, setBlocked] = useState<ScopeBlock | null>(null);
  const [scopeRevision, refreshScope] = useState(0);
  const [notice, setNotice] = useState("");
  const [conversationInput, setConversationInput] = useState("");
  const pictures = usePictureComposer({
    pictureDraft, onPictures, route: pictureRoute, room: queueKey ?? v.id,
    text: conversationInput, setText: setConversationInput, locked: savingReasoning,
  });
  const [conversationBusy, setConversationBusy] = useState(false);
  const pendingStorageKey = `agentschat.pending-project-messages.${queueKey ?? v.id}`;
  const deliveryTarget: DeliveryTarget = {
    runId: v.id,
    // New messages in a legacy completed room use the current project and
    // room identity. Existing queued records keep their original target and
    // therefore remain non-replayable until the original round is verified.
    projectId: spec.projectId || v.projectId || projectId,
    roomId: queueKey || spec.roomId || v.roomId || "",
    nextPlan: ended(v),
  };
  const [storedMessages, setStoredMessages] = useState<PendingUserMessage[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(pendingStorageKey) || "[]");
      return restoreMessages(saved, deliveryTarget);
    } catch {
      return [];
    }
  });
  const storedMessagesRef = useRef(storedMessages);
  const pendingUserMessages = storedMessages.filter(item => item.status !== "archived");
  const archivedMessages = storedMessages.filter(item => item.status === "archived");
  const queueDetailsId = useId();
  const queueExpanded = noticeExpanded(pendingUserMessages, v.id);
  // Settle the old round before the new run paints or drains its queue.
  useLayoutEffect(() => {
    const records = v.appendMessages || [];
    if (!storedMessagesRef.current.some(item => item.status !== "archived")) return;
    updatePendingMessages(items =>
      retirePriorMessages(items, deliveryTarget, v, history).flatMap((item) => {
        if (item.status === "archived") return [item];
        const target = item.target;
        const current = target?.runId === v.id;
        const match = (entry: AppendMessage) => entry.id === item.id && entry.runId === target?.runId;
        const record = records.find(match) ?? (!current && target?.roomId === queueKey && target?.projectId === projectId
          ? history.find(old => old.view.id === target.runId)?.view.appendMessages?.find(match)
          : undefined);
        if (record && (current || ["applied","cancelled","failed","stopped"].includes(record.status))) {
          return reconcileMessage(item, record, v.id);
        }
        if (!current && (item.status === "queued" || item.status === "processing")) {
          return [{ ...item, status: "unknown" as const, error: "原轮投递待核对，未在新计划重发" }];
        }
        return [item];
      }),
    );
  }, [v.id, v.status, v.snapshotId, v.stage, v.appendMessages]);
  useEffect(() => {
    if (storedMessagesRef.current !== storedMessages) return;
    try {
      if (storedMessages.length) localStorage.setItem(pendingStorageKey, JSON.stringify(storedMessages));
      else localStorage.removeItem(pendingStorageKey);
    } catch {
      // Queue visibility remains available in memory when storage is full.
    }
  }, [storedMessages, pendingStorageKey]);
  const conversationDraining = useRef(false);
  const continueConversationRef = useRef(continueConversation);
  continueConversationRef.current = continueConversation;
  const finished = ended(v);
  const materialGaps = finished
    ? [...new Set(v.cells.filter(hasFindings).flatMap(c => c.gaps ?? []))]
    : [];
  const frames = useFrames(
    v.id,
    ["planning", "working", "paused", "stopping"].includes(v.status),
  );
  const plan = v.status === "plan",
    testing = v.status === "testApproval",
    preview = v.status === "preview",
    working = v.status === "working";
  const appendActive = pendingUserMessages.some(
    (item) => item.target?.runId === v.id && (item.status === "queued" || item.status === "processing"),
  );
  useEffect(() => {
    onActivity(acting || appendActive || conversationBusy);
    return () => onActivity(false);
  }, [onActivity, acting, appendActive, conversationBusy]);
  const preconditions = v.preconditions || [];
  const acceptanceState = v.filesApplied && v.acceptedSnapshot
    ? "用户已验收并写入项目目录"
    : v.previewWritten
      ? finished ? "预览未完全撤回，请人工核对" : "已写入本地预览，等待验收"
      : v.status === "applying"
        ? "正在核对文件"
        : v.status === "done"
          ? v.snapshotId ? "报告已完成，无文件写入" : "历史记录缺少写入凭据"
          : preview ? "待验收，尚未写入项目目录"
            : v.changes.length ? "候选变更已生成，尚未应用" : "尚未产生候选变更";
  const diffState = v.filesApplied && v.acceptedSnapshot
    ? "已应用"
    : v.previewWritten
      ? "本地预览 · 尚未验收"
      : "候选 · 尚未应用";
  useEffect(() => {
    confirmAction(null);
    show(null);
  }, [v.id, v.version, v.snapshotId]);
  useEffect(() => {
    if (testing || preview || v.status === "needsAction") pick("files");
    if (finished || v.status === "failed") pick("tasks");
  }, [v.status]);
  useEffect(() => {
    if (finished || loading) return;
    let stop = false;
    let seen = JSON.stringify(v);
    let timer = 0;
    async function poll() {
      try {
        const next = await invoke<View>("flow_status", { id: v.id });
        if (stop) return;
        clock(Date.now());
        const fingerprint = JSON.stringify(next);
        if (fingerprint !== seen) {
          seen = fingerprint;
          onUpdate(next);
        }
        if (ended(next)) return;
      } catch (e) {
        if (stop) return;
        if (String(e).includes("离线")) {
          onUpdate(interrupt(v));
          return;
        }
        error("无法刷新进度 · " + String(e));
      }
      if (!stop)
        timer = window.setTimeout(
          poll,
          plan || testing || preview ? 2000 : 650,
        );
    }
    timer = window.setTimeout(poll, 400);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [v.id, finished, loading, v.version]);
  async function act(action: string) {
    if (loading) return;
    if (["cancel", "test", "apply", "preview_write"].includes(action) && action !== decision) {
      confirmAction({ action, id: v.id, version: v.version, snapshotId: v.snapshotId });
      return;
    }
    confirmAction(null);
    set(true);
    error("");
    setBlocked(null);
    setNotice("");
    report("");
    try {
      const updated = await invoke<View>("flow_action", {
        id: confirmation?.id ?? v.id,
        version: confirmation?.version ?? v.version,
        snapshotId: confirmation?.snapshotId ?? v.snapshotId ?? null,
        action,
        tasks: action === "approve" ? (draft ?? null) : null,
      });
      onUpdate(updated);
    } catch (e) {
      if (String(e).includes("执行已离线")) {
        onUpdate(interrupt(v));
      } else if (action === "approve" && isScopeBlock(e)) {
        pick("tasks");
        setBlocked(e);
      } else error(String(e));
    } finally {
      set(false);
    }
  }
  async function resolveIssue(action: string, taskIds: string[], assignments?: Record<string,number>) {
    if (action === "save") return act("save");
    if (loading) return;
    set(true);
    error("");
    try {
      if (action === "restart") {
        const saved = await invoke<View>("flow_action", {
          id: v.id, version: v.version, snapshotId: v.snapshotId, action: "save", tasks: null,
        });
        onUpdate(saved);
        if (saved.status === "saved") onRestore("restart");
      } else {
        onUpdate(await invoke<View>("flow_resolve", {
          id: v.id, version: v.version, snapshotId: v.snapshotId, action, taskIds, assignments,
        }));
      }
    } catch (e) {
      if (String(e).includes("执行已离线")) onUpdate(interrupt(v));
      else error(String(e));
    } finally { set(false); }
  }
  async function holdScope(kind: "module" | "task", key: string, paused: boolean) {
    if (loading || appendActive) return;
    set(true);
    error("");
    try {
      onUpdate(await invoke<View>("flow_scope", {
        id: v.id, version: v.version, snapshotId: v.snapshotId ?? "", kind, key, paused,
      }));
    } catch (e) { error(String(e)); } finally { set(false); }
  }
  async function inspect(path: string) {
    try {
      show(await invoke<Diff>("flow_diff", { id: v.id, path }));
    } catch (e) {
      error("历史候选快照不可用，未读取当前磁盘内容。请在原运行实例中查看前后版本。\n" + String(e));
    }
  }
  const done = v.cells.filter((c) => c.state === "done").length;
  const reuse = plan ? v.reusableTaskIds || [] : [];
  const running = v.cells.filter((c) => c.state === "busy").length;
  const last = v.tests.slice().reverse().find(p => p.current && p.evidence?.runId === v.id);
  const progress = v.cells.length ? (100 * done) / v.cells.length : 0;
  const data = plan || mode === "plan" ? (draft ?? v.cells) : v.cells;
  const reviewNote = plan ? reviewWarning(spec, data) : "";
  const unavailable =
    plan && job.restoredFrom
      ? data.filter(t => !reuse.includes(t.taskId || "")).map((t) => routeProblem(t.model)).find(Boolean)
      : "";
  const affected = blocked ? affectedTasks(data, blocked.blockedFile) : [];
  function updatePendingMessages(
    update: (items: PendingUserMessage[]) => PendingUserMessage[],
  ) {
    const next = update(storedMessagesRef.current);
    storedMessagesRef.current = next;
    setStoredMessages(next);
    // Record "processing" synchronously before IPC, including an abrupt reload.
    try { localStorage.setItem(pendingStorageKey, JSON.stringify(next)); } catch { /* keep in memory */ }
    return next;
  }
  async function checkDelivery(item: PendingUserMessage, cause?: string) {
    const target = item.target;
    let receipt: AppendMessage | undefined;
    try {
      if (!target) throw Error("旧版队列缺少原轮标识，不能自动重发");
      receipt = await invoke<AppendMessage>("flow_receipt", {
        id: target.runId, projectId: target.projectId, roomId: target.roomId, messageId: item.id,
      });
      if (target.runId === v.id) {
        const latest = await invoke<View>("flow_status", { id: target.runId }).catch(() => undefined);
        if (latest) onUpdate(latest);
      }
    } catch (e) {
      // A missing receipt cannot tell us whether a client ran. Preserve the
      // original send failure as well, so recovery does not hide its cause.
      const detail = String(e);
      cause = cause && cause !== detail ? cause + " · " + detail : detail;
    }
    updatePendingMessages(items => items.flatMap(entry => entry.id === item.id
      ? reconcileMessage(entry, receipt, v.id, cause) : [entry]));
    return receipt;
  }
  async function drainConversationQueue() {
    if (conversationDraining.current) return;
    conversationDraining.current = true;
    setConversationBusy(true);
    try {
      while (true) {
        const next = storedMessagesRef.current.find(item => item.status === "queued");
        if (!next) break;
        if (!hasDeliveryIdentity(next.target) || !hasDeliveryIdentity(deliveryTarget) || !sameTarget(next.target, deliveryTarget)) {
          await checkDelivery(next);
          continue;
        }
        updatePendingMessages(items => items.map(item => item.id === next.id
          ? { ...item, status: "processing" } : item));
        error("");
        try {
          const updated = await continueConversationRef.current(next.text, next.time, next.id, next.target, next.imageIds);
          const record = updated?.appendMessages?.find(entry => entry.id === next.id);
          if (updated && record) {
            updatePendingMessages(items => items.flatMap(entry => entry.id === next.id
              ? reconcileMessage(entry, record, updated.id) : [entry]));
          } else await checkDelivery(next);
          if (updated && updated.id !== v.id) break;
        } catch (e) {
          if (e instanceof PictureError) {
            // The image could not be prepared locally. No IPC was attempted.
            updatePendingMessages(items => items.map(entry => entry.id === next.id
                ? { ...entry, status: "unsent", error: e.message, folded: false, noticeRun: v.id } : entry));
            error(e.message);
            continue;
          }
          const receipt = await checkDelivery(next, String(e));
          if (receipt?.status !== "applied" || receipt.needsPlan) error(String(e));
        }
      }
    } finally {
      conversationDraining.current = false;
      setConversationBusy(false);
    }
  }
  function cancelQueuedConversation(id: string) {
    updatePendingMessages(items => items.filter(item => item.id !== id || item.status === "processing"));
  }
  function restoreUnsent(item: PendingUserMessage) {
    if (item.status !== "unsent" || !pictures.canRestore) return;
    setConversationInput(item.text);
    if (item.imageIds?.length) onPictures({ ids: item.imageIds, caption: item.text });
    cancelQueuedConversation(item.id);
    error("");
  }
  async function retryQueuedConversation(item: PendingUserMessage) {
    if (!sameTarget(item.target, deliveryTarget)) return;
    const receipt = await checkDelivery(item);
    if (!storedMessagesRef.current.some(entry => entry.id === item.id && entry.status !== "archived")) return;
    if (receipt?.status === "applied" && receipt.needsPlan && item.target?.nextPlan) {
      updatePendingMessages(items => items.map(p => p.id === item.id
        ? { ...p, status: "queued", error: undefined } : p));
    } else if (receipt && ["failed","stopped"].includes(receipt.status)) {
      updatePendingMessages(items => [...items.filter(p => p.id !== item.id), {
        ...item, id: crypto.randomUUID(), time: Date.now(), status: "queued", folded: false, noticeRun: v.id,
        target: { ...deliveryTarget, retryOf: item.id }, error: undefined,
      }]);
    } else return;
    void drainConversationQueue();
  }
  async function sendConversation() {
    const text = pictures.message;
    if (pictures.disabled) return;
    const pending: PendingUserMessage = {
      id: crypto.randomUUID(),
      time: Date.now(),
      text,
      imageIds: pictures.ids.length ? pictures.ids : undefined,
      target: deliveryTarget,
      status: "queued",
    };
    // Clear the composer before dispatching so another instruction can be
    // entered immediately. Requests are serialized to preserve lead context.
    updatePendingMessages((items) => [...items, pending]);
    pictures.clear();
    void drainConversationQueue();
  }
  useEffect(() => {
    if (storedMessagesRef.current.some((item) => item.status === "queued")) {
      void drainConversationQueue();
    }
    // A queue is scoped to this run id. It is intentionally resumed when the
    // user returns to the conversation after switching projects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.id, finished]);
  const canExclude =
    blocked &&
    affected.length > 0 &&
    affected.every(({ access }) => access === "reads") &&
    (!spec.reportOnFailure ||
      data.some((t) =>
        t.reads.some((p) => pathKey(p) !== pathKey(blocked.blockedFile)),
      ));
  function locate(i: number, access: string) {
    pick("tasks");
    requestAnimationFrame(() => {
      const card = board.current?.querySelector<HTMLDetailsElement>(
        '[data-task="' + i + '"]',
      );
      const editor = card?.querySelector<HTMLDetailsElement>(".scope-editor");
      const field = editor?.querySelector<HTMLTextAreaElement>(
        '[data-access="' + access + '"]',
      );
      if (!card || !editor || !field) return;
      card.open = editor.open = true;
      field.focus({ preventScroll: true });
      const start = field.value
        .split("\n")
        .findIndex(
          (p) => blocked && pathKey(p.trim()) === pathKey(blocked.blockedFile),
        );
      if (start >= 0) {
        const lines = field.value.split("\n");
        const pos = lines
          .slice(0, start)
          .reduce((n, line) => n + line.length + 1, 0);
        field.setSelectionRange(pos, pos + lines[start].length);
      }
      field.scrollIntoView({ block: "center" });
    });
  }
  function excludeReads() {
    if (!blocked || !canExclude || loading) return;
    edit(
      data.map((t) => ({
        ...t,
        reads: t.reads.filter(
          (p) => pathKey(p) !== pathKey(blocked.blockedFile),
        ),
      })),
    );
    refreshScope((n) => n + 1);
    setNotice(
      "已从 " +
        affected.length +
        " 项任务的读取清单移除该路径。磁盘文件未改动，请核对计划后重新批准。",
    );
    setBlocked(null);
    pick("tasks");
  }
  function change(i: number, patch: Partial<Task>) {
    const next = data.map((t, n) => (i === n ? { ...t, ...patch } : t));
    edit(next);
    setNotice("");
    if (blocked && !affectedTasks(next, blocked.blockedFile).length)
      setBlocked(null);
  }
  return (
    <>
      <div ref={board} className="project-scroll board" data-phase={v.status}>
        <HistoricalRounds history={history} userName={userName} archived={archivedMessages} />
        <div className="run-top">
          <div className="inline spaced">
            <small className="eyebrow">
              {spec.title} · {time(v.started)}
            </small>
            <span className={"state " + (hasReportGaps(v) ? "unverified" : v.status)}>
              {!finished && !testing && !preview && !plan && (
                <span className="activity-dot" />
              )}
              {hasReportGaps(v) ? findingsLabel : phases[v.status]}
            </span>
          </div>
          <MarkdownBody className="run-goal rendered-markdown">
            {visibleGoal(spec.goal)}
          </MarkdownBody>
          <div className="run-metrics">
            <span>
              <GitBranch />
              {done} / {v.cells.length} 项
            </span>
            <span>
              <Lightning />
              {running ? running + " 项运行中" : "并发峰值 " + v.peak}
            </span>
            <span>
              <ArrowsClockwise />
              {v.calls} 次请求{!!v.checkpointCalls && " · 事件复核 " + v.checkpointCalls + " 次"}
            </span>
            <span title="累计执行时间，不含等待确认、暂停和待处理时间" data-elapsed-ms={elapsedTime(v, now)}>
              <Timer />
              {seconds(elapsedTime(v, now))}
            </span>
            {!!(v.rollbackCount || v.mainTakeover) && (
              <span title="整轮自动修订批次，同批任务只扣一次">
                <ArrowsClockwise />
                回退 {v.rollbackCount || 0}/{v.maxRollback ?? spec.maxRollback ?? 2}
                {v.mainTakeover ? " · 主控接管" : ""}
              </span>
            )}
            {!finished && <MonitorButton compact />}
          </div>
          <UsagePanel view={v} />
          <ModulePanel spec={spec} view={v} tasks={data} edit={edit} hold={holdScope}
            disabled={loading || appendActive} />
          <div
            className={
              "progress-line " + (v.status === "planning" ? "shimmer" : "")
            }
          >
            <i style={{ width: progress + "%" }} />
          </div>
          <div className="phase-msg">
            {v.status === "interrupted" ? offlineMessage(v) : v.message}
          </div>
          {reviewNote && <p role="status" className="caption">{reviewNote}</p>}
          {v.status === "needsAction" && <Resolution key={v.id + v.version}
            view={v} spec={spec} disabled={loading || appendActive} resolve={resolveIssue} />}
          {stageReport && <StageReport key={"report-" + v.id + v.version}
            report={stageReport} fileStatus={acceptanceState} />}
          {preconditions.length > 0 && <PreconditionPanel key={v.id} items={preconditions} />}
        </div>
        <div className="run-tabs">
          {(
            [
              ["tasks", "任务", GitBranch, v.cells.length],
              spec.reportOnFailure
                ? (["files", "测试记录", Flask, v.tests.length] as const)
                : (["files", "改动与测试", Files, v.changes.length] as const),
              ["events", "调度记录", Clock, v.events.length],
            ] as const
          ).map(([key, label, Icon, n]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => pick(key)}
            >
              <Icon />
              {label} <span>{n}</span>
            </button>
          ))}
        </div>
        {tab === "tasks" && (
          <>
            {v.status === "planning" && (
              <div className="planning-box">
                <Portrait route={spec.members[spec.main - 1].route} size={50} />
                <div>
                  <strong>{spec.members[spec.main - 1].label} 正在规划</strong>
                  <small>
                    共 {v.fileCount} 个可见文件 · 已授权 {spec.members.length}{" "}
                    个模型
                  </small>
                  <small>本阶段提供文件名清单，批准计划后读取正文。</small>
                </div>
              </div>
            )}
            {frames[0] && v.status === "planning" && (
              <TaskOutput now={now} frame={frames[0]} />
            )}
            {plan && (
              <p className="callout">
                <ShieldCheck />
                {spec.reportOnFailure
                  ? "请核对读取清单和负责检查的模型。本轮只做诊断，不改项目文件。"
                  : "批准后按分工提供文件正文、相关上游消息和变更。可改派模型或收窄读写范围。写入项目仍需单独确认。"}
                超过通道或自定义上限的长输入将分段核对后汇总，可能增加模型调用和费用。
                {spec.repair && `可修复问题最多返工 ${spec.maxRollback ?? 2} 次，达到上限后由主控在已授权范围内接管剩余任务。`}
              </p>
            )}
            {finished && !stageReport && (v.summary || v.changes.length > 0) && (
              <div className="deliverable">
                <div className="inline">
                  {v.status !== "done" || materialGaps.length > 0 ? (
                    <Warning size={19} />
                  ) : (
                    <CheckCircle size={19} />
                  )}
                  {spec.reportOnFailure
                    ? last?.ok
                      ? "测试报告"
                      : "未通过 · 诊断报告"
                    : "交付状态与模型摘要"}
                </div>
                <div className="acceptance-current">
                  <strong>当前文件状态 · {acceptanceState}</strong>
                  <small>
                    {v.ended ? `程序记录时间 ${time(v.ended)}` : "程序仍在执行"} ·
                    {v.changes.length ? ` 候选 ${v.changes.length} 个文件` : " 无候选文件"}
                  </small>
                </div>
                {materialGaps.length > 0 && (
                  <details aria-label="已交付报告中的材料缺口">
                    <summary>报告已交付 · {materialGaps.length} 项材料缺口待核验</summary>
                    <ul>{materialGaps.map(gap => <li key={gap}>{gap}</li>)}</ul>
                  </details>
                )}
                {v.summary && (
                  <details className="raw-model-summary" open={false}>
                    <summary>{materialGaps.length ? "报告与待核验项" : "模型原始摘要（生成时保留）"}</summary>
                    <MarkdownBody className="rendered-markdown">{v.summary}</MarkdownBody>
                  </details>
                )}
              </div>
            )}
            {spec.stages.map((phase, n) => {
              const group = data
                .map((t, i) => ({ t, i }))
                .filter(({ t }) => t.stage === n + 1);
              if (!group.length) return null;
              return (
                <section className="task-group" key={n}>
                  <div className="task-heading">
                    <span className="stage-n">{n + 1}</span>
                    <strong>{phase.title}</strong>
                    <small>
                      {phase.parallel ? "可并行" : "顺序执行"} ·{" "}
                      {levels[phase.access]}上限
                    </small>
                  </div>
                  {group.map(({ t, i }) => {
                    const cell = v.cells[i];
                    const frame = !plan ? currentTaskFrame(cell, frames[i + 1]) : undefined;
                    const { result, history: pastReplies, events } = taskOutputs(cell);
                    const outcome = hasFindings(cell) ? "findings" : cell.state;
                    const m = spec.members[t.model - 1];
                    const plannedAccess = taskAccess(spec, { ...t, access: undefined }, m);
                    const reviewedAccess = taskAccess(spec, t, m);
                    const dependencies = prerequisites(data, i);
                    const pinned = phase.pinned > 0 || phase.kind === "summary";
                    const keep = reuse.includes(t.taskId || "");
                    const dur = cell.started
                      ? seconds(
                          Math.max(
                            0,
                            (cell.ended || v.ended || now) - cell.started,
                          ),
                        )
                      : "";
                    return (
                      <details
                        key={i}
                        className="task-card"
                        data-task={i}
                        style={mark(m?.route)}
                        data-state={cell.state}
                        open={
                          plan ||
                          cell.state === "failed" ||
                          cell.state === "rejected"
                            ? true
                            : undefined
                        }
                      >
                        <summary>
                          <Portrait route={m.route} size={34} />
                          <div className="flex-text">
                            <strong>
                              #{i + 1}　{t.title}
                            </strong>
                            <small>
                              {m.label} · {labels[m.route.engine]}{" "}
                              {cell.attempt > 1 && "· 执行 " + cell.attempt + " 次 "}
                              {!!cell.repairs && "· 修订 " + cell.repairs + " 次 "}
                              {!!cell.corrections && "· 补交 " + cell.corrections + " 次 "}
                              {!!cell.checkpoints && "· 提请复核 " + cell.checkpoints + " 次 "}
                              {dur ? "· " + dur : ""}
                              {cell.state === "busy" && (
                                <OutputHint frame={frame} now={now} />
                              )}
                            </small>
                          </div>
                          {!plan && (
                            <span className={"state " + (hasFindings(cell) ? "unverified" : cell.state)}>
                              {hasFindings(cell) ? findingsLabel : cellStatus[cell.state]}
                            </span>
                          )}
                          <CaretRight className="chevron" />
                        </summary>
                        {!!cell.note && <p className="waiting">{cell.note}</p>}
                        <div className="task-body">
                          {frame ? (
                            <TaskOutput
                              key={frame.started || frame.round}
                              frame={frame}
                              now={now}
                              outcome={outcome}
                              result={result}
                              records={<ResponseRecords entries={events} />}
                              publicOnly
                            />
                          ) : (
                            <SavedTaskOutput result={result} events={events} outcome={outcome} />
                          )}
                          {cell.state === "busy" && !frame && (
                            <p className="live-empty">
                              正在准备任务上下文，等待客户端…
                            </p>
                          )}
                          {plan && keep && <p className="caption">批准后重新核对这项只读成果。若要重新执行或改派此项，请选择“改为从头执行”。</p>}
                          {plan && !keep && (
                            <div className="task-assignment-controls">
                              <label className="task-enable">
                                <input
                                  type="checkbox"
                                  aria-label={"本轮执行任务 " + (i + 1)}
                                  disabled={pinned || loading}
                                  checked={t.enabled !== false}
                                  onChange={(e) =>
                                    change(i, {
                                      enabled: e.target.checked,
                                      why: e.target.checked
                                        ? "用户重新纳入本轮执行"
                                        : "用户暂不执行，可在下一轮重新启用",
                                    })
                                  }
                                />
                                本轮执行
                              </label>
                              <label>
                                执行模型
                                <select
                                  aria-label={"任务模型 " + (i + 1)}
                                  disabled={pinned || loading || t.enabled === false}
                                  value={t.model}
                                  onChange={(e) =>
                                    change(i, {
                                      model: Number(e.target.value),
                                      why: reuse.length ? t.why : "用户手动指定",
                                    })
                                  }
                                >
                                  {spec.members.map((member, j) => (
                                    <option key={member.route.id} value={j + 1}>
                                      {member.label} ·{" "}
                                      {describeRoute(member.route)} · 上限
                                      {levels[taskAccess(spec, t, member)]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label>
                                任务权限
                                <select
                                  aria-label={"任务权限 " + (i + 1)}
                                  disabled={pinned || loading || t.enabled === false}
                                  value={t.access ?? taskAccess(spec, t, m)}
                                  onChange={(e) =>
                                    change(i, {
                                      access: e.target.value as Task["access"],
                                      why: "用户手动指定任务权限",
                                    })
                                  }
                                >
                                  {Object.entries(levels).map(([id, label]) => {
                                    const candidate = id as Task["access"];
                                    const allowed = candidate && taskAccess(spec, { ...t, access: candidate }, m) === candidate;
                                    return (
                                      <option key={id} value={id} disabled={!allowed}>
                                        {label}{!allowed ? " · 超出上限" : ""}
                                      </option>
                                    );
                                  })}
                                </select>
                                {!t.writes.length && reviewedAccess !== "read" && (
                                  <small className="permission-warning" role="note">
                                    无写入路径，当前审核权限为“{levels[reviewedAccess]}”。原计划建议“{levels[plannedAccess]}”，请确认确有命令或文件写入需求。
                                  </small>
                                )}
                              </label>
                            </div>
                          )}
                          <p>{t.goal}</p>
                          <Acceptance task={t} cell={cell} plan={plan} kind={phase.kind} change={patch => change(i,patch)} />
                          <dl>
                            <dt>选择依据</dt>
                            <dd>{t.why}</dd>
                            <dt>验收标准</dt>
                            <dd>{t.accept}</dd>
                            <dt>权限</dt>
                            <dd>
                              {levels[reviewedAccess]}
                              {t.access && t.access !== plannedAccess && (
                                <small className="permission-history">
                                  原计划建议：{levels[plannedAccess]} · 审核后：{levels[reviewedAccess]}
                                </small>
                              )}
                            </dd>
                            {dependencies.length > 0 && (
                              <>
                                <dt>依赖</dt>
                                <dd>
                                  {dependencies.map((x) => "#" + x).join("、")}
                                </dd>
                              </>
                            )}
                            <dt>读取</dt>
                            <dd>{t.reads.join("、") || "未指定"}</dd>
                            <dt>写入</dt>
                            <dd className={t.writes.length ? "changes" : ""}>
                              {t.writes.join("、") || "无"}
                            </dd>
                          </dl>
                          {plan && !keep && (
                            <details className="scope-editor">
                              <summary>调整任务说明与路径</summary>
                              <label>
                                执行要求
                                <textarea
                                  rows={3}
                                  aria-label={"执行要求 " + (i + 1)}
                                  disabled={loading}
                                  maxLength={1100}
                                  value={t.goal}
                                  onChange={(e) =>
                                    change(i, { goal: e.target.value })
                                  }
                                />
                              </label>
                              {(["reads", "writes"] as const).map((k) => (
                                <label key={k}>
                                  {k === "reads" ? "读取" : "写入"}路径 ·
                                  每行一项
                                  <textarea
                                    key={v.id + i + k + scopeRevision}
                                    data-access={k}
                                    aria-label={
                                      (k === "reads"
                                        ? "读取路径 "
                                        : "写入路径 ") +
                                      (i + 1)
                                    }
                                    rows={2}
                                    defaultValue={t[k].join("\n")}
                                    disabled={
                                      loading ||
                                      (k === "writes" &&
                                        !["build", "slides"].includes(
                                          phase.kind,
                                        ))
                                    }
                                    onChange={(e) =>
                                      change(i, {
                                        [k]: e.target.value
                                          .split("\n")
                                          .map((l) => l.trim())
                                          .filter(Boolean),
                                      })
                                    }
                                  />
                                </label>
                              ))}
                            </details>
                          )}
                          <ResponseRecords entries={pastReplies} history />
                        </div>
                      </details>
                    );
                  })}
                </section>
              );
            })}
          </>
        )}
        {tab === "files" && (
          <>
            {testing && (
              <div className="callout">
                <Flask />
                <div>
                  <b>等待你确认测试</b>
                  <code className="cmd">{commands[spec.test]}</code>
                  {spec.reportOnFailure
                    ? "将在临时副本运行现有测试。"
                    : "请核对下面的变更。"}
                  只在信任项目代码时运行，临时副本不提供系统级沙箱。
                </div>
              </div>
            )}
            {preview && !last && (
              <div className="callout">
                <Warning />
                <MarkdownBody className="rendered-markdown">
                  本轮工作流未运行测试，请先核对变更。
                </MarkdownBody>
              </div>
            )}
            {(preview || spec.reportOnFailure) &&
              last &&
              spec.test === "static" && (
                <div className="callout">
                  <Flask />
                  只做了静态检查，未执行项目代码。
                </div>
              )}
            {!!v.afterTest?.length && (
              <div className="callout">
                <Warning />
                <span>
                  上次检查后又改动了 {v.afterTest.join("、")}
                  。上次结果不涵盖这些修改。
                </span>
              </div>
            )}
            <h3>
              {spec.reportOnFailure
                ? "测试目录"
                : "文件变更 · " + v.changes.length}
            </h3>
            <small className="mono-path">{spec.root}</small>
            {v.changes.map((c) => (
              <button
                className="file-line"
                key={c.path}
                disabled={!v.snapshotId}
                onClick={() => inspect(c.path)}
              >
                <span className="status-icon">
                  {c.nature === "add" ? "+" : c.nature === "delete" ? "−" : "M"}
                </span>
                <div className="flex-text">
                  <strong>{c.path}</strong>
                  <small>
                    {Array.from(new Set((v.contributions ?? []).filter(a => a.current && a.path === c.path)
                      .map(a => spec.members[a.member - 1]?.label))).join("、") || spec.members[c.author - 1].label} ·{" "}
                    {c.bytes.toLocaleString()} 字节 · {diffState}{c.binary ? " · 幻灯片" : ""}
                  </small>
                </div>
                {v.snapshotId ? (
                  <>
                    <span>{c.binary ? "查看内容" : "查看差异"}</span>
                    <CaretRight />
                  </>
                ) : <span className="diff-unavailable">历史快照不可用</span>}
              </button>
            ))}
            {!v.changes.length && !spec.reportOnFailure && (
              <p className="caption">当前没有候选修改。</p>
            )}
            {finished && v.snapshotId && !v.changes.length && (
              <p className="notice" role="status">
                历史差异快照不可用，未读取当前磁盘内容。请在原运行实例中查看前后版本。
              </p>
            )}
            {v.snapshotId && (
              <p className="caption" title={v.snapshotId}>
                候选 {v.snapshotId.slice(0, 12)} · 验收条件 {v.specVersion?.slice(0, 10)} · {acceptanceState}
                {v.sourceRunId && " · 恢复自 " + v.sourceRunId.slice(0, 8)}
                {v.changes.some(c => c.binary) && " · PPTX 按文件字节核验，审阅内容为文本预览"}
              </p>
            )}
            {!!v.blockers?.length && <p className="notice" role="alert">{v.blockers.join("、")}</p>}
            <h3>本机测试 · {v.tests.length}</h3>
            {v.tests.map((p, i) => (
              <details
                className="proof"
                key={i}
                open={i === v.tests.length - 1}
              >
                <summary>
                  <span className={"state " + (p.ok ? "done" : "failed")}>
                    {!p.current && "历史 · "}{p.ok ? "通过" : "失败"}
                  </span>
                  <span>{p.command}</span>
                  <small>{seconds(p.elapsed)}</small>
                </summary>
                {p.evidence && <p className="caption" title={p.materialId}>
                  {p.environment} · {p.fileCount} 份输入 · 候选 {p.evidence.snapshotId.slice(0, 12)}
                  {" · 证据 "}{p.evidence.evidenceId.slice(0, 8)} · {p.current ? "当前版本" : "仅供参考"}
                </p>}
                {!!p.verifiedCases?.length && <p>已核验反例 · {p.verifiedCases.join("、")}</p>}
                {p.current && v.cells.flatMap(c => c.criteria ?? []).filter(c =>
                  !p.verifiedCases?.includes(c.caseName)).map(c =>
                    <p className="caption" key={c.caseName}>{c.required ? "必测" : "可选"}未验 · {c.caseName}</p>)}
                <pre>{p.text || "历史记录未保存终端正文"}</pre>
              </details>
            ))}
            {!v.tests.length && <p className="caption">还没有本机测试结果。</p>}
            {preview && v.summary && (
              <div className="deliverable">
                <b>主控验收</b>
                <MarkdownBody className="rendered-markdown">
                  {v.summary}
                </MarkdownBody>
              </div>
            )}
            {preview && v.changes.length > 0 && (
              <div className="preview-write-callout">
                <b>{v.previewWritten ? "已写入本地预览" : "希望先查看实现效果？"}</b>
                <span>
                  {v.previewWritten
                    ? "当前文件已按候选内容写入项目目录，仍需验收。放弃或失败会尝试恢复原文件。"
                    : "读写权限任务可以先把候选文件写入项目目录查看效果，最终验收仍会重新核对冲突。"}
                </span>
                {!v.previewWritten && (
                  <button className="soft" disabled={loading || appendActive} onClick={() => act("preview_write")}>
                    立即写入本地预览
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {tab === "events" && (
          <div className="trace">
            {!!v.resolved?.length && <Issues items={v.resolved} />}
            {v.events.map((e, i) => (
              <div key={i}>
                <time>{time(e.time)}</time>
                <i />
                <span>{e.text}</span>
              </div>
            ))}
          </div>
        )}
        {!!Object.keys(visibleAgentContext).length && (
          <section className="agent-context-panel" aria-label="各 Agent 会话记忆">
            <div className="conversation-heading">
              <strong>各 Agent 会话记忆</strong>
              <small>同一会话内每个模型独立继承上下文，追加消息会同步保留</small>
            </div>
            {Object.entries(visibleAgentContext).map(([routeId, turns]) => (
              <details key={routeId} className="agent-context-item">
                <summary>
                  {turns[0]?.agent || turns[0]?.model || routeId}
                  {turns[0]?.model ? " · " + (turns[0].model === ORCHESTRATOR_ID ? ORCHESTRATOR_TITLE : turns[0].model) : ""}
                </summary>
                {turns.map((turn, i) => (
                  <div key={i}>
                    <b>{turn.role === "user" ? "任务" : "答复"}</b>
                    <MarkdownBody className="rendered-markdown">
                      {compactAgentReply(turn.text)}
                    </MarkdownBody>
                    {turn.role !== "user" && turn.text !== compactAgentReply(turn.text) && (
                      <details className="raw-agent-response">
                        <summary>查看原文</summary>
                        <MarkdownBody className="rendered-markdown">
                          {turn.text}
                        </MarkdownBody>
                        <button
                          type="button"
                          className="soft compact-copy"
                          onClick={() => void navigator.clipboard?.writeText(turn.text)}
                        >
                          复制原文
                        </button>
                      </details>
                    )}
                  </div>
                ))}
              </details>
            ))}
          </section>
        )}
        <LiveCollaboration
          job={job}
          userAvatar={userAvatar}
          userName={userName}
          pendingUserMessages={pendingUserMessages}
        />
      </div>
      <div className="action-wrap">
        {fail && <p role="alert">{fail}</p>}
        {unavailable && <p role="alert">{unavailable}</p>}
        {mode && (
          <div className="recovery-hint">
            <ArrowsClockwise size={17} />
            <span>
              {v.reusableTaskIds?.length
                ? "可核对并复用 " + v.reusableTaskIds.length + " 项只读成果，也可重新开始。两种方式都可调整后续分工。"
                : mode === "plan"
                ? "已保留 " +
                  v.cells.length +
                  " 项分工和文件路径。恢复不调用模型，批准后才执行。"
                : "可在当前会话中复用清单，从头执行。未验收的改动无法从这条记录还原。"}
            </span>
          </div>
        )}
        {plan && blocked && (
          <div className="scope-blocked">
            <div role="alert">
              <strong>
                <Warning weight="fill" />
                {blocked.blockedFile} · 第 {blocked.line} 行
              </strong>
              <span>{blocked.reason}。正文未发送，计划尚未执行。</span>
            </div>
            <p>如需此文件，请将任务路径改为已脱敏的 UTF-8 副本。</p>
            <div className="scope-options">
              {affected.map(({ i, access }) => (
                <button
                  key={i}
                  className="soft"
                  disabled={loading}
                  onClick={() => locate(i, access)}
                >
                  定位任务 #{i + 1} · {access === "reads" ? "读取" : "写入"}
                </button>
              ))}
              {canExclude && (
                <button
                  className="soft"
                  disabled={loading}
                  onClick={excludeReads}
                >
                  移出读取清单
                </button>
              )}
            </div>
          </div>
        )}
        {plan && notice && <p role="status">{notice}</p>}
        <div className="continuation-box" {...pictures.handlers}>
          {v.appendMessages?.filter(r => r.runId === v.id && r.guidance).slice(-3).map(r => (
            <p key={r.id} className="caption">
              {time(r.sentAt || r.time)} · 主控已回复 · {r.guidance === "adopted" ? "已交给后续任务" :
                r.guidance === "unused" || finished ? "指导未采用" : "等待后续任务采用"}
            </p>
          ))}
          {pendingUserMessages.length > 0 && (
            <div className="conversation-queue" role="status" aria-live="polite">
              <button type="button" className="queue-disclosure" aria-expanded={queueExpanded}
                aria-controls={queueDetailsId}
                onClick={() => updatePendingMessages(items => items.map(item => item.status === "archived" ? item : ({
                  ...item, folded: queueExpanded, noticeRun: v.id,
                })))}>
                <CaretRight size={13} aria-hidden="true" />
                <strong>
                {pendingUserMessages.some(item => ["unknown","nextPlan"].includes(item.status))
                  ? pendingUserMessages.every(item => item.target?.runId !== v.id)
                    ? "原轮追加消息待核对，未重发" : "追加消息待核对，未自动重发"
                    : pendingUserMessages.some((item) => item.status === "unsent")
                      ? "图片尚未发送，可放回输入框修改"
                    : pendingUserMessages.some((item) => item.status === "failed")
                  ? "追加消息处理失败"
                  : pendingUserMessages.some((item) => item.status === "stopped")
                  ? "追加消息已停止，可重试"
                  : pendingUserMessages.some((item) => item.status === "processing")
                  ? "主控正在处理追加消息"
                  : "追加消息已排队"}
                </strong>
                <span>{pendingUserMessages.length} 条</span>
                <span>{queueExpanded ? "收起" : "展开"}</span>
              </button>
              <div className="queue-details" id={queueDetailsId} hidden={!queueExpanded}>
                {pendingUserMessages.some(item => item.status !== "unsent") &&
                  <span>收起仅隐藏详情。核对状态会查询原轮回执，不会重复发送。</span>}
              {pendingUserMessages.map((item) => (
                <span className="conversation-queue-item" key={item.id}>
                    {item.target?.runId !== v.id && "原轮 · "}{time(item.time)} · {item.status === "unsent" ? "本机未发送" : item.status === "unknown" ? "待核" : item.status === "nextPlan" ? "待接续计划" : item.status === "processing" ? "处理中" : item.status === "failed" ? "失败" : item.status === "stopped" ? "已停止" : "已入队，等待主控"} · {shortAgentReply(item.text, 80)}
                  {item.error && <small title={item.error}> · {shortAgentReply(item.error, 90)}</small>}
                    {item.status === "unsent" ? (
                      <button className="soft compact-copy" type="button" onClick={() => restoreUnsent(item)}
                        disabled={!pictures.canRestore} title={pictures.canRestore ? undefined : "请先处理输入框中的草稿"}>
                        放回输入框
                      </button>
                    ) : item.status !== "queued" && (
                    <button className="soft compact-copy" type="button" onClick={() => void checkDelivery(item)}>
                      核对状态
                    </button>
                  )}
                  {sameTarget(item.target, deliveryTarget) && ["failed","stopped","nextPlan"].includes(item.status) && (
                    <button className="soft compact-copy" type="button" onClick={() => void retryQueuedConversation(item)}>
                      {item.status === "nextPlan" ? "接续原计划" : "新建尝试"}
                    </button>
                  )}
                  {item.status === "queued" && (
                    <button
                      type="button"
                      className="soft compact-copy"
                      onClick={() => cancelQueuedConversation(item.id)}
                    >
                      取消排队
                    </button>
                  )}
                </span>
              ))}
              </div>
            </div>
          )}
          {finished && (
            <p className="conversation-next-round" role="status">
              当前轮已结束，发送后会在同一会话创建下一轮计划，预计至少调用主控模型 1 次。历史规划和答复会保留。
            </p>
          )}
          {pictures.tray}
          {pictures.button}
          <textarea
            aria-label="继续与主控对话"
            value={pictures.value}
            placeholder={
              working
                ? "告诉主控需要调整的实现、优先级或验收要求。Enter 发送，Shift / Ctrl + Enter 换行"
                : plan
                  ? "对当前计划提出修改，主控会重新生成完整计划。Enter 发送，Shift / Ctrl + Enter 换行"
                : "对当前交付继续提问或提出修改。Enter 发送，Shift / Ctrl + Enter 换行"
            }
            onChange={(e) => pictures.update(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void sendConversation();
            }}
          />
          <button
            className="strong"
            disabled={
              pictures.disabled
            }
            onClick={() => void sendConversation()}
          >
            {conversationBusy ? "处理中…" : finished ? "发送并生成下一轮计划" : plan ? "重新生成计划" : "发送给主控"}
          </button>
        </div>
        <div className="run-actions">
          {!finished && v.status !== "applying" && (
            <button
              disabled={loading || v.status === "stopping"}
              className="danger"
              onClick={() => act("cancel")}
            >
              <Stop />
              {plan || preview || v.status === "needsAction" ? "放弃" : "停止"}
            </button>
          )}
          {working && (
            <button
              disabled={loading || appendActive}
              className="soft"
              onClick={() => act("pause")}
            >
              <Pause />
              暂停派发
            </button>
          )}
          {v.status === "paused" && (
            <button
              disabled={loading || appendActive}
              title={appendActive ? "追加消息正在处理，完成后才能恢复执行" : "恢复当前计划"}
              className="strong"
              onClick={() => act("resume")}
            >
              <Play />
              继续执行
            </button>
          )}
          {v.status === "needsAction" && v.resolutionActions?.includes("continue") && (
            <ContinueExecution
              key={JSON.stringify([v.id, v.version, v.snapshotId])}
              view={v}
              spec={spec}
              busy={acting}
              disabled={loading || appendActive}
              resolve={resolveIssue}
              error={fail}
            />
          )}
          {plan && (
            <button
              className="soft"
              disabled={loading || unsaved || appendActive}
              title={
                unsaved
                  ? "存储空间不足，无法暂存"
                  : "保留当前分工和路径，释放项目占用。可调整项目设置后恢复。"
              }
              onClick={() => act("save")}
            >
              暂存计划
            </button>
          )}
          {!!reuse.length && (
            <button className="soft" disabled={loading || appendActive} onClick={() => act("from_start")}>
              改为从头执行
            </button>
          )}
          {plan && (
            <button
              disabled={loading || !!unavailable || appendActive}
              title={appendActive ? "追加消息正在处理，当前计划版本暂不能批准" : undefined}
              className="strong"
              onClick={() => act("approve")}
            >
              <Play weight="fill" />
              批准并执行 {data.filter(t => t.enabled !== false && !reuse.includes(t.taskId || "")).length} 项任务
            </button>
          )}
          {testing && (
            <button
              disabled={loading || appendActive}
              className="strong"
              onClick={() => act("test")}
            >
              <Flask />
              授权本次测试
            </button>
          )}
          {preview && (
            <button
              disabled={loading || appendActive || !!v.blockers?.length || !v.snapshotId}
              className="strong"
              onClick={() => act("apply")}
            >
              <Check />
              验收并应用 {v.changes.length} 个文件
            </button>
          )}
          {finished && (
            <>
              <button
                className="soft"
                disabled={restoring}
                onClick={() => again(spec.goal)}
              >
                <ArrowsClockwise />
                带入原目标
              </button>
              <button
                className={mode ? "soft" : "strong"}
                disabled={restoring}
                onClick={() => again("")}
              >
                新项目任务
                <ArrowRight />
              </button>
              {mode && !!v.reusableTaskIds?.length && (
                <button className="strong" disabled={restoring} onClick={() => onRestore("continue")}>
                  <Play weight="fill" />继续执行
                </button>
              )}
              {mode && (
                <button
                  className={v.reusableTaskIds?.length ? "soft" : "strong"}
                  disabled={restoring}
                  onClick={() => onRestore(restartWithReview ? "restart" : undefined)}
                >
                  <Play weight="fill" />
                  {restoring
                    ? "检查项目中…"
                    : restartWithReview
                      ? "重新开始"
                    : mode === "plan"
                      ? "恢复原计划"
                      : "按原计划重跑"}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {decision && (
        <Sheet
          title={
            decision === "preview_write"
              ? "确认写入本地预览"
              : decision === "apply"
              ? "确认写入项目"
              : decision === "test"
                ? "确认运行本机测试"
                : "确认放弃本轮"
          }
          onClose={() => confirmAction(null)}
          footer={
            <>
              <button onClick={() => confirmAction(null)}>返回检查</button>
              <button
                className={decision === "cancel" ? "danger" : "strong"}
                disabled={loading}
                onClick={() => act(decision)}
              >
                {decision === "preview_write"
                  ? "确认写入预览"
                  : decision === "apply"
                  ? "确认写入"
                  : decision === "test"
                    ? "确认运行"
                    : "确认放弃"}
              </button>
            </>
          }
        >
          {confirmation?.snapshotId && decision !== "cancel" && (
            <p className="caption">本次确认仅适用于候选 {confirmation.snapshotId.slice(0, 12)}</p>
          )}
          {decision === "test" ? (
            <>
              <p>将在临时项目副本中运行以下命令。请只执行你信任的代码。</p>
              <code className="cmd">{commands[spec.test]}</code>
              <p className="caption">
                副本无法阻止不可信程序访问系统或网络。脱敏后会将测试摘要提供给本轮获准的模型。
              </p>
            </>
          ) : decision === "preview_write" ? (
            <>
              <p>
                将把以下 {v.changes.length} 个已授权候选改动写入项目目录，方便你直接查看效果。任务仍保持待验收状态，放弃或失败时会尝试回滚。
              </p>
              <code className="cmd">{spec.root}</code>
              {v.changes.map((c) => (
                <p className="mono-path" key={c.path}>
                  {c.nature === "add" ? "新增" : "修改"}　{c.path}
                </p>
              ))}
            </>
          ) : decision === "apply" ? (
            <>
              <p>
                应用以下 {v.changes.length}{" "}
                个改动。若源文件已有变化，本次写入将停止。
              </p>
              <code className="cmd">{spec.root}</code>
              {!!v.afterTest?.length && (
                <p className="callout">
                  注意，{v.afterTest.join("、")} 在最近一次检查以后有变更。
                </p>
              )}
              {v.changes.map((c) => (
                <p className="mono-path" key={c.path}>
                  {c.nature === "add" ? "新增" : "修改"}　{c.path}
                </p>
              ))}
            </>
          ) : (
            <p>
              停止本轮并丢弃候选修改，保留原项目。已提交的模型请求可能产生费用。
            </p>
          )}
        </Sheet>
      )}
      {diff && <DiffPanel
        data={diff}
        nature={v.changes.find((item) => item.path === diff.path)?.nature || diff.nature}
        applied={!!(v.filesApplied && v.acceptedSnapshot)}
        state={diffState}
        close={() => show(null)}
      />}
    </>
  );
}
