import { memo, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { Element, Root } from "hast";
import { UsagePanel } from "./UsagePanel";
import { DeliveryFileList, DeliverySelect, ImplementationScope, PlanOverview } from "./DeliveryControls";
import { PlanTaskCard } from "./PlanTaskCard";
import { canConvert, deliveryOverview, deliveryLabels as modeLabels, prepareDelivery, type DeliveryMode } from "./deliveryMode";
import { ModulePanel } from "./ModulePanel";
import { AccessConfirmation, CommandEditor, LocalOperations, scopeFromError, type ExternalScope } from "./LocalAccess";
import { prerequisites } from "./modules";
import { checkLabel, checksByFile } from "./preconditions";
import { invoke } from "@tauri-apps/api/core";
import { InterruptedOutput } from "../InterruptedOutput";
import { shareSnapshot, statusPoll } from "./statusPoll";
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
import { MonitorButton, useFrameSource, useFrame, useDisplayTime, type FrameSlot, type ReadingPosition, OutputHint, TaskOutput, OutputBody } from "../Monitor";
import { currentTaskFrame, taskOutputs } from "./taskOutputs";
import { canRecheckWritten } from "./writtenRecheck";
import { DeliveryChoices, fileOutcome } from "./DeliveryChoices";
import { Portrait, UserPortrait } from "../Portrait";
import { MarkdownBody as Markdown } from "../../components/MarkdownBody";
import { labels, routeModelLabel, ORCHESTRATOR_ID, ORCHESTRATOR_TITLE } from "../engines";
import { Sheet, mark } from "./Theme";
import {
  archivedReport, elapsedTime, interrupt, interruptedPlanning, lastRunTime, offlineMessage, recoveryMode,
  continuationIds, runningCells, taskDisplayState, taskOnly,
} from "./recovery";
import {
  commands,
  taskBudgetReason,
  PROJECT_CALL_ALLOWANCE,
  absolutePath,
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
  type ConversationTurn,
  mergeAgentContexts,
  entryGoal,
  describeEntryPaths,
} from "./schema";
import { FileReadReview } from "./FileReadReview";
import { chooseFile, pathKey, readGrants, readReview, reviewedTasks, type FileChoice, type FileReview, type RequestedFile } from "./fileAccess";

const MarkdownBody = memo(Markdown);

const deliveryLabels: Record<PendingUserMessage["status"], string> = {
  unsent: "本机未发送", unknown: "回执未知", nextPlan: "待接续计划", processing: "处理中",
  failed: "失败", stopped: "已停止", queued: "已入队，等待主控", archived: "已归档",
};

type LiveChatItem = {
  imageIds?: string[];
  deliveryNote?: string;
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

import { guidanceLabel, incrementalDraft, noticeExpanded, sameTarget, type PendingUserMessage } from "./delivery";
import { PictureStrip, usePictureComposer, type PictureProps } from "../PictureComposer";
import type { Outbox } from "./useDeliveryQueue";
import { ContinueExecution, Issues, Resolution, reviewOutcome } from "./Resolution";
import { Acceptance, CaseOptions, reviewWarning } from "./Acceptance";
import { caseCoverage, casePlan, previewRisk, riskReason, type CaseTest } from "./acceptancePlan";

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
  const lines = text
    .replace(/```[\s\S]*?```/g, "")
    .split("\n")
    .filter((line) => !sourcePathLine.test(line))
    .map((line) => line.trim())
    .filter(Boolean);
  const withoutCode = [...new Set(lines)].join("\n");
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
const ResponseRecord = memo(function ResponseRecord({ entry, history }: { entry: AgentResponse; history: boolean }) {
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
});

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
function SavedTaskOutput({ result, events, outcome, reading }: {
  result: string; events: AgentResponse[]; outcome: string; reading?: ReadingPosition;
}) {
  if (!result && !events.length) return null;
  const title = outcome === "done" || outcome === "findings" ? "本次输出" : "未采纳的输出";
  return <section className="task-live saved-task-output" aria-label={result ? title : "任务执行记录"}>
    {result && <>
      <div className="live-head"><strong>{title}</strong><span>{result.length} 字</span></div>
      <OutputBody body={result} reading={reading} />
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
  return [...new Set(parts)].join("\n\n");
}

function hasStageReport(v: View) {
  return !!v.summary && (v.status === "partial" || v.status === "reporting" || v.status === "needsAction" ||
    (ended(v) && v.status !== "done" && v.summary.startsWith("## 阶段交付报告")));
}

const findingsLabel = "已交付 · 有缺口";
const hasFindings = (cell: Cell) => cell.enabled !== false && cell.state === "done" && !!cell.gaps?.length;
const hasReportGaps = (view: View) => view.status === "done" && view.cells.some(hasFindings);

function StageReport({ report, fileStatus, recordOnly }: {
  report: string; fileStatus: string; recordOnly: boolean;
}) {
  const title = recordOnly ? "中断记录" : "阶段交付报告";
  const noun = recordOnly ? "记录" : "报告";
  const heading = "## " + title;
  const [copyState, setCopyState] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setCopyState(noun + "已复制");
    } catch {
      setCopyState("请选中" + noun + "正文手动复制");
    }
  }
  return (
    <section className="deliverable stage-report" aria-label={title}>
      <div className="inline">
        <Warning size={18} /> {recordOnly ? "执行已中断 · 暂无完整答复" : "部分交付 · 未全部验收"}
        <button type="button" className="soft compact-copy" onClick={() => void copy()}>
          复制{noun}
        </button>
        <small role="status">{copyState}</small>
      </div>
      <small>{fileStatus}</small>
      <details open>
        <summary>{title}</summary>
        <div className="stage-report-content" tabIndex={0} role="region" aria-label={noun + "正文"}>
          <MarkdownBody className="rendered-markdown">
            {report.startsWith(heading) ? report.slice(heading.length).trimStart() : report}
          </MarkdownBody>
        </div>
      </details>
    </section>
  );
}

const LiveCollaboration = memo(function LiveCollaboration({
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
  const bodyTexts = useMemo(() => new Set(
    v.cells.flatMap(cell => (cell.responses || []).map(response => cleanRuntimeText(response.text))),
  ), [v.cells]);
  const latestEvent = useMemo(() => {
    for (let i = v.events.length - 1; i >= 0; i--) {
      if (/规划|派发|阶段|检查|回退|完成|修订/.test(v.events[i].text)) return v.events[i];
    }
  }, [v.events]);
  const lead = spec.members[spec.main - 1];
  if (!lead) return null;
  const showActivity = live && !ended(v);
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
      deliveryNote: isUser && v.appendMessages?.some(r => r.id === turn.messageId && r.imageNotSent)
        ? "图片未发送" : undefined,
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
        deliveryNote: pending.status === "queued" ? "已排队" : pending.status === "unsent" ? "未发送" : undefined,
        user: true,
        status: pending.status !== "archived",
      });
    }
    if (pending.status !== "processing") continue;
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
        outcome: response.attempt !== cell.attempt || (response.evidence?.runId && response.evidence.runId !== v.id)
          ? "历史答复"
          : response.accepted === false || ["unverified", "failed", "rejected"].includes(cell.state)
            ? reviewOutcome(cell) : hasFindings(cell) ? findingsLabel : undefined,
        final: /定稿|交付/.test(cell.title),
      });
    }
    if (showActivity && ["busy", "queued"].includes(cell.state)) {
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
  // An old dispatch is still in the event log, not a current chat status.
  const statusParts = (v.status === "interrupted" ? ["原执行进程已结束。"] : [v.message, latestEvent?.text])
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
      time: (v.status === "interrupted" ? v.ended : latestEvent?.time) || v.ended || v.started,
      side: "right",
      label: lead.label || "主控",
      model: lead.route.model,
      text: statusText,
      route: lead.route,
      status: showActivity && !["paused", "plan", "needsAction", "implementationApproval", "testApproval", "preview"].includes(v.status),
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
      <div className="live-chat-feed" data-long={sorted.length >= 24 || undefined}>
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
              {item.deliveryNote && <small className="caption">{item.deliveryNote}</small>}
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
});

