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
