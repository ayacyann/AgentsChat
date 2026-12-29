export type MonitorOptions = {
  interval: number;
  remind: number;
  stream: boolean;
  /** Check pending decisions on this cadence. Zero disables automatic reviews. */
  report?: number;
};
export const defaults: MonitorOptions = {
  interval: 10,
  remind: 360,
  stream: true,
};
export const monitorKey = "agentschat.monitor.1";
export function validMonitor(v: MonitorOptions) {
  return (
    !!v &&
    Number.isInteger(v.interval) &&
    v.interval >= 1 &&
    v.interval <= 300 &&
    Number.isInteger(v.remind) &&
    v.remind >= 0 &&
    v.remind <= 86400 &&
    typeof v.stream === "boolean" &&
    (v.report === undefined ||
      (Number.isInteger(v.report) && (v.report === 0 || (v.report >= 30 && v.report <= 1800))))
  );
}
export function loadMonitor() {
  try {
    const next = JSON.parse(localStorage.getItem(monitorKey) || "null");
    if (validMonitor(next)) return next as MonitorOptions;
  } catch {}
  return defaults;
}

export type Frame = {
  slot: number;
  revision: number;
  round: number;
  mode: "opening" | "cli" | "http" | "finished";
  started: number;
  checked: number;
  checks: number;
  activity: number;
  outputAt: number;
  chars: number;
  steps: [number, string][];
  text: string;
  summary: string;
  clipped: boolean;
  progress?: {
    phase: "extract" | "reduce" | "merge" | "reuse";
    index: number;
    total: number;
    level: number;
    since: number;
    settled?: boolean;
  };
};

export function progressText(frame: Frame) {
  const p = frame.progress;
  if (!p || frame.mode === "finished") return "";
  if (p.settled) return p.phase === "reduce"
    ? '合并第 ' + p.level + ' 层 · 已核对 ' + p.index + '/' + p.total + ' 组'
    : '已核对 ' + p.index + '/' + p.total + ' 段';
  switch (p.phase) {
    case "extract": return `正在提取第 ${p.index}/${p.total} 段`;
    case "reduce": return `正在合并第 ${p.level} 层 · ${p.index}/${p.total} 组`;
    case "merge": return `${p.total} 段已核对，正在汇总`;
    case "reuse": return "正在复用已核对的分段记录重新汇总";
  }
}

export function pulse(frame: Frame, now: number, options: MonitorOptions) {
  const { mode, checked, outputAt, started } = frame;
  const active = mode !== "finished";
  if (active && frame.progress?.settled) {
    return { active, lagging: false, quiet: 0, remind: false, label: "等待下一步" };
  }
  const since = frame.progress?.since || started;
  const lagging =
    active && now - (checked || since) > options.interval * 1000 + 2500;
  const last = frame.progress ? frame.activity || since : outputAt || started;
  const quiet = Math.max(0, Math.floor((now - last) / 1000));
  const remind = active && !!options.remind && quiet >= options.remind;
  const label = lagging
    ? "待确认运行状态"
    : {
        opening: "正在核对通道",
        cli: checked ? "客户端进程运行中" : "正在启动客户端",
        http: outputAt ? "正在接收直连回复" : "等待直连回复",
        finished: "请求已结束",
      }[mode];
  return { active, lagging, quiet, remind, label };
}

const fields: Record<string, string> = {
  summary: "工作摘要",
  title: "任务",
  goal: "目标",
  why: "分工依据",
  accept: "验收要求",
  path: "文件",
  content: "正文",
  replace: "替换内容",
  find: "定位原文",
  tasks: "任务",
  steps: "步骤",
  artifacts: "产物",
  files: "文件",
  changes: "变更",
  tests: "检查",
  status: "状态",
};
function structuredPreview(value: unknown, label: string): string[] {
  if (value == null || value === "") return [];
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((entry, index) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        if (label === "文件" && typeof (entry as Record<string, unknown>).path === "string") {
          const item = entry as Record<string, unknown>;
          const path = String(item.path);
          const content = item.content == null ? "" : String(item.content);
          return `【文件】${path}\n\n【正文】\n${content}`;
        }
        const fields = Object.entries(entry as Record<string, unknown>)
          .filter(([, field]) => field != null && field !== "")
          .slice(0, 6)
          .map(([key, field]) => `${key}：${Array.isArray(field) ? field.map(String).join("、") : String(field)}`)
          .join(" · ");
        return `${label} ${index + 1}：${fields}`;
      }
      return `${label} ${index + 1}：${String(entry)}`;
    });
  }
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .slice(0, 10)
      .flatMap(([key, entry]) => structuredPreview(entry, key));
  }
  return [`【${label}】${String(value)}`];
}
// Show a partially received workflow JSON object as readable fields. Capture
// complete string tokens (including escapes) to avoid parsing keys inside code.
// This view is never used to validate or apply a model proposal.
export function projectPreview(text: string) {
  const cleaned = text.trimStart().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  if (!cleaned.startsWith("{"))
    return text;
  if (cleaned.endsWith("}")) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      const rows = Object.entries(parsed)
        .filter(([key, value]) => key in fields && value != null && value !== "")
        .flatMap(([key, value]) => structuredPreview(value, fields[key]));
      if (rows.length) return rows.join("\n\n");
    } catch {
      // Continue with the streaming token view below for incomplete JSON.
    }
  }
  const chunks: string[] = [];
  const strings = /"((?:[^"\\]|\\.)*)("|\\?$)/gs;
  let token: RegExpExecArray | null;
  let key = "";
  while ((token = strings.exec(text))) {
    const tail = text.slice(strings.lastIndex);
    if (token[2] === '"' && /^\s*:/.test(tail)) {
      key = Object.prototype.hasOwnProperty.call(fields, token[1])
        ? token[1]
        : "";
    } else if (key) {
      let value: string;
      try {
        value = JSON.parse(
          '"' + token[1].replace(/\\u[0-9a-f]{0,3}$/i, "") + '"',
        );
      } catch {
        value = token[1];
      }
      if (value)
        chunks.push(
          "【" +
            fields[key] +
            "】" +
            (["content", "replace", "find"].includes(key) ? "\n" : "") +
            value,
        );
      key = "";
    }
  }
  if (text.includes("… 中间部分已省略 …")) {
    return (
      (chunks[0] || "") +
      "\n… 中间部分已省略 …\n" +
      text.split("… 中间部分已省略 …").pop()!.replace(/\\n/g, "\n")
    );
  }
  return (
    chunks.join("\n\n") ||
    (text.includes("已隐藏可能的凭据")
      ? "[已隐藏可能的凭据]"
      : "正在接收任务数据…")
  );
}
