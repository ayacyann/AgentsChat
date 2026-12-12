import { memo, useMemo } from "react";
import { DeferredRows } from "./ui/DeferredRows";

const diffLineKind = (line: string) => {
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+++") || line.startsWith("---")) return "header";
  if (line.startsWith("+")) return "addition";
  if (line.startsWith("-")) return "deletion";
  if (line.startsWith("diff ") || line.startsWith("index ")) return "meta";
  return "context";
};

// Keep offscreen text selectable without creating one styled element per line.
// Typing a commit message must not split or re-render a multi-megabyte diff.
export const GitDiffLines = memo(function GitDiffLines({ text, workspace = false }: {
  text: string; workspace?: boolean;
}) {
  const lines = useMemo(() => text.split("\n"), [text]);
  return <DeferredRows items={lines} batchSize={Math.max(80, Math.ceil(lines.length / 512))}
    estimatedHeight={15} scrollParent=".workspace-diff pre, .git-source-sidebar-diff-content, .git-diff-view"
    preview={batch => batch.join("\n")}>
    {(line, index) => {
      const kind = diffLineKind(line);
      if (!workspace) return <code className={kind} key={index}>{line || " "}</code>;
      const tone = kind === "addition" ? "added" : kind === "deletion" ? "removed" : undefined;
      return <span key={index} data-line={tone}>{line || "\u00a0"}</span>;
    }}
  </DeferredRows>;
});
