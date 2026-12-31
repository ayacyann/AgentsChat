export type Rate = {
  model: string;
  currency: string;
  version: string;
  input?: number;
  cached?: number;
  output?: number;
};
export type Tokens = Partial<Record<
  "input" | "cached" | "nonCached" | "cacheWrite" | "output" | "reasoning" | "total", number | null
>>;
export type Call = {
  callId: string;
  runId: string;
  targets: { taskId: string; attempt: number }[];
  member: number;
  label: string;
  purpose: string;
  channel: string;
  requestedModel: string;
  estimatedInputTokens?: number;
  beforeCompression?: number;
  actualModel?: string | null;
  started: number;
  elapsedMs: number;
  result: "pending" | "rejected" | "ok" | "cancelled" | "failed";
  sent: boolean;
  source: "client" | "provider" | "delta" | "unknown";
  tokens?: Tokens | null;
  estimate?: { version: string; currency: string; amount: number } | null;
};

export const purposes: Record<string, string> = {
  "delivery-report": "交付报告摘要",
  plan: "规划", revision: "修订计划", correction: "格式补交", read: "补读",
  execute: "执行", repair: "返工", test: "测试分析", review: "审查",
  segment: "分段提取", reduce: "合并分段", summary: "汇总", checkpoint: "主控复核", guidance: "追加指导",
};

export function coverage(rows: Call[]) {
  let total = 0, known = 0;
  for (const r of rows) {
    const n = r.tokens?.total;
    if (n == null || !Number.isSafeInteger(n) || n < 0) continue;
    total += n;
    known++;
  }
  const count = rows.length;
  const display = known && Number.isSafeInteger(total) ? total.toLocaleString("zh-CN") : "未知";
  return { known, count, total: known && Number.isSafeInteger(total) ? total : undefined,
    text: "已知合计 " + display + " Token，覆盖 " + known + "/" + count + " 次" };
}

export function usageReport(runId: string, history: Call[]) {
  // A snapshot may be replayed after reconnect. Stale pending rows cannot
  // replace an already settled observation of the same transport call.
  const byId = new Map<string, Call>();
  for (const r of history) {
    if (r.runId !== runId || !r.callId) continue;
    const prev = byId.get(r.callId);
    if (!prev || prev.result === "pending") byId.set(r.callId, r);
  }
  const rows = [...byId.values()];
  const sent = rows.filter(r => r.sent);
  const groups = new Map<string, Call[]>();
  const prices = new Map<string, { currency: string; version: string; amount: number; count: number }>();
  for (const r of sent) {
    const key = [r.member, r.label, r.purpose].join("/");
    const group = groups.get(key) || [];
    group.push(r);
    groups.set(key, group);
    if (!r.estimate || !Number.isFinite(r.estimate.amount) || r.estimate.amount < 0) continue;
    const { currency, version, amount } = r.estimate;
    const priceKey = currency + "/" + version;
    const sum = prices.get(priceKey) || { currency, version, amount: 0, count: 0 };
    sum.amount += amount;
    sum.count++;
    prices.set(priceKey, sum);
  }
  return {
    ...coverage(sent), rows, groups, prices,
    missing: sent.filter(r => r.tokens?.total == null).length,
    rejected: rows.filter(r => r.result === "rejected").length,
    pending: rows.filter(r => r.result === "pending").length,
  };
}

export type AcceptanceUsageItem = {
  status?: string | null;
  state?: string | null;
};

export type AcceptanceUsageInput = {
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  tokens?: Tokens | null;
  calls?: Call[] | null;
  items?: (AcceptanceUsageItem | null | undefined)[] | null;
};

export type AcceptanceUsageSummary = {
  totalTokens: number;
  tokenLabel: string;
  verifiedCount: number;
  unverifiedCount: number;
  failedCount: number;
  verdictLabel: "待核验" | "存在未核验项" | "需修复阻断项" | "已核验";
};

const VERIFIED_STATUSES = new Set(["pass", "passed", "verified", "ok"]);
const FAILED_STATUSES = new Set(["fail", "failed", "blocked", "blocker", "rejected", "error"]);

function clampTokenCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

function sumCallTokens(calls: Call[]): number {
  const byId = new Map<string, Call>();
  const anonymous: Call[] = [];
  for (const row of calls) {
    if (!row || typeof row !== "object") continue;
    if (row.callId) {
      const prev = byId.get(row.callId);
      if (!prev || prev.result === "pending") byId.set(row.callId, row);
    } else {
      anonymous.push(row);
    }
  }
  let total = 0;
  for (const row of [...byId.values(), ...anonymous]) {
    if (row.sent === false) continue;
    const tokens = row.tokens;
    if (!tokens || typeof tokens !== "object") continue;
    const split = clampTokenCount(tokens.input) + clampTokenCount(tokens.output);
    total += tokens.total != null ? Math.max(clampTokenCount(tokens.total), split) : split;
  }
  return Number.isFinite(total) && total > 0 ? total : 0;
}

function classifyAcceptanceItem(item: AcceptanceUsageItem | null | undefined): "verified" | "unverified" | "failed" {
  const raw = item && typeof item === "object" ? (item.status ?? item.state) : undefined;
  const normalized = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (FAILED_STATUSES.has(normalized)) return "failed";
  if (VERIFIED_STATUSES.has(normalized)) return "verified";
  return "unverified";
}

export function summarizeAcceptanceUsage(input?: AcceptanceUsageInput | null): AcceptanceUsageSummary {
  const data: AcceptanceUsageInput = input && typeof input === "object" ? input : {};
  const hasSplit = data.inputTokens != null || data.outputTokens != null;
  const splitTotal = clampTokenCount(data.inputTokens) + clampTokenCount(data.outputTokens);
  let rawTotal = 0;
  if (hasSplit && data.totalTokens != null) {
    rawTotal = Math.max(clampTokenCount(data.totalTokens), splitTotal);
  } else if (hasSplit) {
    rawTotal = splitTotal;
  } else if (data.totalTokens != null) {
    rawTotal = clampTokenCount(data.totalTokens);
  } else if (data.tokens && typeof data.tokens === "object") {
    const tokenSplit = clampTokenCount(data.tokens.input) + clampTokenCount(data.tokens.output);
    rawTotal = data.tokens.total != null
      ? Math.max(clampTokenCount(data.tokens.total), tokenSplit)
      : tokenSplit;
  } else if (Array.isArray(data.calls)) {
    rawTotal = sumCallTokens(data.calls);
  }
  const totalTokens = Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : 0;
  const tokenLabel = totalTokens > 0 ? totalTokens.toLocaleString("zh-CN") + " Token" : "暂无用量";

  let verifiedCount = 0;
  let unverifiedCount = 0;
  let failedCount = 0;
  if (Array.isArray(data.items)) {
    for (const item of data.items) {
      const state = classifyAcceptanceItem(item);
      if (state === "failed") failedCount++;
      else if (state === "verified") verifiedCount++;
      else unverifiedCount++;
    }
  }

  let verdictLabel: AcceptanceUsageSummary["verdictLabel"] = "待核验";
  if (failedCount > 0) verdictLabel = "需修复阻断项";
  else if (unverifiedCount > 0) verdictLabel = "存在未核验项";
  else if (verifiedCount > 0) verdictLabel = "已核验";

  return {
    totalTokens,
    tokenLabel,
    verifiedCount,
    unverifiedCount,
    failedCount,
    verdictLabel,
  };
}
