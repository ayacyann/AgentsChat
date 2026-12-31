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

export type RecoveryGuidanceLevel = "info" | "warning" | "error";

export type RecoveryGuidanceInput = {
  status?: string | null;
  reason?: string | null;
  interruptedChars?: number | null;
  chars?: number | null;
  retryable?: boolean | null;
  quietSeconds?: number | null;
  quiet?: number | null;
  lagging?: boolean | null;
  remind?: boolean | null;
  clipped?: boolean | null;
  writeDuringRun?: boolean | null;
  previewWritten?: boolean | null;
  deliveryPending?: boolean | null;
  receiptUnknown?: boolean | null;
  resetAt?: string | number | null;
  handler?: string | null;
  unblockCondition?: string | null;
  mode?: Frame["mode"] | string | null;
};

export type RecoveryGuidance = {
  level: RecoveryGuidanceLevel;
  headline: string;
  actionLabel: string;
  detail: string;
};

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function formatQuietDuration(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "";
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}

function formatQuotaReset(resetAt: unknown): string {
  if (typeof resetAt === "number" && Number.isFinite(resetAt) && resetAt > 0) {
    const date = new Date(resetAt);
    if (!Number.isNaN(date.getTime())) return `预计重置时间 ${date.toISOString()}`;
  }
  if (typeof resetAt === "string") {
    const trimmed = resetAt.trim();
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) {
        const date = new Date(parsed);
        if (!Number.isNaN(date.getTime())) return `预计重置时间 ${date.toISOString()}`;
      }
    }
  }
  return "重置时间未知";
}

function describeRecoveryReason(reason: string): string {
  if (!reason) return "";
  switch (reason.toLowerCase()) {
    case "timeout": return "请求超时";
    case "heartbeat_lag":
    case "lagging": return "心跳回报滞后";
    case "network":
    case "disconnect":
    case "offline": return "网络连接中断";
    case "rate_limit":
    case "ratelimit":
    case "429": return "触发接口限流";
    case "quota":
    case "quota_exceeded": return "通道额度不足";
    case "process_exit": return "客户端进程退出";
    case "delivery_unknown": return "投递回执不明";
    case "cancelled":
    case "aborted": return "已手动停止";
    default: return reason;
  }
}

