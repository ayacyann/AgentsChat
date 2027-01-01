import { memo, useEffect, useId, useMemo, useState } from "react";
import type { Element, Root } from "hast";
import { CaretRight } from "@phosphor-icons/react";
import { MarkdownBody as Markdown } from "../../components/MarkdownBody";
import { Portrait, UserPortrait } from "../Portrait";
import { PictureStrip } from "../PictureComposer";
import { routeModelLabel } from "../engines";
import type { PendingUserMessage } from "./delivery";
import { reviewOutcome } from "./Resolution";
import {
  ended,
  phases,
  type Cell,
  type ConversationTurn,
  type Job,
  type View,
} from "./schema";

const MarkdownBody = memo(Markdown);

export type LiveChatItem = {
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

const sourcePathLine =
  /^\s*(?:#{1,6}\s*)?(?:[\w.@~-]+[\\/])+[\w.@~-]+\.(?:html?|css|js|jsx|ts|tsx|json|py|rs|md|mjs|cjs)\s*$/i;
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
      .flatMap(([key, entry]) =>
        readableStructuredValue(key, entry).map((line) => `- ${key}：${line}`),
      );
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

export function structuredReply(text: string) {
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

export function compactAgentReply(raw: string) {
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

export function shortAgentReply(raw: string, limit = 240) {
  const text = compactAgentReply(raw);
  if (text.length <= limit) return text;
  return text.slice(0, limit).trimEnd() + "…";
}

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

export const LiveReply = memo(function LiveReply({
  id,
  text,
  folded,
}: {
  id: string;
  text: string;
  folded: boolean;
}) {
  const source = folded ? (structuredReply(text.trim()) ?? text).slice(0, 4096) : text;
  return (
    <MarkdownBody
      id={id}
      className={folded ? "rendered-markdown reply-preview" : "rendered-markdown"}
      rehypePlugins={folded ? [replyPreview] : undefined}
      components={{ img: () => null }}
    >
      {source}
    </MarkdownBody>
  );
});

export function cleanRuntimeText(raw: string) {
  const normalized = raw
    .replace(/\r/g, "")
    .replace(/\*{3,}|_{3,}/g, "\n")
    .replace(/\*{2}|_{2}/g, "")
    .trim();
  const parts = normalized
    .split(/\n+|(?<=[。！？.!?])\s+(?=[A-Z\u4e00-\u9fff])/u)
    .map((part) => part.trim())
    .filter(Boolean);
  return [...new Set(parts)].join("\n\n");
}

export function hasStageReport(v: View) {
  return (
    !!v.summary &&
    (v.status === "partial" ||
      v.status === "reporting" ||
      v.status === "needsAction" ||
      (ended(v) && v.status !== "done" && v.summary.startsWith("## 阶段交付报告")))
  );
}

export const findingsLabel = "已交付 · 有缺口";
export const hasFindings = (cell: Cell) =>
  cell.enabled !== false && cell.state === "done" && !!cell.gaps?.length;
export const hasReportGaps = (view: View) =>
  view.status === "done" && view.cells.some(hasFindings);

export const LiveCollaboration = memo(function LiveCollaboration({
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
  const bodyTexts = useMemo(
    () =>
      new Set(
        v.cells.flatMap((cell) =>
          (cell.responses || []).map((response) => cleanRuntimeText(response.text)),
        ),
      ),
    [v.cells],
  );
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
      deliveryNote:
        isUser && v.appendMessages?.some((r) => r.id === turn.messageId && r.imageNotSent)
          ? "图片未发送"
          : undefined,
      route: isUser
        ? undefined
        : isMember
          ? spec.members.find((m) => m.label === turn.agent)?.route || lead.route
          : lead.route,
      user: isUser,
    });
  };
  for (const turn of v.conversation || []) addConversation(turn);

  const persisted = new Set((v.conversation || []).map((t) => t.messageId).filter(Boolean));
  for (const pending of pendingUserMessages) {
    if (!persisted.has(pending.id)) {
      items.push({
        time: pending.time,
        side: "right",
        label: userName || "用户",
        text: pending.text,
        imageIds: pending.imageIds,
        deliveryNote:
          pending.status === "queued"
            ? "已排队"
            : pending.status === "unsent"
              ? "未发送"
              : undefined,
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
      const author =
        response.model && response.model !== member.route.model
          ? spec.members.find((m) => m.route.model === response.model)
          : member;
      items.push({
        time: response.time,
        side: author === lead ? "right" : "left",
        label: author?.label || response.model || member.label,
        model: response.model || member.route.model,
        stage: cell.title,
        text: response.text,
        route: author?.route,
        outcome:
          response.attempt !== cell.attempt ||
          (response.evidence?.runId && response.evidence.runId !== v.id)
            ? "历史答复"
            : response.accepted === false || ["unverified", "failed", "rejected"].includes(cell.state)
              ? reviewOutcome(cell)
              : hasFindings(cell)
                ? findingsLabel
                : undefined,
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
        text:
          cell.note ||
          (cell.state === "busy" ? "正在执行已派发任务…" : "等待执行空位…"),
        route: member.route,
        status: true,
      });
    }
  }
  const statusParts = (v.status === "interrupted" ? ["原执行进程已结束。"] : [v.message, latestEvent?.text])
    .map((text) => (text ? cleanRuntimeText(text) : ""))
    .filter((text): text is string => !!text)
    .filter((text, i, all) => all.indexOf(text) === i)
    .filter((text) => !bodyTexts.has(text))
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
      status:
        showActivity &&
        !["paused", "plan", "needsAction", "implementationApproval", "testApproval", "preview"].includes(v.status),
      outcome: hasReportGaps(v) ? findingsLabel : v.status === "done" ? undefined : phases[v.status],
    });
  }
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
          const expanded = item.final ? !collapsedReplies.has(key) : expandedReplies.has(key);
          const contentId = `${conversationId}-reply-${index}`;
          return (
            <article
              key={key}
              className={[
                "live-chat-message",
                item.side,
                item.status && "status",
                collapsible && "long-reply",
              ]
                .filter(Boolean)
                .join(" ")}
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
                      {item.model && (
                        <small title={item.model}>
                          {item.route && item.route.model === item.model
                            ? routeModelLabel(item.route)
                            : item.model}
                        </small>
                      )}
                    </span>
                    <span
                      className={"live-chat-state " + (item.status || item.outcome ? "active" : "complete")}
                    >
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
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            });
                          } else {
                            setExpandedReplies((current) => {
                              const next = new Set(current);
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            });
                          }
                        }}
                      >
                        {expanded ? "收起" : "展开答复"}
                        <CaretRight size={12} aria-hidden="true" />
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
