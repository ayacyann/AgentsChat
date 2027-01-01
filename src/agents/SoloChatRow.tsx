import { memo } from "react";
import { ArrowsClockwise, ArrowsLeftRight, Copy } from "@phosphor-icons/react";
import { MarkdownBody } from "../components/MarkdownBody";
import { InterruptedOutput } from "./InterruptedOutput";
import { PictureStrip } from "./PictureComposer";
import { Portrait } from "./Portrait";
import { describeRoute, type Route } from "./engines";
import { mark } from "./projects/Theme";
import type { Row, Seat, Slots } from "./sessions";

export type SoloChatRowProps = {
  row: Row;
  rowIndex: number;
  totalRows: number;
  allRows: Row[];
  threadId: string;
  team: boolean;
  busy: boolean;
  slots: Slots;
  copied: number;
  expanded: boolean;
  canSwitchModel: boolean;
  titleOf: (route: Route) => string;
  withPref: (route: Route) => Route;
  onToggleExpand: (key: string, open: boolean) => void;
  onCopy: (text: string, index: number) => void;
  onRegenerate: (text: string) => void;
  onSwitchModel: (speaker: Route) => void;
  onEditResend: (text: string) => void;
};

export const SoloChatRow = memo(function SoloChatRow({
  row: r,
  rowIndex,
  totalRows,
  allRows,
  threadId,
  team,
  busy,
  slots,
  copied,
  expanded,
  canSwitchModel,
  titleOf,
  withPref,
  onToggleExpand,
  onCopy,
  onRegenerate,
  onSwitchModel,
  onEditResend,
}: SoloChatRowProps) {
  const legacyCompleted =
    r.kind === "runtime" &&
    !r.phaseStatus &&
    allRows.some(
      (candidate, candidateIndex) =>
        candidateIndex > rowIndex &&
        candidate.kind === "reply" &&
        candidate.stage === r.stage &&
        (!r.model || candidate.model === r.model),
    );

  if (r.kind === "runtime") {
    const phaseStatus = r.phaseStatus || (legacyCompleted ? "completed" : "running");
    const statusLabel =
      phaseStatus === "failed"
        ? "异常"
        : phaseStatus === "stopped"
          ? "已停止"
          : phaseStatus === "interrupted"
            ? "已中断"
            : phaseStatus === "completed"
              ? "已完成"
              : "进行中";
    let displayText =
      phaseStatus === "interrupted"
        ? "未收到完整回复，未自动重发。"
        : legacyCompleted
          ? r.text.replace(/正在(起草|评审|定稿|回复)/, "已完成")
          : r.text;
    if (
      !team &&
      (r.phaseStatus === "completed" || r.phaseStatus === "stopped") &&
      displayText.endsWith(" " + statusLabel)
    ) {
      displayText = displayText.slice(0, -statusLabel.length - 1);
    }
    return (
      <div className={`runtime-row phase-${phaseStatus}`}>
        <div role="status" aria-live="polite">
          <span>{statusLabel}</span> {displayText}
          {r.elapsed ? <small> · {(r.elapsed / 1000).toFixed(1)} 秒</small> : null}
        </div>
        {phaseStatus === "interrupted" && r.id && <InterruptedOutput roomId={threadId} id={r.id} />}
      </div>
    );
  }

  const speaker = r.extra ?? (r.model && slots[r.model as Seat]);
  if (speaker) {
    const expandKey = r.id || `${threadId}:${rowIndex}`;
    return (
      <article className={`agent-reply${r.stage === "定稿" ? " final-reply" : ""}`} style={mark(withPref(speaker))}>
        <Portrait route={withPref(speaker)} size={46} />
        <div>
          <details
            className="agent-reply-details"
            open={expanded}
            onToggle={(event) => onToggleExpand(expandKey, (event.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>
              <b>{titleOf(speaker)}</b> {r.stage && <em>{r.stage}</em>}{" "}
              <small title={describeRoute(speaker)}>
                {describeRoute(speaker)} · {((r.elapsed || 0) / 1000).toFixed(1)} s{" "}
                {r.usage ? " · " + r.usage + " tokens" : ""}
              </small>
              <span className="reply-toggle-label" aria-hidden="true">
                <span className="reply-toggle-collapsed">展开答复</span>
                <span className="reply-toggle-expanded">收起答复</span>
              </span>
            </summary>
            <MarkdownBody components={{ img: () => null }}>{r.text}</MarkdownBody>
            <div className="solo-row-actions">
              <button className="copy" onClick={() => onCopy(r.text, rowIndex)}>
                <Copy />
                {copied === rowIndex ? "已复制" : "复制整条回复"}
              </button>
              {!team && !busy && rowIndex === totalRows - 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const prevUser = [...allRows.slice(0, rowIndex)]
                      .reverse()
                      .find((item) => item.kind === "user" || (!item.model && !item.extra && item.kind !== "runtime"));
                    if (prevUser?.text) onRegenerate(prevUser.text);
                  }}
                >
                  <ArrowsClockwise size={13} /> 重新生成
                </button>
              )}
              {!team && canSwitchModel && (
                <button
                  type="button"
                  title="携带当前对话历史新建会话并切换模型"
                  onClick={() => onSwitchModel(speaker)}
                >
                  <ArrowsLeftRight size={13} /> 换模型续聊
                </button>
              )}
            </div>
          </details>
        </div>
      </article>
    );
  }

  if (r.imageIds?.length) {
    return (
      <div className="mine image-message">
        <PictureStrip ids={r.imageIds} />
        <MarkdownBody className="rendered-markdown">{r.text}</MarkdownBody>
      </div>
    );
  }

  return (
    <div className="mine-wrap">
      <MarkdownBody className="mine rendered-markdown">{r.text}</MarkdownBody>
      <div className="solo-row-actions">
        <button type="button" onClick={() => onCopy(r.text, rowIndex)}>
          <Copy size={12} /> {copied === rowIndex ? "已复制" : "复制"}
        </button>
        {!busy && (
          <button type="button" onClick={() => onEditResend(r.text)}>
            编辑重发
          </button>
        )}
      </div>
    </div>
  );
});