export function buildRecoveryGuidance(
  input?: RecoveryGuidanceInput | null,
): RecoveryGuidance {
  const raw: RecoveryGuidanceInput =
    input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const rawStatus = typeof raw.status === "string" ? raw.status.trim() : "";
  const normalizedStatus = rawStatus.toLowerCase();
  const rawReason = typeof raw.reason === "string" ? raw.reason.trim() : "";
  const normalizedReason = rawReason.toLowerCase();
  const reasonLabel = describeRecoveryReason(rawReason);
  const reasonSuffix = reasonLabel ? `（原因：${reasonLabel}）` : "";
  const chars = nonNegativeInt(raw.interruptedChars) ?? nonNegativeInt(raw.chars);
  const quietText = formatQuietDuration(
    nonNegativeInt(raw.quietSeconds) ?? nonNegativeInt(raw.quiet),
  );
  const quietSuffix = quietText ? `，已静默 ${quietText}` : "";
  const retryable = typeof raw.retryable === "boolean" ? raw.retryable : undefined;
  const writeRisk = raw.writeDuringRun === true || raw.previewWritten === true;
  const deliveryUnknown =
    raw.deliveryPending === true ||
    raw.receiptUnknown === true ||
    normalizedReason === "delivery_unknown";

  const baseStatus = ["running", "working", "active"].includes(normalizedStatus)
    ? raw.lagging === true
      ? "lagging"
      : raw.remind === true
        ? "quiet"
        : normalizedStatus
    : normalizedStatus;
  const status =
    baseStatus ||
    (deliveryUnknown
      ? "pending_delivery"
      : raw.lagging === true
        ? "lagging"
        : raw.remind === true
          ? "quiet"
          : "");

  if (!status || ["unknown", "unsynced", "disconnected", "offline"].includes(status)) {
    return {
      level: "warning",
      headline: "状态未同步",
      actionLabel: "刷新状态",
      detail: reasonLabel
        ? `尚未同步到最新运行状态（${reasonLabel}），请先刷新状态确认当前进度，系统不会在状态不明时自动重发请求。`
        : "尚未同步到最新运行状态或连接已断开，请先刷新状态确认当前进度，系统不会在状态不明时自动重发请求。",
    };
  }

  if (["pending_delivery", "pendingdelivery", "delivery_pending", "delivery_unknown"].includes(status)) {
    return {
      level: "warning",
      headline: "投递回执待核对",
      actionLabel: "核对投递状态",
      detail: `外发请求回执尚未确认${reasonSuffix}，已保持锁定且严禁自动重发；请先检查日志或供应商记录，确认未重复执行后再由人工裁决。`,
    };
  }

  if (["interrupted", "aborted", "cancelled"].includes(status)) {
    const isTimeout =
      normalizedReason === "timeout" ||
      normalizedReason.includes("timeout") ||
      rawReason.includes("超时");
    if (writeRisk) {
      return {
        level: "error",
        headline: "写盘阶段中断，需人工核对",
        actionLabel: "核对文件改动",
        detail: `中断前可能已发生文件写入或预览落盘${reasonSuffix}；请先核对磁盘改动、工作树及残留进程，确认现场后再决定后续操作，系统不会自动重发。`,
      };
    }
    if (deliveryUnknown) {
      return {
        level: "warning",
        headline: "投递回执待核对",
        actionLabel: "核对投递状态",
        detail: "中断前无法确认远端是否已受理该请求，已禁止自动重发；请先核对执行日志或供应商记录后再由人工裁决。",
      };
    }
    if (retryable === false) {
      return {
        level: "error",
        headline: isTimeout ? "请求超时中断" : "执行已中断",
        actionLabel: "检查日志",
        detail:
          chars && chars > 0
            ? `任务已中断${reasonSuffix}，中断前已保留 ${chars} 字只读片段（不作为最终答复或验收依据），且当前不可直接重试，请先检查日志并核对现场。`
            : `任务已中断${reasonSuffix}，且当前不可直接重试；系统不会自动重发，请先检查日志并排查通道、权限或运行环境问题。`,
      };
    }
    if (retryable === true) {
      if (chars && chars > 0) {
        return {
          level: "warning",
          headline: isTimeout ? "请求超时中断（已保留片段）" : "执行已中断（已保留片段）",
          actionLabel: "查看片段并重试",
          detail: `任务已中断${reasonSuffix}，已留存 ${chars} 字只读片段（不作为最终答复或验收依据）；请先核对片段与现场状态，再手动续办或重新尝试。`,
        };
      }
      return {
        level: "warning",
        headline: isTimeout ? "请求超时中断" : "执行已中断",
        actionLabel: "重新尝试",
        detail: isTimeout
          ? "请求因超时中断且未收到有效输出，系统不会自动重发；核对原请求回执与通道状态后可手动重新尝试。"
          : `任务已中断且未收到有效输出${reasonSuffix}，系统不会自动重发；确认现场无异常后可手动重新尝试。`,
      };
    }
    return {
      level: "warning",
      headline: isTimeout ? "请求超时中断" : "执行已中断",
      actionLabel: chars && chars > 0 ? "查看中断片段" : "核对后恢复",
      detail:
        chars && chars > 0
          ? `任务已中断${reasonSuffix}，已留存 ${chars} 字只读片段（不作为最终答复或验收依据），系统不会自动重发；请先核对片段、工作树与残留进程后再手动恢复。`
          : `任务已中断${reasonSuffix}，系统不会自动重发或自动续跑；请先检查日志与现场状态，再决定手动恢复或重跑。`,
    };
  }

  if (status === "stalled") {
    if (retryable === false) {
      return {
        level: "error",
        headline: "运行已停滞",
        actionLabel: "检查日志",
        detail: `任务运行已停滞${reasonSuffix}${quietSuffix}，且不可直接重试；系统不会自动强杀或重发，请先检查日志并排查进程与通道状态。`,
      };
    }
    if (retryable === true) {
      return {
        level: "warning",
        headline: "运行长时间停滞",
        actionLabel: chars && chars > 0 ? "查看片段并重试" : "重新尝试",
        detail: `任务长时间未推进${reasonSuffix}${quietSuffix}；部分客户端仅在结束时整段返回，请先确认原进程状态与回执后再手动重新尝试。`,
      };
    }
    return {
      level: "warning",
      headline: "运行疑似停滞",
      actionLabel: "检查日志",
      detail: `任务长时间未见新进展或心跳滞后${reasonSuffix}${quietSuffix}；部分客户端仅在结束时整段返回，请先检查日志确认进程存活状态。`,
    };
  }

  if (status === "lagging") {
    return {
      level: "warning",
      headline: "心跳回报滞后",
      actionLabel: retryable === false ? "检查日志" : "刷新状态",
      detail: `已超过预期心跳间隔未收到本机探针回执${quietSuffix}${reasonSuffix}，请先刷新状态或检查日志确认进程存活，切勿盲目重发。`,
    };
  }

  if (["quiet", "silent", "remind"].includes(status)) {
    return {
      level: "warning",
      headline: "远端输出静默较久",
      actionLabel: "检查日志",
      detail: `本机仍在等待远端回复${quietSuffix}，部分客户端仅在结束时整段返回；请先检查执行日志确认任务仍在推进，再决定继续等待或手动停止。`,
    };
  }

  if (["rate_limited", "rate-limited", "ratelimited", "ratelimit", "429"].includes(status)) {
    return {
      level: "warning",
      headline: "触发限流，冷却等待中",
      actionLabel: "等待后复核",
      detail: `通道返回限流响应${reasonSuffix}（${formatQuotaReset(raw.resetAt)}），此状态不计入业务返工；请待冷却结束后人工复核继续，不会自动切换模型。`,
    };
  }

  if (["quota_cooldown", "quotacooldown", "quota_waiting", "quotawaiting", "quota"].includes(status)) {
    return {
      level: "warning",
      headline: "额度冷却等待中",
      actionLabel: "等待额度恢复",
      detail: `当前通道额度暂不可用（${formatQuotaReset(raw.resetAt)}），此状态不计入业务返工；系统不会自动切换模型或重试，请待重置后人工复核。`,
    };
  }

  if (["quota_review", "quotareview", "quota_due", "quotadue"].includes(status)) {
    return {
      level: "warning",
      headline: "额度到期待复核",
      actionLabel: "人工复核继续",
      detail: "额度冷却时间已到，请先人工确认通道额度与恢复范围后再手动继续，系统不会自动重放请求。",
    };
  }

  if (["incomplete", "truncated"].includes(status)) {
    return {
      level: "warning",
      headline: "输出未完整结束",
      actionLabel: retryable === true ? "重新尝试" : "检查日志",
      detail: `返回内容未完整结束或已被截断${chars && chars > 0 ? `（已收到 ${chars} 字）` : ""}${reasonSuffix}，不能直接视为验收通过；请先核对内容与日志后再决定续办或重跑。`,
    };
  }

  if (status === "paused") {
    return {
      level: "info",
      headline: "执行已暂停",
      actionLabel: "核对后恢复",
      detail: `当前任务处于暂停状态${reasonSuffix}；恢复前请确认不存在更高层级的模块暂停、项目暂停或人工接管锁定。`,
    };
  }

  if (["waiting_approval", "waitingapproval", "waiting_input", "waitinginput", "needsaction", "blocked"].includes(status)) {
    const handler = typeof raw.handler === "string" && raw.handler.trim() ? `当前处理人：${raw.handler.trim()}；` : "";
    const unblock = typeof raw.unblockCondition === "string" && raw.unblockCondition.trim() ? `解除条件：${raw.unblockCondition.trim()}；` : "";
    return {
      level: "warning",
      headline: "等待人工决策或授权",
      actionLabel: "处理待决项",
      detail: `任务受阻${reasonSuffix}。${handler}${unblock}请按阻塞说明核对并完成处理后再继续。`,
    };
  }

  if (status === "superseded") {
    return {
      level: "info",
      headline: "已被新一轮替代",
      actionLabel: "查看最新轮次",
      detail: "当前轮次已被更新的执行轮次替代，仅保留为历史记录，请前往最新轮次查看状态与验收结果。",
    };
  }

  if (["failed", "error", "read_error", "readerror"].includes(status)) {
    const isReadError = status === "read_error" || status === "readerror";
    return {
      level: "error",
      headline: isReadError ? "状态读取异常" : "执行失败",
      actionLabel: retryable === true ? "重新尝试" : "检查日志",
      detail: isReadError
        ? `读取任务状态或输出记录失败${reasonSuffix}，系统不会自动重发；请检查日志或刷新状态。`
        : retryable === true
          ? `任务执行失败${reasonSuffix}，系统不会自动重发；请核对报错原因与现场状态后再手动重新尝试。`
          : `任务执行失败${reasonSuffix}，且当前不可直接重试；请先检查日志定位根因并处理阻塞项。`,
    };
  }

  if (["running", "working", "active"].includes(status)) {
    return {
      level: "info",
      headline: "任务运行中",
      actionLabel: "查看执行记录",
      detail: `任务正在正常推进${quietSuffix}，可随时查看实时输出与执行记录。`,
    };
  }

  if (["finished", "done", "ok", "completed"].includes(status)) {
    return {
      level: "info",
      headline: "执行已结束，待核对验收",
      actionLabel: "查看交付结果",
      detail: "本轮执行已无错结束，但无错完成不等于验收通过；请结合审查与测试结果核对实际交付。",
    };
  }

  return {
    level: "warning",
    headline: "状态未同步",
    actionLabel: "刷新状态",
    detail: `收到未识别的状态（${rawStatus}），请先刷新状态确认当前进度，系统不会在状态不明时自动重发请求。`,
  };
}
