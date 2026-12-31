import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Job } from "./projects/schema";
import { projectPreview } from "./monitorState";
import "./interrupted-output.css";

type Scope = { projectId: string; roomId: string; id: string };
type Entry = {
  slot: number; taskId: string; round: number; chars: number; clipped: boolean;
  text?: string; summary?: string;
};

// The host only sends the requested body on expansion. Neither the index nor
// the body goes into a chat row, a project View, session storage or an outbox.
function useOutput(scope: Scope, slot?: number) {
  const { projectId, roomId, id } = scope;
  const [items, setItems] = useState<Entry[] | null>();
  useEffect(() => {
    let disposed = false;
    void invoke<Entry[]>("read_interrupted_output", { scope: { projectId, roomId, id }, slot })
      .then(value => { if (!disposed) setItems(Array.isArray(value) ? value : []); })
      .catch(() => { if (!disposed) setItems(null); });
    return () => { disposed = true; };
  }, [projectId, roomId, id, slot]);
  return items;
}

function CopyExcerpt({ text, summary, titleId }: { text: string; summary?: string; titleId: string }) {
  const [feedback, setFeedback] = useState("");
  const attempt = useRef(0);
  const reset = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    attempt.current++;
    window.clearTimeout(reset.current);
  }, []);

  async function copy() {
    const current = ++attempt.current;
    window.clearTimeout(reset.current);
    setFeedback("复制中…");
    const value = summary && text ? `公开摘要\n${summary}\n\n正文\n${text}` : summary || text;
    let result = "已复制";
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      result = "复制失败";
    }
    if (current !== attempt.current) return;
    setFeedback(result);
    reset.current = window.setTimeout(() => setFeedback(""), 2500);
  }

  return <div className="interrupted-copy">
    <button type="button" aria-describedby={titleId} onClick={copy}>复制片段</button>
    <div role="status">{feedback}</div>
  </div>;
}

function OutputText({ scope, entry, titleId }: { scope: Scope; entry: Entry; titleId: string }) {
  const items = useOutput(scope, entry.slot);
  const [original, showOriginal] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const saved = items?.find(i => i.slot === entry.slot && i.taskId === entry.taskId && i.round === entry.round);
  const text = saved?.text || "";
  const formatted = useMemo(() => scope.projectId && text ? projectPreview(text) : text, [scope.projectId, text]);
  const readable = formatted && formatted !== text && formatted !== "正在接收任务数据…";
  const displayed = readable && !original ? formatted : text;

  // Reveal the newly loaded card once, only while its disclosure still has focus.
  useLayoutEffect(() => {
    const card = body.current?.closest("details");
    const pane = card?.closest(".feed, .project-scroll");
    if (!card?.open || !pane || card.querySelector("summary") !== document.activeElement) return;
    const bounds = pane.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    if (rect.top <= bounds.top || rect.top >= bounds.bottom || rect.bottom <= bounds.bottom) return;
    pane.scrollBy({ top: Math.min(rect.top - bounds.top, rect.bottom - bounds.bottom + 6), behavior: "instant" });
  }, [saved]);

  if (items === undefined) return <p className="caption">正在读取本机片段…</p>;
  if (!saved) return <p className="caption">本机片段暂时不可用。</p>;
  return <div className="interrupted-body" ref={body}>
    <div className="interrupted-note">
      <div>仅供查看，未作为最终答复{scope.projectId ? "或验收依据" : ""}。</div>
      {readable && <button type="button" aria-describedby={titleId} onClick={() => showOriginal(!original)}>
        {original ? "查看整理后的片段" : "查看原始片段"}
      </button>}
      {(displayed || saved.summary) && <CopyExcerpt key={original ? "raw" : "preview"}
        text={displayed} summary={saved.summary} titleId={titleId} />}
    </div>
    <div className="interrupted-scroll" tabIndex={0} role="region" aria-labelledby={titleId}>
      {!!saved.summary && <div className="interrupted-summary"><b>公开摘要</b>{saved.summary}</div>}
      {!!text && <div className="interrupted-text">{displayed}</div>}
    </div>
  </div>;
}

function Excerpt({ scope, entry, label }: { scope: Scope; entry: Entry; label: string }) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  return <details className="interrupted-excerpt" data-slot={entry.slot}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <strong id={titleId}>{label}</strong>
      <small>{entry.round > 1 && "第 " + entry.round + " 次请求 · "}{entry.chars.toLocaleString()} 字{entry.clipped && " · 仅保留节选"}</small>
    </summary>
    {open && <OutputText scope={scope} entry={entry} titleId={titleId} />}
  </details>;
}

function OutputIndex({ scope, job }: { scope: Scope; job?: Job }) {
  const entries = useOutput(scope);
  if (entries === null) return <p className="caption">无法读取本机中断输出记录。</p>;
  if (!entries?.length) return null;
  const excerpts = entries.map(entry => {
    const cell = job?.view.cells[entry.slot - 1];
    if (entry.slot && (!cell || !entry.taskId || cell.taskId !== entry.taskId)) return null;
    const label = !job ? "查看退出前的实时输出 · 未完成"
      : cell ? `任务 #${entry.slot}　${cell.title}` : "主控规划";
    return <Excerpt key={entry.slot} scope={scope} entry={entry} label={label} />;
  });
  if (!excerpts.some(Boolean)) return null;
  return <section className="interrupted-outputs" aria-label="退出前的实时输出">
    {job && <div className="interrupted-heading">退出前的实时输出 · 已中断，未完成</div>}
    {excerpts}
  </section>;
}

// Re-key the entire read when navigating, even if the same row or task index
// is reused. A slow response cannot flash a previous room's text.
export const InterruptedOutput = memo(function InterruptedOutput({ roomId, projectId = "", id, job }: {
  roomId?: string; projectId?: string; id?: string; job?: Job;
}) {
  if (!isTauri() || !roomId || !id) return null;
  if (job && (job.view.status !== "interrupted" || !projectId ||
      job.view.roomId !== roomId || job.view.projectId !== projectId || job.view.id !== id)) return null;
  const scope = { projectId, roomId, id };
  return <OutputIndex key={JSON.stringify(scope)} scope={scope} job={job} />;
});