// Keep native summary keyboard/scroll behavior. Only the visible body parses
// Markdown or subscribes to live output. Editing controls in a plan are kept
// mounted separately, since they can contain uncommitted path edits.
function DeferredDetails({ summary, children, ...props }: Omit<ComponentProps<"details">, "children" | "onToggle"> & {
  summary: ReactNode;
  children: () => ReactNode;
}) {
  const [visible, setVisible] = useState(!!props.open);
  return <details {...props} onToggle={event => {
    if (event.target === event.currentTarget) setVisible(event.currentTarget.open);
  }}>
    <summary>{summary}</summary>
    {visible && children()}
  </details>;
}

function RunDuration({ view }: { view: View }) {
  const now = useDisplayTime(!view.ended && ["planning", "working", "applying"].includes(view.status));
  const elapsed = elapsedTime(view, now);
  if (view.status === "interrupted") {
    // Recovery stops at the last persisted event, sometimes only a few
    // milliseconds after dispatch. That clock misses subsequent streaming.
    return <span title="仅记录到上次状态更新，无法确认完整用时" data-elapsed-ms={elapsed}>
      <Timer />{elapsed >= 1000 ? "已记录 " + seconds(elapsed) : "用时未确认"}
    </span>;
  }
  return <span title="累计执行时间，不含等待确认、暂停和待处理时间" data-elapsed-ms={elapsed}>
    <Timer />{seconds(elapsed)}
  </span>;
}

function PlanningOutput({ slot }: { slot: FrameSlot }) {
  const frame = useFrame(slot);
  const now = useDisplayTime(!!frame && frame.mode !== "finished");
  return frame ? <TaskOutput now={now} frame={frame} /> : null;
}

const TaskProgress = memo(function TaskProgress({ cell, end, slot }: {
  cell: Cell; end?: number; slot: FrameSlot;
}) {
  const frame = currentTaskFrame(cell, useFrame(slot));
  const stop = cell.ended || end;
  const now = useDisplayTime(!stop && (!!cell.started || cell.state === "busy"));
  return <>
    {cell.started ? "· " + seconds(Math.max(0, (stop || now) - cell.started)) : ""}
    {!stop && cell.state === "busy" && <OutputHint frame={frame} now={now} />}
  </>;
});

function VisibleTaskOutput({ cell, state, slot, result, events }: {
  cell: Cell; state: string; slot: FrameSlot; result: string; events: AgentResponse[];
}) {
  const latest = useFrame(slot);
  const frame = currentTaskFrame(cell, latest);
  // The live frame can be filtered out between two polls. Keep a single
  // reading position for this request, outside either output presentation.
  const reading = useMemo<ReadingPosition>(() => ({ current: null }),
    [slot, cell.taskId, cell.started, cell.attempt, latest?.started, latest?.round]);
  const now = useDisplayTime(state === "busy" && !!frame && frame.mode !== "finished");
  const outcome = hasFindings(cell) ? "findings" : state;
  if (frame) return <TaskOutput
    key={`${frame.started}:${frame.round}`}
    reading={reading}
    frame={frame}
    now={now}
    outcome={outcome}
    result={result}
    records={<ResponseRecords entries={events} />}
    publicOnly
  />;
  return <>
    <SavedTaskOutput result={result} events={events} outcome={outcome} reading={reading} />
    {state === "busy" && <p className="live-empty">正在准备任务上下文，等待客户端…</p>}
  </>;
}

const MemoryTurn = memo(function MemoryTurn({ role, text }: Pick<ConversationTurn, "role" | "text">) {
  const compact = compactAgentReply(text);
  return <div className="agent-memory-turn">
    <b>{role === "user" ? "任务" : "答复"}</b>
    <MarkdownBody className="rendered-markdown">{compact}</MarkdownBody>
    {role !== "user" && text !== compact && (
      <DeferredDetails className="raw-agent-response" summary="查看原文">
        {() => <>
          <MarkdownBody className="rendered-markdown">{text}</MarkdownBody>
          <button type="button" className="soft compact-copy"
            onClick={() => void navigator.clipboard?.writeText(text)}>复制原文</button>
        </>}
      </DeferredDetails>
    )}
  </div>;
});

const noHistory: Job[] = [];
const AgentMemory = memo(function AgentMemory({ history, context }: {
  history: Job[]; context: View["agentContext"];
}) {
  const merged = mergeAgentContexts([...history.map(item => item.view.agentContext), context]);
  if (!Object.keys(merged).length) return null;
  return <section className="agent-context-panel" aria-label="各 Agent 会话记忆">
    <div className="conversation-heading">
      <strong>各 Agent 会话记忆</strong>
      <small>同一会话内每个模型独立继承上下文，追加消息会同步保留</small>
    </div>
    {Object.entries(merged).map(([routeId, turns]) => (
      <DeferredDetails key={routeId} className="agent-context-item" summary={<>
        {turns[0]?.agent || turns[0]?.model || routeId}
        {turns[0]?.model ? " · " + (turns[0].model === ORCHESTRATOR_ID ? ORCHESTRATOR_TITLE : turns[0].model) : ""}
      </>}>
        {() => turns.map((turn, i) =>
          <MemoryTurn key={i} role={turn.role} text={turn.text} />)}
      </DeferredDetails>
    ))}
  </section>;
});

