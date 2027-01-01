import { useMemo, useState } from "react";
import { CaretLeft, CaretRight, Copy, Check, Rows, Columns } from "@phosphor-icons/react";
import { Sheet } from "./Theme";
import { computeLineDiff, groupDiffHunks, toSplitRows, type DiffLine } from "./lineDiff";
import type { Diff } from "./schema";
import "./diff-panel.css";

export type DiffFileEntry = {
  path: string;
  nature: string;
  bytes: number;
};

function renderUnifiedBlock(lines: DiffLine[], keyPrefix: string, binary?: boolean) {
  const out: JSX.Element[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === "context") {
      const start = i;
      while (i < lines.length && lines[i].kind === "context") i++;
      const block = lines.slice(start, i);
      out.push(
        <div className="diff-block diff-block-context" key={`${keyPrefix}-ctx-${start}`}>
          <span className="diff-gutter" aria-hidden="true">
            {block.map((item, k) => (
              <span key={k}>{item.oldLine ?? ""}</span>
            ))}
          </span>
          <span className="diff-gutter" aria-hidden="true">
            {block.map((item, k) => (
              <span key={k}>{item.newLine ?? ""}</span>
            ))}
          </span>
          <pre>{block.map((item) => item.text).join("\n")}</pre>
        </div>,
      );
      continue;
    }
    const kind = line.kind;
    const start = i;
    while (i < lines.length && lines[i].kind === kind) i++;
    const block = lines.slice(start, i);
    const prefix = kind === "del" ? "− " : binary ? "" : "+ ";
    out.push(
      <div className={`diff-block diff-block-${kind}`} key={`${keyPrefix}-${kind}-${start}`}>
        <span className="diff-gutter" aria-hidden="true">
          {block.map((item, k) => (
            <span key={k}>{kind === "del" ? (item.oldLine ?? "") : ""}</span>
          ))}
        </span>
        <span className="diff-gutter" aria-hidden="true">
          {block.map((item, k) => (
            <span key={k}>{kind === "add" ? (item.newLine ?? "") : ""}</span>
          ))}
        </span>
        <pre className={kind === "del" ? "deleted" : "added"}>
          {block.map((item) => prefix + item.text).join("\n")}
        </pre>
      </div>,
    );
  }
  return out;
}

