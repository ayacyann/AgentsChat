export type DiffLine = {
  kind: "context" | "del" | "add";
  text: string;
  oldLine?: number;
  newLine?: number;
};

export type DiffHunk =
  | { kind: "lines"; lines: DiffLine[] }
  | { kind: "gap"; count: number; lines: DiffLine[]; startOld?: number; startNew?: number };

export type SplitRow = {
  left?: DiffLine;
  right?: DiffLine;
};

const MAX_LCS_CELLS = 240_000;

/**
 * Line-level diff using trimmed prefix/suffix + LCS DP (with bounded fallback
 * to single hunk replacement on very large files so the UI never freezes).
 */
export function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const before = beforeText === "" ? [] : beforeText.split("\n");
  const after = afterText === "" ? [] : afterText.split("\n");

  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start++;
  }
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }

  const lines: DiffLine[] = [];
  for (let i = 0; i < start; i++) {
    lines.push({ kind: "context", text: before[i], oldLine: i + 1, newLine: i + 1 });
  }

  const midA = before.slice(start, endBefore);
  const midB = after.slice(start, endAfter);

  if (midA.length === 0) {
    for (let j = 0; j < midB.length; j++) {
      lines.push({ kind: "add", text: midB[j], newLine: start + j + 1 });
    }
  } else if (midB.length === 0) {
    for (let i = 0; i < midA.length; i++) {
      lines.push({ kind: "del", text: midA[i], oldLine: start + i + 1 });
    }
  } else if (midA.length * midB.length <= MAX_LCS_CELLS) {
    const m = midA.length;
    const n = midB.length;
    const stride = n + 1;
    const dp = new Uint32Array((m + 1) * stride);
    for (let i = m - 1; i >= 0; i--) {
      const row = i * stride;
      const nextRow = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[row + j] = dp[nextRow + j + 1] + 1;
        } else {
          const down = dp[nextRow + j];
          const right = dp[row + j + 1];
          dp[row + j] = down >= right ? down : right;
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        lines.push({ kind: "context", text: midA[i], oldLine: start + i + 1, newLine: start + j + 1 });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
        lines.push({ kind: "del", text: midA[i], oldLine: start + i + 1 });
        i++;
      } else {
        lines.push({ kind: "add", text: midB[j], newLine: start + j + 1 });
        j++;
      }
    }
    while (i < m) {
      lines.push({ kind: "del", text: midA[i], oldLine: start + i + 1 });
      i++;
    }
    while (j < n) {
      lines.push({ kind: "add", text: midB[j], newLine: start + j + 1 });
      j++;
    }
  } else {
    for (let i = 0; i < midA.length; i++) {
      lines.push({ kind: "del", text: midA[i], oldLine: start + i + 1 });
    }
    for (let j = 0; j < midB.length; j++) {
      lines.push({ kind: "add", text: midB[j], newLine: start + j + 1 });
    }
  }

  const tailCount = before.length - endBefore;
  for (let k = 0; k < tailCount; k++) {
    lines.push({
      kind: "context",
      text: before[endBefore + k],
      oldLine: endBefore + k + 1,
      newLine: endAfter + k + 1,
    });
  }
  return lines;
}

export function groupDiffHunks(lines: readonly DiffLine[], contextLines = 3): DiffHunk[] {
  const changed: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind !== "context") changed.push(i);
  }
  if (!changed.length) {
    return lines.length ? [{ kind: "lines", lines: [...lines] }] : [];
  }

  const ranges: [number, number][] = [];
  for (const idx of changed) {
    const lo = Math.max(0, idx - contextLines);
    const hi = Math.min(lines.length - 1, idx + contextLines);
    const prev = ranges[ranges.length - 1];
    if (prev && lo <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], hi);
    } else {
      ranges.push([lo, hi]);
    }
  }

  const hunks: DiffHunk[] = [];
  let cursor = 0;
  for (const [lo, hi] of ranges) {
    if (lo > cursor) {
      const gapLines = lines.slice(cursor, lo);
      hunks.push({
        kind: "gap",
        count: gapLines.length,
        lines: gapLines,
        startOld: gapLines[0]?.oldLine,
        startNew: gapLines[0]?.newLine,
      });
    }
    hunks.push({ kind: "lines", lines: lines.slice(lo, hi + 1) });
    cursor = hi + 1;
  }
  if (cursor < lines.length) {
    const gapLines = lines.slice(cursor);
    hunks.push({
      kind: "gap",
      count: gapLines.length,
      lines: gapLines,
      startOld: gapLines[0]?.oldLine,
      startNew: gapLines[0]?.newLine,
    });
  }
  return hunks;
}

export function toSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === "context") {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === "del") dels.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k++) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}