function HistoricalRounds({ history, userName, archived, onConvert, nextBase, conversionLocked }: {
  history: Job[]; userName?: string; archived: PendingUserMessage[];
  nextBase: Job["spec"]; conversionLocked: boolean; onConvert?: (job: Job) => void;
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
          <DeferredDetails key={item.view.id} className="historical-round" summary={<>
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
          </>}>
            {() => <div className="historical-round-body">
              <MarkdownBody className="historical-round-goal rendered-markdown">
                {visibleGoal(item.spec.goal)}
              </MarkdownBody>
              {item.view.status === "interrupted" && <InterruptedOutput job={item}
                id={item.view.id} projectId={nextBase.projectId} roomId={nextBase.roomId} />}
              {onConvert && canConvert(item, nextBase.projectId, nextBase.roomId, nextBase.root) && (
                <button className="soft convert-report" disabled={conversionLocked} onClick={() => onConvert(item)}
                  title={conversionLocked ? "请先处理当前草稿或等待消息完成" : "引用本轮报告准备实施草稿，不调用模型"}>
                  转为实施计划 <ArrowRight />
                </button>
              )}
              <div className="historical-round-plan" aria-label="上一轮任务规划">
                {item.view.cells.map((cell, taskIndex) => {
                  const member = item.spec.members[cell.model - 1];
                  const state = taskDisplayState(item.view, cell);
                  return (
                    <div className="historical-task" key={`${item.view.id}-${taskIndex}`}>
                      {member?.route && <Portrait route={member.route} size={28} />}
                      <span>
                        <b>#{taskIndex + 1} {cell.title}</b>
                        <small>{member?.label || "未指定模型"} · {hasFindings(cell) ? findingsLabel : cellStatus[state] || state}</small>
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
            </div>}
          </DeferredDetails>
        ))}
      </div>
    </section>
  );
}

function visibleGoal(goal: string) {
  return goal.replace(/\n主控模型建议：[\s\S]*$/u, "").trim();
}
const cellStatus: Record<string, string> = {
  pending: "待执行",
  notStarted: "本次未执行",
  notReviewed: "未复核",
  interrupted: "已中断",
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
const displayTime = new Intl.DateTimeFormat("zh-CN", {
  hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const time = (stamp: number) => displayTime.format(stamp);
const TraceEvent = memo(function TraceEvent({ at, text }: { at: number; text: string }) {
  return <div className="trace-event">
    <time>{time(at)}</time>
    <i />
    <span>{text}</span>
  </div>;
});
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
        <span>{nature === "add" ? "新增文件" : nature === "delete" ? "删除文件" : "原始快照与候选"} · 不含当前磁盘内容</span>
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
function PreconditionPanel({ items, preview, previewWritten }: {
  items: PreconditionEvidence[];
  preview: boolean;
  previewWritten?: boolean;
}) {
  const listId = useId();
  const files = checksByFile(items);
  const passed = items.filter(item => item.status === "passed").length;
  const pending = items.filter(item => item.status === "candidate").length;
  const problems = items.filter(item => !["passed", "candidate"].includes(item.status));
  // Ignore polling timestamps. Reopen only for a changed set of blockers.
  const signature = JSON.stringify(problems.map(item => [item.task, item.operation, item.path, item.status]));
  const [choice, toggle] = useState<{ signature: string; open: boolean }>();
  const open = choice?.signature === signature ? choice.open : problems.length > 0;
  const failed = problems.filter(item => item.status === "failed").length;
  const blocked = problems.filter(item => item.status === "blocked").length;
  const unknown = problems.length - failed - blocked;
  const status = [
    files.length < items.length && `${files.length} 个文件`,
    `通过 ${passed}/${items.length}`,
    pending && `待生成 ${pending}`,
    failed && `未通过 ${failed}`,
    blocked && `受阻 ${blocked}`,
    unknown && `未知 ${unknown}`,
  ].filter(Boolean).join(" · ");
  return (
    <section className="precondition-panel" aria-label="关键前置检查">
      <button type="button" className="precondition-toggle" aria-expanded={open}
        aria-controls={listId} onClick={() => toggle({ signature, open: !open })}>
        <strong><CaretRight aria-hidden="true" />关键前置检查</strong>
        <span data-problem={problems.length > 0}>{status}</span>
        <span className="precondition-meta">
          <small>最近核对 {time(Math.max(...items.map(item => item.checked)))}</small>
          <span className="precondition-action">{open ? "收起" : "展开"}</span>
        </span>
      </button>
      {preview && problems.length > 0 && (
        <p className="precondition-guidance">
          请先在编辑器中核对磁盘文件。“查看差异”仅对比原始快照与候选，不含当前磁盘内容。
          {previewWritten && "放弃会尝试回滚本地预览，请先备份要保留的修改。"}
          如需保留外部修改，请先“放弃”本轮候选，再点“带入原目标”，按最新文件重新生成计划并审核。
        </p>
      )}
      <ul id={listId} hidden={!open}>
        {files.map(({ path, primary, operations, checks }) => (
          <li key={path} data-status={primary.status}>
            <b>{checkLabel(primary.status)}</b>
            <span>{path}</span>
            {checks.length === 1 ? (
              <small>任务 #{primary.task} · {primary.operation} · {primary.evidence}</small>
            ) : (
              <>
                {primary.status !== "passed" && <small>{primary.evidence}</small>}
                <details>
                  <summary>{operations} · 检查明细</summary>
                  {checks.map(item => (
                    <small key={`${item.task}-${item.operation}`}>
                      任务 #{item.task} · {item.operation} · {checkLabel(item.status)} · {item.evidence}
                    </small>
                  ))}
                </details>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function RunPanel({
  job,
  conversationInput,
  setConversationInput,
  deliveryMode,
  onDeliveryMode,
  nextBase,
  onConvert,
  pictureDraft,
  onPictures,
  preparation,
  pictureRoute,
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
  outbox,
  queueKey,
  userAvatar,
  userName,
  history = [],
}: PictureProps & {
  job: Job;
  conversationInput: string;
  setConversationInput: (text: string) => void;
  deliveryMode: DeliveryMode;
  onDeliveryMode: (mode: DeliveryMode) => void;
  nextBase: Job["spec"];
  onConvert: (job: Job) => void;
  pictureRoute?: Job["spec"]["members"][number]["route"];
  onUpdate: (v: View) => void;
  onDraft: (tasks: Task[]) => void;
  onRestore: (intent?: "continue" | "restart" | "recheck") => void;
  restoring: boolean;
  savingReasoning: boolean;
  onActivity: (active: boolean) => void;
  unsaved: boolean;
  routeProblem: (id: number) => string;
  again: (goal: string) => void;
  report: (error: string) => void;
  outbox: Outbox;
  queueKey?: string;
  userAvatar?: string;
  userName?: string;
  history?: Job[];
}) {
  const { view: v } = job;
  const spec = v.caseTest ? { ...job.spec, test: v.caseTest } : job.spec;
  const draft = job.draft;
  const mode = recoveryMode(v);
  const recoverIds = mode ? continuationIds(job, history) : [];
  const oldDelivery = !v.snapshotId && v.sourceRunId && (mode || v.status === "plan")
    ? history.find(h => h.view.id === v.sourceRunId && h.view.status === "partial" &&
      h.spec.projectId === job.spec.projectId && h.spec.roomId === job.spec.roomId && h.spec.root === job.spec.root)?.view
    : undefined;
  const stageReport = hasStageReport(v) ? v.summary : archivedReport(v);
  const restartWithReview = !!v.reusableTaskIds?.length || v.status === "partial" ||
    v.status === "failed" || !!v.failures?.length || v.offlineFrom === "needsAction";
  const [tab, pick] = useState<"tasks" | "files" | "events">("tasks");
  const [expandedTasks, setExpandedTasks] = useState<Set<number>>(() => new Set());
  const expandedRun = useRef(v.id);
  function expandTask(index: number, open: boolean) {
    setExpandedTasks(current => {
      const next = new Set(current);
      if (open) next.add(index);
      else next.delete(index);
      return next;
    });
  }
  const [acting, setActing] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [caseChoice, chooseTest] = useState<CaseTest>();
  const submitting = useRef(false);
  const loading = acting || savingReasoning;
  // Two activations in the same event turn see the same React state. Lock
  // synchronously so only one confirmation reaches the native version check.
  function beginAction() {
    if (loading || submitting.current) return false;
    submitting.current = true;
    setActing(true);
    return true;
  }
  function endAction() {
    submitting.current = false;
    setActing(false);
  }
  const [confirmation, confirmAction] = useState<{
    action: string; id: string; version: number; snapshotId?: string; external?: ExternalScope; refresh?: boolean;
  } | null>(null);
  const [refreshConsent, setRefreshConsent] = useState<{ id: string; version: number } | null>(null);
  function edit(tasks: Task[]) {
    setRefreshConsent(null);
    setFileReview(null);
    onDraft(tasks.map(taskOnly));
  }
  const decision = confirmation?.action;
  const [resolutionChoice, chooseResolution] = useState("");
  const [choosingDelivery, chooseDelivery] = useState(false);
  const [showOldReport, setOldReport] = useState(false);
  const [priorDiff, setPriorDiff] = useState(false);
  const implementationDecision = decision === "authorize_implementation" || (decision === "approve_write" && !confirmation?.external);
  const [diff, show] = useState<Diff | null>(null);
  const [fail, error] = useState("");
  const board = useRef<HTMLDivElement>(null);
  const [fileReview, setFileReview] = useState<FileReview | null>(null);
  const [scopeRevision, refreshScope] = useState(0);

  const pictures = usePictureComposer({
    pictureDraft, onPictures, preparation, route: pictureRoute, room: queueKey ?? v.id,
    text: conversationInput, setText: setConversationInput, locked: savingReasoning,
  });
  const { items: storedMessages, target: deliveryTarget, change: updatePendingMessages, busy: appendActive } = outbox;
  const pendingUserMessages = useMemo(() => storedMessages.filter(item => item.status !== "archived"), [storedMessages]);
  const archivedMessages = useMemo(() => storedMessages.filter(item => item.status === "archived"), [storedMessages]);
  const queueDetailsId = useId();
  const queueExpanded = noticeExpanded(pendingUserMessages, v.id);
  const queueTitle = () => {
    const has = (status: PendingUserMessage["status"]) => pendingUserMessages.some(item => item.status === status);
    if (has("processing")) return "主控正在处理，可继续发送";
    if (has("queued")) return "追加消息已排队";
    if (has("unsent")) return "有消息尚未发送，可放回输入框修改";
    if (has("failed")) return "追加消息处理失败";
    if (has("stopped")) return "追加消息已停止";
    if (has("nextPlan")) return "追加消息已登记，可接续原计划";
    return pendingUserMessages.every(item => item.target?.runId !== v.id)
      ? "原轮追加消息未收到确认，未重发" : "追加消息未收到确认，未重发";
  };
  const finished = ended(v);
  // The host increments calls only when a sent request settles. A pending
  // receipt is never proof of a completed call or its billable usage.
  const unresolvedCalls = v.status === "interrupted" && v.usage?.some(call => call.result === "pending");
  const receipts = v.appendMessages?.filter(r => r.runId === v.id && (r.guidance || r.execution)).slice(-3) ?? [];
  const conversionLocked = loading || restoring || appendActive || !!pictures.value || !!pictures.ids.length;
  const next = finished ? prepareDelivery({ ...nextBase, goal: pictures.message }, deliveryMode) : undefined;
  const materialGaps = finished
    ? [...new Set(v.cells.filter(hasFindings).flatMap(c => c.gaps ?? []))]
    : [];
  const frameSlot = useFrameSource(
    v.id,
    ["planning", "working", "paused", "stopping"].includes(v.status),
  );
  const plan = v.status === "plan",
    awaitingImplementation = v.status === "implementationApproval",
    testing = v.status === "testApproval",
    preview = v.status === "preview",
    working = v.status === "working";
  const scopedNode = testing && v.caseTest === "node" && job.spec.test !== "node";
  const caseFiles = scopedNode ? [...new Set(v.cells.flatMap(c => c.enabled && c.stage < v.stage
    ? (c.criteria ?? []).filter(item => item.required).map(item => item.source) : []))] : [];
  const testScope = testing && <>
    <code className="cmd">{commands[spec.test]}{scopedNode && " -- <本轮反例文件>"}</code>
    {scopedNode && <>
      <p>仅运行本轮必测反例所在文件中的测试，未覆盖全项目。文件缺失或用例不匹配时不能通过验收。</p>
      <details><summary>本轮测试文件 · {caseFiles.length} 个</summary>
        {caseFiles.map(path => <code className="cmd" key={path}>{path}</code>)}
      </details>
    </>}
  </>;
  useEffect(() => {
    onActivity(acting || appendActive);
    return () => onActivity(false);
  }, [onActivity, acting, appendActive]);
  const preconditions = v.preconditions || [];
  const outside = v.changes.some(c => absolutePath(c.path));
  const hasCommands = v.cells.some(c => c.commands?.length || c.commandResults?.length);
  const acceptanceState = v.deferredDelivery ? fileOutcome(v) : v.filesApplied && v.acceptedSnapshot
    ? outside ? "用户已验收并写入所列位置（含项目外部）" : "用户已验收并写入项目目录"
    : v.previewWritten
      ? finished ? "本地写入未验收，请人工核对" : "已写入项目，尚未验收"
      : v.status === "applying"
        ? "正在核对文件"
        : v.status === "done"
          ? v.snapshotId ? hasCommands ? "报告已完成，本机命令结果见任务记录" : "报告已完成，无文件写入" : "历史记录缺少写入凭据"
          : preview ? outside ? "待验收，尚未应用外部候选改动" : "待验收，尚未写入项目目录"
            : v.changes.length ? "候选变更已生成，尚未应用" : "尚未产生候选变更";
  const diffState = priorDiff ? "返工前候选 · 未验收" : v.deferredDelivery ? fileOutcome(v) : v.filesApplied && v.acceptedSnapshot
    ? "已应用"
    : v.previewWritten
      ? "已写入 · 尚未验收"
      : "候选 · 尚未应用";
  useEffect(() => {
    confirmAction(null);
    chooseResolution("");
    chooseDelivery(false);
    setOldReport(false);
    setPriorDiff(false);
    setFileReview(null);
    show(null);
    // Supplementing a plan keeps the same tasks in the same order. Keep
    // the open editor in view so the new test can be inspected in place.
    if (expandedRun.current !== v.id || !plan || v.acceptanceRevision !== v.version) {
      setExpandedTasks(current => current.size ? new Set() : current);
    }
    expandedRun.current = v.id;
    chooseTest(undefined);
  }, [v.id, v.version, v.snapshotId, v.acceptanceRevision, plan]);
  useEffect(() => {
    if (testing || preview || v.status === "needsAction") pick("files");
    if (finished || v.status === "failed") pick("tasks");
  }, [v.status]);
  useEffect(() => {
    if (finished || loading) return;
    let stop = false;
    const read = statusPoll(v.id);
    let seen = v;
    let timer = 0;
    async function poll() {
      try {
        const next = await read();
        if (stop) return;
        if (next && next.version >= seen.version) {
          const updated = shareSnapshot(seen, next);
          if (updated !== seen) onUpdate(updated);
          seen = updated;
          if (ended(next)) return;
        }
      } catch (e) {
        if (stop) return;
        if (String(e).includes("离线")) {
          onUpdate(interrupt(seen));
          return;
        }
        error("无法刷新进度 · " + String(e));
      }
      if (!stop)
        timer = window.setTimeout(
          poll,
          plan || testing || awaitingImplementation || preview || v.status === "needsAction" ? 2000 : 650,
        );
    }
    timer = window.setTimeout(poll, 400);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [v.id, finished, loading, v.version]);
  async function act(action: string, deliverySnapshot?: string) {
    if (loading || submitting.current) return;
    const approving = action === "approve" || action === "approve_write";
    const refresh = approving && (confirmation?.refresh ?? allowRefresh);
    if (["cancel", "test", "apply", "preview_write", "approve_write", "authorize_implementation"].includes(action) && action !== decision && action !== fileReview?.action) {
      confirmAction({ action, id: v.id, version: v.version, snapshotId: v.snapshotId, refresh });
      return;
    }
    if (!beginAction()) return;
    confirmAction(null);
    error("");
    const grants = approving ? readGrants(fileReview) : [];
    const externalId = confirmation?.external?.id ?? (approving ? fileReview?.externalId : undefined);
    report("");
    try {
      if (action === "cancel") outbox.stop();
      const updated = await invoke<View>("flow_action", {
        id: confirmation?.id ?? v.id,
        version: confirmation?.version ?? v.version,
        snapshotId: deliverySnapshot ?? externalId ?? confirmation?.snapshotId ?? v.snapshotId ?? null,
        ...(grants.length ? { readGrants: grants } : {}),
        action: refresh ? action + "_refresh" : action,
        tasks: approving ? (draft ?? null) : null,
      });
      onUpdate(updated);
    } catch (e) {
      const external = approving && scopeFromError(e);
      const files = approving && readReview(e, data.map(taskOnly), action, grants, spec.root, externalId);
      if (external) {
        confirmAction({ action, id: v.id, version: v.version, external, refresh });
      } else if (String(e).includes("执行已离线")) {
        onUpdate(interrupt(v));
      } else if (files) {
        pick("tasks");
        setFileReview(files);
      } else if (approving && e && typeof e === "object" && "fileAccess" in e) {
        error("无法匹配任务文件，请核对路径后重新批准。");
      } else error(String(e));
    } finally {
      endAction();
    }
  }
  async function resolveIssue(action: string, taskIds: string[], assignments?: Record<string,number>) {
    if (action === "save") return act("save");
    if (!beginAction()) return;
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
    } finally { endAction(); }
  }
  async function holdScope(kind: "module" | "task", key: string, paused: boolean) {
    if (appendActive || !beginAction()) return;
    error("");
    try {
      onUpdate(await invoke<View>("flow_scope", {
        id: v.id, version: v.version, snapshotId: v.snapshotId ?? "", kind, key, paused,
      }));
    } catch (e) { error(String(e)); } finally { endAction(); }
  }
  async function inspect(path: string) {
    try {
      setPriorDiff(path.startsWith(":before-repair:"));
      show(await invoke<Diff>("flow_diff", { id: v.id, path }));
    } catch (e) {
      error("历史候选快照不可用，未读取当前磁盘内容。请在原运行实例中查看前后版本。\n" + String(e));
    }
  }
  const done = v.cells.filter((c) => c.state === "done").length;
  const reuse = plan ? v.reusableTaskIds || [] : [];
  const running = runningCells(v).length;
  const planInterrupted = interruptedPlanning(v);
  const runEnd = v.ended || (finished ? lastRunTime(v) : 0);
  const last = v.tests.slice().reverse().find(p => p.current && p.evidence?.runId === v.id);
  const progress = v.cells.length ? (100 * done) / v.cells.length : 0;
  const checklist = plan || mode === "plan" ? (draft ?? v.cells) : v.cells;
  const data = plan ? checklist.map((t, i) => previewRisk(spec, t, v.cells[i])) : checklist;
  const acceptance = plan ? casePlan(spec, data, v.caseTest) : null;
  const needCases = acceptance && !acceptance.problem && (acceptance.missing.length || acceptance.choose);
  async function prepareAcceptance(test?: Job["spec"]["test"], supplement = false) {
    if (!plan || appendActive || !beginAction()) return;
    setPreparing(true);
    setRefreshConsent(null);
    confirmAction(null);
    error("");
    try {
      const updated = await invoke<View>("flow_acceptance", {
        id: v.id, version: v.version, tasks: data.map(taskOnly), test: test ?? null, supplement,
      });
      onUpdate(updated);
    } catch (e) {
      if (String(e).includes("执行已离线")) onUpdate(interrupt(v));
      else error("验收安排未更新，已保留原计划。" + String(e));
    } finally { setPreparing(false); endAction(); }
  }
  const allowRefresh = reuse.length > 0 && refreshConsent?.id === v.id && refreshConsent.version === v.version;
  const count = data.filter(t => t.enabled !== false && !reuse.includes(t.taskId || "")).length;
  const revised = plan ? data.flatMap((task, i) => {
    const reason = v.rerunReasons?.[task.taskId || ""];
    return reason ? [{ i, reason }] : [];
  }) : [];
  function locateRevised(i: number) {
    pick("tasks");
    requestAnimationFrame(() => {
      const card = board.current?.querySelector<HTMLElement>('[data-task="' + i + '"]');
      card?.querySelector<HTMLButtonElement>(".plan-task-toggle")?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: "center" });
    });
  }
  const overview = deliveryOverview(spec, data, v);
  const externalWrites = data.some(t => t.enabled !== false && t.writes.some(absolutePath));
  const directWrite = spec.deliveryMode === "implement" && overview.write > 0 && !externalWrites;
  function locateIssues() {
    const panel = board.current?.querySelector<HTMLElement>(".resolution-panel");
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: "start" });
  }
  const reviewNote = plan ? reviewWarning(spec, data) : "";
  const entry = plan && spec.detectEntry ? describeEntryPaths(v.entryPaths) : undefined;
  const unavailable =
    plan && job.restoredFrom
      ? data.filter(t => t.enabled !== false && (allowRefresh || !reuse.includes(t.taskId || ""))).map((t) => routeProblem(t.model)).find(Boolean)
      : "";
  const pendingReads = fileReview?.files.some(file => file.items.some(row => !row.choice && !!row.grant));
  const missingRead = fileReview && spec.reportOnFailure && !data.some(task => task.enabled !== false && task.reads.length);
  const invalidScope = missingRead ? "诊断至少需要一个读取文件，请恢复或更换路径。" : overview.problem;
  const fileProblem = invalidScope || (pendingReads ? "请为待处理任务授权读取或移除文件" : "");
  function cancelQueuedConversation(id: string) {
    updatePendingMessages(items => items.filter(item => item.id !== id || item.status === "processing"));
  }
  function restoreUnsent(item: PendingUserMessage) {
    if (item.status !== "unsent" || !pictures.canRestore) return;
    setConversationInput(item.text);
    if (item.imageIds?.length) onPictures(item.imageIds);
    cancelQueuedConversation(item.id);
    error("");
  }
  function sendConversation() {
    if (pictures.disabled || next?.problem || v.status === "reporting") return;
    if (!outbox.enqueue(pictures.message, pictures.ids.length ? pictures.ids : undefined, pictures.allowPlanner(), deliveryMode)) {
      error("本地存储空间不足，消息还在输入框中，未发送。");
      return;
    }
    error("");
    pictures.clear();
  }
  function locate(i: number, access: "reads" | "writes", path: string) {
    pick("tasks");
    expandTask(i, true);
    requestAnimationFrame(() => {
      const editor = board.current?.querySelector<HTMLDetailsElement>(
        '[data-task="' + i + '"] .scope-editor',
      );
      const field = editor?.querySelector<HTMLTextAreaElement>(
        '[data-access="' + access + '"]',
      );
      if (!editor || !field) return;
      editor.open = true;
      field.focus({ preventScroll: true });
      const start = field.value
        .split("\n")
        .findIndex(
          (p) => pathKey(p, spec.root) === pathKey(path, spec.root),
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
  function decideFile(file: RequestedFile, choice: FileChoice, task?: number) {
    if (!fileReview || loading || submitting.current) return;
    const next = chooseFile(fileReview, file, choice, task);
    const tasks = reviewedTasks(next);
    if (tasks.some((item, i) => (["reads", "writes"] as const).some(key =>
      item[key].join("\n") !== data[i][key].join("\n")))) {
      setRefreshConsent(null);
      onDraft(tasks.map(taskOnly));
      refreshScope(n => n + 1);
    }
    error("");
    setFileReview(next);
  }
  function change(i: number, patch: Partial<Task>) {
    if (submitting.current) return;
    const next = data.map((t, n) => (i === n ? { ...t, ...patch } : t));
    edit(next);
  }
  return (
    <>
      <div ref={board} className="project-scroll board" data-phase={v.status}>
        <HistoricalRounds history={history} userName={userName} archived={archivedMessages}
          onConvert={finished ? onConvert : undefined} nextBase={nextBase} conversionLocked={conversionLocked} />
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
              {planInterrupted ? "规划未完成" : `${done} / ${v.cells.length} 项`}
            </span>
            {!planInterrupted && <span>
              <Lightning />
              {running ? running + " 项运行中" : "并发峰值 " + v.peak}
            </span>}
            <span>
              <ArrowsClockwise />
              {unresolvedCalls
                ? v.calls ? `${v.calls} 次请求已结束` : "请求结果未确认"
                : `${v.calls} 次请求`}
              {!finished && !plan && (v.mainTakeover || v.status === "needsAction" || v.callLimit || v.calls >= PROJECT_CALL_ALLOWANCE - 8)
                ? " · 上限 " + Math.max(PROJECT_CALL_ALLOWANCE, v.callLimit || 0) + " 次" : ""}
              {!!v.checkpointCalls && " · 事件复核 " + v.checkpointCalls + " 次"}
            </span>
            <RunDuration view={v} />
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
          {!planInterrupted && <div className={"progress-line " + (v.status === "planning" ? "shimmer" : "")}>
            <i style={{ width: progress + "%" }} />
          </div>}
          <div className="phase-msg">
            {v.status === "interrupted" ? offlineMessage(v) : v.message}
            {canRecheckWritten(v) && " 可按当前磁盘内容创建复验计划，重新批准后才运行。旧记录会保留。"}
          </div>
          {v.status === "interrupted" && <InterruptedOutput job={job}
            id={v.id} projectId={nextBase.projectId} roomId={nextBase.roomId} />}
          {reviewNote && <p role="status" className="caption">{reviewNote}</p>}
          {awaitingImplementation && <p className="callout" role="status">
            <ShieldCheck />分析已结束，尚未派发写入任务。核对下方分析结果后，点击“授权实施”确认分工和写入范围。
          </p>}
          {v.status === "needsAction" && <Resolution key={v.id + v.version}
            decision={resolutionChoice} choose={chooseResolution}
            view={v} spec={spec} disabled={loading || appendActive} resolve={resolveIssue} />}
          {stageReport && <StageReport key={"report-" + v.id + v.version}
            recordOnly={v.status === "interrupted" && !v.summary && stageReport.startsWith("## 中断记录")}
            report={stageReport} fileStatus={acceptanceState} />}
          {preconditions.length > 0 && <PreconditionPanel key={v.id} items={preconditions}
            preview={preview} previewWritten={v.previewWritten} />}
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
                  <small>{spec.detectEntry
                    ? "本机检查界面入口，规划仅发送可见路径。批准后提供文件正文。"
                    : "本阶段提供文件名清单，批准计划后读取正文。"}</small>
                </div>
              </div>
            )}
            {v.status === "planning" && <PlanningOutput slot={frameSlot(0)} />}
            {plan && (
              <PlanOverview spec={spec} stats={overview} expanded={expandedTasks.size === data.length}
                onExpand={open => setExpandedTasks(new Set(open ? data.map((_, i) => i) : []))} />
            )}
            {plan && spec.detectEntry && (entry ? (
              <details className="caption" style={{ overflowWrap: "anywhere" }}>
                <summary>{entry.summary}</summary>
                {entry.styles.length > 0 && <p>关联样式 · {entry.styles.join("、")}</p>}
                {entry.modules.length > 0 && <p>关联脚本与组件 · {entry.modules.join("、")}</p>}
                <p>本机仅静态追踪可见路径。动态加载或别名可能未列出，请核对写入清单。</p>
              </details>
            ) : <p className="caption">未能从静态导入确认界面入口，请核对任务中的实际文件路径。</p>)}
            {plan && (
              <p className="callout">
                <ShieldCheck />
                {spec.reportOnFailure
                  ? "请核对读取清单和负责检查的模型。本轮只做诊断，不改项目文件。"
                  : "批准后按分工提供文件正文、相关上游消息和变更。可改派模型或收窄读写范围。"}
                {externalWrites && "本轮含项目外写入，将先生成候选，验收时单独确认写入。"}
                {spec.permission === "full" && "完全权限成员可按需补读本机外部文件，申请的本机命令须另行确认。"}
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
                    {runEnd ? `程序记录时间 ${time(runEnd)}` : finished ? "未记录结束时间" : "程序仍在执行"} ·
                    {v.changes.length ? ` 候选 ${v.changes.length} 个文件` : " 无候选文件"}
                  </small>
                  {spec.deliveryMode && <small>
                    {modeLabels[spec.deliveryMode]} · 计划写入 {overview.write} 个文件 · 实际差异 {v.changes.length} 个文件
                    {spec.reportSourceId && " · 已引用分析报告"}
                  </small>}
                </div>
                {materialGaps.length > 0 && (
                  <details aria-label="已交付报告中的材料缺口">
                    <summary>报告已交付 · {materialGaps.length} 项材料缺口待核验</summary>
                    <ul>{materialGaps.map(gap => <li key={gap}>{gap}</li>)}</ul>
                  </details>
                )}
                {v.summary && (
                  <DeferredDetails className="raw-model-summary"
                    summary={materialGaps.length ? "报告与待核验项" : "模型原始摘要（生成时保留）"}>
                    {() => <MarkdownBody className="rendered-markdown">{v.summary}</MarkdownBody>}
                  </DeferredDetails>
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
                    const state = taskDisplayState(v, cell);
                    const budgetReason = state === "failed" && taskBudgetReason(v, cell);
                    const m = spec.members[t.model - 1];
                    const keep = reuse.includes(t.taskId || "");
                    const body = () => {
                      const { result, history: pastReplies, events } = taskOutputs(cell);
                      const plannedAccess = taskAccess(spec, { ...t, access: undefined }, m);
                      const reviewedAccess = taskAccess(spec, t, m);
                      const dependencies = prerequisites(data, i);
                      return <>
                        {!!cell.note && (state === cell.state
                          ? <p className="waiting">{budgetReason || cell.note}</p>
                          : <details className="waiting"><summary>停止前的任务备注</summary>{cell.note}</details>)}
                        <div className="task-body">
                          {budgetReason && !result
                            ? <SavedTaskOutput result="" events={events} outcome={state} />
                            : plan
                            ? expandedTasks.has(i) && <SavedTaskOutput result={result} events={events} outcome={hasFindings(cell) ? "findings" : cell.state} />
                            : <VisibleTaskOutput cell={cell} state={state} slot={frameSlot(i + 1)} result={result} events={events} />}
                          {plan && keep && <p className="caption">批准后重新核对这项只读成果。若要重新执行或改派此项，请选择“改为从头执行”。</p>}
                          <p>{t.goal}</p>
                          <Acceptance task={t} cell={cell} plan={plan} kind={phase.kind}
                            usage={budgetReason && !cell.review ? { items: [] } : undefined}
                            disabled={loading || keep} reason={riskReason(spec,t)} change={patch => change(i,patch)} />
                          <dl>
                            <dt>选择依据</dt>
                            <dd>{t.why}</dd>
                            <dt className="acceptance-copy">验收标准</dt>
                            <dd className="acceptance-copy">{t.accept}</dd>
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
                            <dd>{t.reads.join("、") || (reviewedAccess === "full" ? "可按需补读本机外部文件" : "未指定")}</dd>
                            <dt>写入</dt>
                            <dd className={t.writes.length ? "changes" : ""}>
                              {t.writes.join("、") || "无"}
                            </dd>
                          </dl>
                          {plan && !!t.commands?.length && <small className="permission-warning">
                            {t.commands.length} 条本机命令待确认 · 可在下方查看、调整或移除
                          </small>}
                          {!plan && <LocalOperations cell={cell} />}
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
                                  每行一项{reviewedAccess === "full" && "，外部文件填写本机绝对路径"}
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
                              <CommandEditor index={i+1} items={t.commands} disabled={loading}
                                allowed={spec.deliveryMode !== "analysis" && reviewedAccess === "full" && ["analysis", "build", "test"].includes(phase.kind)
                                  && spec.rules.every(rule => rule.access === "full")}
                                update={commands => change(i, {commands})} />
                            </details>
                          )}
                          {(!plan || expandedTasks.has(i)) && <ResponseRecords entries={pastReplies} history />}
                        </div>
                      </>;
                    };
                    if (plan) {
                      return (
                        <PlanTaskCard key={i} index={i} task={t} state={cell.state} spec={spec} reuse={reuse} loading={loading}
                          rerunReason={v.rerunReasons?.[t.taskId || ""]}
                          expanded={expandedTasks.has(i)} onToggle={() => expandTask(i, !expandedTasks.has(i))}
                          onChange={patch => change(i, patch)}>
                          {body()}
                        </PlanTaskCard>
                      );
                    }
                    return (
                      <DeferredDetails
                        key={i}
                        className="task-card"
                        data-task={i}
                        style={mark(m?.route)}
                        data-state={state}
                        open={cell.state === "failed" || cell.state === "rejected" ? true : undefined}
                        summary={<>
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
                              {state === "interrupted" && !cell.ended
                                ? <span title="退出前没有记录这项任务的结束时间">· 用时未确认</span>
                                : <TaskProgress cell={cell} end={runEnd} slot={frameSlot(i + 1)} />}
                            </small>
                          </div>
                          <span className={"state " + (budgetReason || hasFindings(cell) ? "unverified" : state)}>
                            {budgetReason ? "本批未派发" : hasFindings(cell) ? findingsLabel : state === "unverified" ? reviewOutcome(cell) : cellStatus[state]}
                          </span>
                          <CaretRight className="chevron" />
                        </>}
                      >
                        {body}
                      </DeferredDetails>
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
                  {testScope}
                  {scopedNode ? null : spec.reportOnFailure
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
            {finished && v.snapshotId && !v.changes.length && (v.filesApplied || v.previewWritten) && (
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
            {v.tests.map((p, i) => {
              const coverage = caseCoverage(v, p);
              return <details
                className="proof"
                key={i}
                open={i === v.tests.length - 1}
              >
                <summary>
                  <span className={"state " + coverage.state}>
                    {!p.current && "历史 · "}{coverage.label}
                  </span>
                  <span>{p.command}</span>
                  <small>{seconds(p.elapsed)}</small>
                </summary>
                {p.evidence && <p className="caption" title={p.materialId}>
                  {p.environment && p.environment + " · "}{p.fileCount != null && p.fileCount + " 份输入 · "}候选 {p.evidence.snapshotId.slice(0, 12)}
                  {" · 证据 "}{p.evidence.evidenceId.slice(0, 8)} · {p.current ? "当前版本" : "仅供参考"}
                </p>}
                {coverage.state === "unverified" && <p className="attention">命令执行成功，仍有必测用例缺少通过记录。</p>}
                {!!coverage.verified.length && <p>已核验用例 · {coverage.verified.join("、")}</p>}
                {coverage.failed.map(c =>
                  <p className="attention" key={c.caseName}>{c.required ? "必测" : "可选"}失败 · {c.caseName} · {c.source}</p>)}
                {coverage.missing.map(c =>
                    <p className="caption" key={c.caseName}>{c.required ? "必测" : "可选"}未验 · {c.caseName}</p>)}
                <pre>{p.text || "历史记录未保存终端正文"}</pre>
              </details>;
            })}
            {!v.tests.length && <p className="caption">还没有本机测试结果。</p>}
            {preview && v.summary && (
              <div className="deliverable">
                <b>主控验收</b>
                {spec.deliveryMode && (
                  <p className="caption">{modeLabels[spec.deliveryMode]} · 计划写入 {overview.write} 个文件 · 实际差异 {v.changes.length} 个文件</p>
                )}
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
                    ? "候选文件已写入所列位置，仍需验收。放弃或失败会尝试恢复原文件。"
                    : "可先把候选文件写入所列位置查看效果，最终验收仍会重新核对冲突。"}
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
            {v.events.map((e, i) => <TraceEvent key={i} at={e.time} text={e.text} />)}
          </div>
        )}
        <AgentMemory history={history.length ? history : noHistory} context={v.agentContext} />
        <LiveCollaboration
          job={job}
          userAvatar={userAvatar}
          userName={userName}
          pendingUserMessages={pendingUserMessages}
        />
      </div>
      <div className="action-wrap">
        <div className="continuation-box" {...pictures.handlers}>
          <div className="continuation-info">
            {fail && <p role="alert">{fail}</p>}
            {unavailable && <p role="alert">{unavailable}</p>}
            {acceptance && <CaseOptions key={v.id + "-" + v.version} state={acceptance} spec={spec}
              selected={v.caseTest} original={job.spec.test} busy={preparing} disabled={loading || appendActive || !!unavailable}
              choice={caseChoice} chooseTest={chooseTest} reset={() => prepareAcceptance(job.spec.test)} locate={i => {
                expandTask(i, true);
                locateRevised(i);
                requestAnimationFrame(() => {
                  const details = board.current?.querySelector<HTMLDetailsElement>('[data-task="' + i + '"] details.acceptance-editor');
                  if (details) {
                    details.open = true;
                    details.querySelector("textarea")?.scrollIntoView({ block: "center", behavior: "instant" });
                  }
                });
              }} />}
            {revised.length > 0 && <div className="rerun-notice" role="alert">
              <span className="rerun-links">
                {revised.map(({ i, reason }) => <button type="button" key={i} className="soft"
                  title={reason} aria-label={"查看重跑原因 · 任务 " + (i + 1)}
                  onClick={() => locateRevised(i)}>查看 #{i + 1}</button>)}
              </span>
              <span className="rerun-cause" title={revised[0].reason}>
                {revised.length > 1 && "#" + (revised[0].i + 1) + " · "}{revised[0].reason}
              </span>
              <span>已更新执行范围，未重复调用模型。批准后按新范围执行，重跑可能再次计费。</span>
            </div>}
            {reuse.length > 0 && <label className="rerun-option">
              <input type="checkbox" checked={allowRefresh} disabled={loading || appendActive}
                onChange={e => setRefreshConsent(e.target.checked ? { id: v.id, version: v.version } : null)} />
              <span>允许按原分工重跑受文件变化影响的只读任务（最多增加 {reuse.length} 项，可能再次计费）</span>
            </label>}
            {mode && (
              <div className="recovery-hint">
                <ArrowsClockwise size={17} />
                <span>
                  {recoverIds.length
                    ? "可重新核对 " + recoverIds.length + " 项只读成果，也可重新开始。两种方式都可调整后续分工。"
                    : mode === "plan"
                    ? "已保留 " +
                      v.cells.length +
                      " 项分工和文件路径。恢复不调用模型，批准后才执行。"
                    : "可在当前会话中复用原清单，从第 1 项重新执行。重跑可能再次计费。"}
                </span>
              </div>
            )}
            {plan && fileReview && <>
              <FileReadReview review={fileReview} disabled={loading || appendActive} direct={directWrite}
                locate={locate} choose={decideFile} />
              {invalidScope && <p role="alert">{invalidScope}</p>}
            </>}
            {pendingUserMessages.length > 0 && (
              <div className="conversation-queue" role="status" aria-live="polite">
                <button type="button" className="queue-disclosure" aria-expanded={queueExpanded}
                  aria-controls={queueDetailsId}
                  onClick={() => updatePendingMessages(items => items.map(item => item.status === "archived" ? item : ({
                    ...item, folded: queueExpanded, noticeRun: v.id,
                  })))}>
                  <CaretRight size={13} aria-hidden="true" />
                  <strong>{queueTitle()}</strong>
                  <span>{pendingUserMessages.length} 条</span>
                  <span>{queueExpanded ? "收起" : "展开"}</span>
                </button>
                <div className="queue-details" id={queueDetailsId} hidden={!queueExpanded}>
                  {pendingUserMessages.map((item) => (
                    <span className="conversation-queue-item" key={item.id}>
                      <span className="queue-message">
                        {item.target?.runId !== v.id && "原轮 · "}{time(item.time)} · {deliveryLabels[item.status]} · {shortAgentReply(item.text, 80)}
                        {item.error && <small title={item.error}> · {shortAgentReply(item.error, 90)}</small>}
                      </span>
                      {item.status === "unsent" && (
                        <button className="soft compact-copy" type="button" onClick={() => restoreUnsent(item)}
                          disabled={!pictures.canRestore} title={pictures.canRestore ? undefined : "请先处理输入框中的草稿"}>
                          放回输入框
                        </button>
                      )}
                      {sameTarget(item.target, deliveryTarget) && ["failed","stopped","nextPlan"].includes(item.status) && (
                        <button className="soft compact-copy" type="button" disabled={appendActive} onClick={() => void outbox.retry(item)}>
                          {item.status === "nextPlan" ? "接续原计划" : "重试"}
                        </button>
                      )}
                      {item.status === "queued" && (
                        <button type="button" className="soft compact-copy" onClick={() => cancelQueuedConversation(item.id)}>
                          取消排队
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {(next || receipts.length > 0) && (
              <div className={next ? "conversation-next-round" : "conversation-receipts"}>
                {next && <>
                  <DeliverySelect mode={deliveryMode} onChange={onDeliveryMode} disabled={restoring} />
                  <span role="status" title={next.hint} className={next.problem ? "delivery-problem" : ""}>
                    {next.problem || "发送后至少调用主控 1 次，保留历史。批准计划后才执行。"}
                    {!next.problem && next.spec.deliveryMode !== deliveryMode && " " + next.hint}
                    {entryGoal(pictures.message) && nextBase.stages.some(stage => stage.kind === "build") &&
                      " 规划前在本机检查界面入口和静态导入，仅提供路径。"}
                  </span>
                </>}
                {receipts.map(r => {
                  const draft = incrementalDraft(v, r);
                  const stamp = time(r.sentAt || r.time);
                  return <div key={r.id} className="conversation-receipt" role="status" title={stamp}>
                    <span>
                      {receipts.length > 1 && stamp + " · "}{guidanceLabel(r, finished)}
                      {draft && !finished && " 新增范围待单独批准，本轮结束后可带入增量计划。"}
                    </span>
                    {draft && finished && <button className="soft compact-copy" type="button"
                      disabled={conversionLocked || !pictures.canRestore}
                      title="仅放入输入框，检查后再发送，不会自动调用模型"
                      onClick={() => {
                        setConversationInput(draft.text);
                        if (draft.ids?.length) onPictures(draft.ids);
                        onDeliveryMode("implement");
                      }}>带入增量计划</button>}
                  </div>;
                })}
              </div>
            )}
            {pictures.tray}
          </div>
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
            disabled={pictures.disabled || !!next?.problem || v.status === "reporting"}
            onClick={sendConversation}
          >
            {appendActive ? "继续发送" : finished ? "发送并生成下一轮计划" : plan ? "重新生成计划" : "发送给主控"}
          </button>
        </div>
        <div className="run-actions">
          {oldDelivery?.summary && <button className="soft" type="button" aria-haspopup="dialog"
            onClick={() => setOldReport(true)}>查看上轮报告</button>}
          {v.previewWritten && !finished && !preview && (
            <span className="pending-write">已写入 · 待验收</span>
          )}
          {v.status === "reporting" && (
            <button type="button" className="strong" disabled={loading} onClick={() => act("finish_report")}>
              直接使用本机报告
            </button>
          )}
          {!finished && v.status !== "applying" && v.status !== "reporting" && (
            <button
              disabled={loading || v.status === "stopping"}
              className="danger"
              onClick={() => act("cancel")}
            >
              <Stop />
              {plan || awaitingImplementation || preview || v.status === "needsAction" ? "放弃" : "停止"}
            </button>
          )}
          {awaitingImplementation && (
            <button type="button" className="strong" disabled={loading || appendActive} aria-haspopup="dialog"
              onClick={() => act("authorize_implementation")}>
              <Play weight="fill" />授权实施
            </button>
          )}
          {v.status === "needsAction" && (
            <button type="button" className="soft" onClick={locateIssues}>查看待处理</button>
          )}
          {v.deliveryOptions && !finished && (
            <button type="button" aria-haspopup="dialog" disabled={loading || appendActive}
              className={testing ? "soft" : "strong"}
              onClick={() => { error(""); chooseDelivery(true); }}>
              交付与继续
            </button>
          )}
          {v.status === "needsAction" && !resolutionChoice && v.canWriteHeld && !v.previewWritten && (
            <button type="button" className="soft" disabled={loading || appendActive || !v.snapshotId}
              title="仅写入本地预览，保留待处理问题。如需结束本轮，请选择交付与继续。"
              aria-haspopup="dialog" onClick={() => act("preview_write")}>
              <Play weight="fill" />授权实施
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
          {v.status === "needsAction" && !resolutionChoice && v.resolutionActions?.some(a => a === "continue" || a === "continueBudget") && (
            <ContinueExecution
              key={JSON.stringify([v.id, v.version, v.snapshotId, v.resolutionActions, v.calls, v.callLimit])}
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
          {needCases && acceptance ? (
            <button type="button" className="strong prepare-acceptance"
              disabled={loading || appendActive || !!unavailable || !!overview.problem}
              title={overview.problem || undefined}
              onClick={() => prepareAcceptance(acceptance.choose ? acceptance.matched ?? caseChoice ?? acceptance.suggested : undefined,
                acceptance.missing.length > 0)}>
              {preparing ? "正在更新验收…" : acceptance.missing.length ? "让主控补齐验收" : "确认本轮测试方式"}
            </button>
          ) : plan && (
            <button
              disabled={loading || !!unavailable || appendActive || !!fileProblem || acceptance?.blocked}
              title={fileProblem || acceptance?.problem || (acceptance?.blocked ? "请先确认本轮验收安排" :
                appendActive ? "追加消息正在处理，当前计划版本暂不能批准" : undefined)}
              className="strong"
              aria-haspopup={directWrite && !fileReview ? "dialog" : undefined}
              onClick={() => act(directWrite ? fileReview?.action ?? "approve_write" : "approve")}
            >
              <Play weight="fill" />
              {allowRefresh ? "批准并执行最多 " + (count + reuse.length) + " 项任务" : "批准并执行 " + count + " 项任务"}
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
              {v.previewWritten ? "验收已写入的" : "验收并应用"} {v.changes.length} 个文件
            </button>
          )}
          {finished && (
            <>
              {canConvert(job, nextBase.projectId, nextBase.roomId, nextBase.root) && (
                <button className="soft convert-report" disabled={conversionLocked}
                  title={conversionLocked ? "请先处理当前草稿或等待消息完成" : "引用本轮报告准备实施草稿，不调用模型"}
                  onClick={() => onConvert(job)}>
                  转为实施计划 <ArrowRight />
                </button>
              )}
              <button
                className="soft"
                disabled={restoring || appendActive}
                onClick={() => again(spec.goal)}
              >
                <ArrowsClockwise />
                带入原目标
              </button>
              <button
                className={mode || canRecheckWritten(v) ? "soft" : "strong"}
                disabled={restoring || appendActive}
                onClick={() => again("")}
              >
                新项目任务
                <ArrowRight />
              </button>
              {canRecheckWritten(v) && (
                <button className="strong" disabled={restoring || appendActive || unsaved}
                  title="依据当前文件创建只读复验计划。保留原记录，重新批准后才运行。"
                  onClick={() => onRestore("recheck")}>
                  <ShieldCheck />{restoring ? "准备复验中…" : "复验已写入文件"}
                </button>
              )}
              {mode && !!recoverIds.length && (
                <button className="strong" disabled={restoring || appendActive} onClick={() => onRestore("continue")}>
                  <Play weight="fill" />继续执行
                </button>
              )}
              {mode && (
                <button
                  className={recoverIds.length ? "soft" : "strong"}
                  disabled={restoring || appendActive}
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
      {showOldReport && oldDelivery?.summary && <Sheet
        title="上轮交付记录" hint="这是历史记录。原候选已离线，不会根据历史答复覆盖磁盘。"
        onClose={() => setOldReport(false)}
        footer={<button type="button" className="soft" onClick={() => setOldReport(false)}>返回</button>}>
        <StageReport recordOnly={false} fileStatus={fileOutcome(oldDelivery) || "上轮未全部验收"}
          report={oldDelivery.summary} />
      </Sheet>}
      {choosingDelivery && v.deliveryOptions && !finished && (
        <DeliveryChoices view={v} hidden={!!diff} disabled={loading || appendActive} error={fail}
          close={() => chooseDelivery(false)} inspect={inspect} act={act}
          lead={action => resolveIssue(action, [])} />
      )}
      {decision && (
        <Sheet
          title={
            implementationDecision
              ? decision === "approve_write" ? "直接实施 · 核对写入范围" : "授权实施 · 核对分工与文件"
              : confirmation?.external ? "核对外部文件与本机命令"
              : decision === "preview_write"
              ? v.status === "needsAction" ? "授权实施 · 写入待核验文件" : "确认写入本地预览"
              : decision === "apply"
              ? v.previewWritten ? "确认验收已写入文件" : outside ? "确认写入所列位置（含项目外部）" : "确认写入项目"
              : decision === "test"
                ? "确认运行本机测试"
                : "确认放弃本轮"
          }
          onClose={() => confirmAction(null)}
          footer={
            <>
              <button onClick={() => confirmAction(null)}>返回检查</button>
              {implementationDecision && !externalWrites && (
                <button className="soft" disabled={loading || appendActive}
                  onClick={() => act(decision === "approve_write" ? "approve" : "stage_implementation")}>
                  仅生成候选
                </button>
              )}
              <button
                className={decision === "cancel" ? "danger" : "strong"}
                disabled={loading || (decision !== "cancel" && appendActive)}
                onClick={() => act(implementationDecision && externalWrites ? "stage_implementation" : decision)}
              >
                {implementationDecision
                  ? externalWrites ? "确认生成候选" : "确认执行并写入"
                  : confirmation?.external ? "确认授权并执行"
                  : decision === "preview_write"
                  ? v.status === "needsAction" ? "确认写入待核验文件" : "确认写入预览"
                  : decision === "apply"
                  ? v.previewWritten ? "确认验收" : "确认写入"
                  : decision === "test"
                    ? "确认运行"
                    : "确认放弃"}
              </button>
            </>
          }
        >
          {confirmation?.snapshotId && decision !== "cancel" && (
            <p className="caption">本次确认仅适用于{awaitingImplementation ? "分析快照" : "候选"} {confirmation.snapshotId.slice(0, 12)}</p>
          )}
          {confirmation?.refresh && <p className="caption">
            本次还允许按原分工重跑输入变化及受影响的只读任务，最多增加 {reuse.length} 项，可能再次计费。
          </p>}
          {implementationDecision ? (
            <ImplementationScope tasks={data} spec={spec} analysis={awaitingImplementation ? v.cells : undefined} />
          ) : confirmation?.external ? (
            <AccessConfirmation scope={confirmation.external} />
          ) : decision === "test" ? (
            <>
              <p>将在临时项目副本中运行以下命令。请只执行你信任的代码。</p>
              {testScope}
              <p className="caption">
                副本无法阻止不可信程序访问系统或网络。脱敏后会将测试摘要提供给本轮获准的模型。
              </p>
            </>
          ) : decision === "preview_write" ? (
            <>
              {v.status === "needsAction" && <p role="note" className="implementation-caution">
                本次只写入现有候选供你核验，保留待处理问题。不会重新调用模型，也不会标记为验收通过。
              </p>}
              <p>
                将把以下 {v.changes.length} 个改动写入{outside ? "所列位置，绝对路径指向项目外部" : "项目目录"}。放弃或失败时会尝试撤回，退出应用后无法自动撤回。
              </p>
              <code className="cmd">{spec.root}</code>
              <DeliveryFileList changes={v.changes} />
            </>
          ) : decision === "apply" ? (
            <>
              <p>
                {v.previewWritten
                  ? "重新核对以下文件与候选差异，内容一致才会验收。不会再次写入。"
                  : "应用以下 " + v.changes.length + " 个改动。若源文件已有变化，本次写入将停止。"}
                {outside && !v.previewWritten && "绝对路径将直接写入项目外的文件。"}
              </p>
              <code className="cmd">{spec.root}</code>
              {!!v.afterTest?.length && (
                <p className="callout">
                  注意，{v.afterTest.join("、")} 在最近一次检查以后有变更。
                </p>
              )}
              <DeliveryFileList changes={v.changes} />
            </>
          ) : (
            <p>
              停止本轮并丢弃候选修改。{(v.previewWritten || v.writeDuringRun) && "会尝试撤回本轮写入，遇外部改动将保留现场，需人工核对。"}{hasCommands && "已执行的本机命令可能改变真实文件，放弃任务无法撤销这些操作。"}已提交的模型请求可能产生费用。
            </p>
          )}
        </Sheet>
      )}
      {diff && <DiffPanel
        data={diff}
        nature={diff.nature || v.changes.find((item) => item.path === diff.path)?.nature}
        applied={!!(v.filesApplied && v.acceptedSnapshot)}
        state={diffState}
        close={() => show(null)}
      />}
    </>
  );
}