export function DiffPanel({
  data,
  close,
  nature,
  applied,
  state,
  files = [],
  onSelectFile,
}: {
  data: Diff;
  close: () => void;
  nature?: string;
  applied?: boolean;
  state?: string;
  files?: DiffFileEntry[];
  onSelectFile?: (path: string) => void;
}) {
  const [whole, setWhole] = useState(false);
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const [expandedGaps, setExpandedGaps] = useState<Set<number>>(() => new Set());
  const [copiedPath, setCopiedPath] = useState(false);

  const lines = useMemo(() => computeLineDiff(data.before, data.after), [data.before, data.after]);
  const hunks = useMemo(() => groupDiffHunks(lines, 3), [lines]);
  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const line of lines) {
      if (line.kind === "add") added++;
      else if (line.kind === "del") removed++;
    }
    return { added, removed };
  }, [lines]);

  const currentIdx = files.findIndex((file) => file.path === data.path);
  const canNav = !!onSelectFile && files.length > 1 && currentIdx >= 0;
  const full = whole || !data.before;

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(data.path);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1400);
    } catch {
      setCopiedPath(false);
    }
  };

  return (
    <Sheet
      wide
      title={data.path}
      hint={
        data.binary
          ? "幻灯片 • 页面内容预览"
          : data.before
            ? `原始内容和候选版本 · 新增 ${stats.added} 行 · 删除 ${stats.removed} 行`
            : `新增文件 · 共 ${stats.added} 行`
      }
      onClose={close}
      footer={
        <>
          {canNav && (
            <div className="diff-nav-group">
              <button
                type="button"
                className="soft"
                disabled={currentIdx <= 0}
                onClick={() => onSelectFile?.(files[currentIdx - 1].path)}
              >
                <CaretLeft size={14} /> 上一个文件
              </button>
              <small>
                {currentIdx + 1} / {files.length}
              </small>
              <button
                type="button"
                className="soft"
                disabled={currentIdx >= files.length - 1}
                onClick={() => onSelectFile?.(files[currentIdx + 1].path)}
              >
                下一个文件 <CaretRight size={14} />
              </button>
            </div>
          )}
          {!!data.before && !data.binary && (
            <button
              type="button"
              className="soft"
              onClick={() => setMode((m) => (m === "unified" ? "split" : "unified"))}
            >
              {mode === "unified" ? <Columns size={14} /> : <Rows size={14} />}
              {mode === "unified" ? "并排对比" : "统一视图"}
            </button>
          )}
          {!!data.before && (
            <button type="button" className="soft" onClick={() => setWhole(!whole)}>
              {whole ? "只看变更范围" : "显示完整文件"}
            </button>
          )}
          <button type="button" className="strong" onClick={close}>
            返回
          </button>
        </>
      }
    >
      <div className="diff-meta" role="status">
        <span className={applied ? "diff-state applied" : "diff-state candidate"}>
          {state || (applied ? "已应用" : "候选 · 尚未应用")}
        </span>
        <span>
          {nature === "add" ? "新增文件" : nature === "delete" ? "删除文件" : "原始快照与候选"} · 不含当前磁盘内容
        </span>
        <div className="diff-meta-tools">
          {canNav && (
            <select
              aria-label="切换改动文件"
              value={data.path}
              onChange={(e) => onSelectFile?.(e.target.value)}
            >
              {files.map((file) => (
                <option key={file.path} value={file.path}>
                  {file.nature === "add" ? "+ " : file.nature === "delete" ? "− " : "M "}
                  {file.path}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="soft compact-copy" onClick={() => void copyPath()}>
            {copiedPath ? <Check size={13} /> : <Copy size={13} />}
            {copiedPath ? "已复制" : "复制路径"}
          </button>
        </div>
      </div>

      <div className={`diff-view${mode === "split" ? " diff-split" : ""}`}>
        {full ? (
          mode === "split" ? (
            <div className="diff-split-grid">
              {toSplitRows(lines).map((row, idx) => (
                <div className="diff-split-row" key={idx}>
                  <div className={`diff-split-cell ${row.left ? `diff-split-${row.left.kind}` : "diff-split-empty"}`}>
                    <span className="diff-ln">{row.left?.oldLine ?? ""}</span>
                    <code>{row.left ? (row.left.kind === "del" ? "− " : "  ") + row.left.text : ""}</code>
                  </div>
                  <div className={`diff-split-cell ${row.right ? `diff-split-${row.right.kind}` : "diff-split-empty"}`}>
                    <span className="diff-ln">{row.right?.newLine ?? ""}</span>
                    <code>{row.right ? (row.right.kind === "add" ? "+ " : "  ") + row.right.text : ""}</code>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            renderUnifiedBlock(lines, "full", data.binary)
          )
        ) : (
          hunks.map((hunk, hunkIdx) => {
            if (hunk.kind === "gap" && !expandedGaps.has(hunkIdx)) {
              return (
                <button
                  type="button"
                  key={`gap-${hunkIdx}`}
                  className="diff-gap-toggle"
                  onClick={() =>
                    setExpandedGaps((prev) => {
                      const next = new Set(prev);
                      next.add(hunkIdx);
                      return next;
                    })
                  }
                >
                  ⋯ 展开 {hunk.count} 行未改动内容
                </button>
              );
            }
            if (mode === "split") {
              return (
                <div className="diff-split-grid" key={`hunk-${hunkIdx}`}>
                  {toSplitRows(hunk.lines).map((row, idx) => (
                    <div className="diff-split-row" key={idx}>
                      <div className={`diff-split-cell ${row.left ? `diff-split-${row.left.kind}` : "diff-split-empty"}`}>
                        <span className="diff-ln">{row.left?.oldLine ?? ""}</span>
                        <code>{row.left ? (row.left.kind === "del" ? "− " : "  ") + row.left.text : ""}</code>
                      </div>
                      <div className={`diff-split-cell ${row.right ? `diff-split-${row.right.kind}` : "diff-split-empty"}`}>
                        <span className="diff-ln">{row.right?.newLine ?? ""}</span>
                        <code>{row.right ? (row.right.kind === "add" ? "+ " : "  ") + row.right.text : ""}</code>
                      </div>
                    </div>
                  ))}
                </div>
              );
            }
            return renderUnifiedBlock(hunk.lines, `h-${hunkIdx}`, data.binary);
          })
        )}
      </div>
    </Sheet>
  );
}
