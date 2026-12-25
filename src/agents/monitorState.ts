export type MonitorOptions = {
  interval: number;
  remind: number;
  stream: boolean;
  /** Seconds between public member progress reports to the lead. 0 disables. */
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
      (Number.isInteger(v.report) && v.report >= 0 && v.report <= 1800))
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
};

export function pulse(frame: Frame, now: number, options: MonitorOptions) {
  const { mode, checked, outputAt, started } = frame;
  const active = mode !== "finished";
  const lagging =
    active && now - (checked || started) > options.interval * 1000 + 2500;
  const quiet = Math.max(0, Math.floor((now - (outputAt || started)) / 1000));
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
};
// Show a partially received workflow JSON object as readable fields. Capture
// complete string tokens (including escapes) to avoid parsing keys inside code.
// This view is never used to validate or apply a model proposal.
export function projectPreview(text: string) {
  if (
    !text
      .trimStart()
      .replace(/^```(?:json)?\s*/i, "")
      .startsWith("{")
  )
    return text;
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
