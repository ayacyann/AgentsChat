import { ended, type Member, type View } from "./schema";
import { coverage, purposes, usageReport, type Rate } from "./usage";

export function RateFields({ member, change }: { member: Member; change: (r?: Rate) => void }) {
  const model = member.route.model;
  const rate = member.rate?.model === model ? member.rate : undefined;
  const patch = (values: Partial<Rate>) =>
    change({ currency: "", version: "", ...rate, model, ...values });
  const rates = [["input","非缓存输入"],["cached","缓存读"],["output","输出"]] as const;
  return <details className="member-rates">
    <summary>费用估算（可选）{rate && " · " + (rate.version || "未填版本")}</summary>
    <p className="caption">填写 {model} 每百万 Token 的单价。缺少计费依据时只显示用量。</p>
    <div className="form-row">
      <label>价格版本<input maxLength={24} placeholder="例如 2026-12"
        value={rate?.version ?? ""} onChange={e => patch({version:e.target.value})} /></label>
      <label>币种<input maxLength={3} placeholder="例如 CNY"
        value={rate?.currency ?? ""} onChange={e => patch({currency:e.target.value.toUpperCase()})} /></label>
      {rates.map(([key, caption]) => <label key={key}>{caption}
        <input type="number" min={0} step="any" value={rate?.[key] ?? ""}
          onChange={e => patch({[key]: e.target.value && Number.isFinite(e.target.valueAsNumber)
            ? e.target.valueAsNumber : undefined})} />
      </label>)}
      {rate && <button type="button" onClick={() => change()}>清空价格</button>}
    </div>
  </details>;
}

const result = {pending:"请求中", rejected:"本机拒绝", ok:"已响应", cancelled:"已取消", failed:"请求失败"};
const source = {client:"客户端",provider:"供应商",delta:"分段用量",unknown:"用量未知"};
const num = (v?: number | null) => v == null ? "未知" : v.toLocaleString("zh-CN");

export function UsagePanel({ view }: { view: View }) {
  if (!view.usage?.length) return view.calls ? <small>此记录缺少用量明细，Token 未知</small> : null;
  const report = usageReport(view.id, view.usage);
  const pendingLabel = ended(view) ? "结果未确认" : result.pending;
  return <details className="usage-report">
    <summary>{report.count ? report.text : "Token 用量未知"}{report.pending > 0 && " · " + pendingLabel + " " + report.pending}</summary>
    <p>{!!report.count && `总量未知 ${report.missing} 次 · `}本机拒绝 {report.rejected} 次。缺失用量未计入合计。</p>
    {ended(view) && report.pending > 0 && <p>未确认的请求没有完整回执，可能已消耗额度。退出前的片段不计为完成。</p>}
    {[...report.groups].map(([key, rows]) => <div className="usage-row" key={key}>
      <b>{rows[0].label} · {purposes[rows[0].purpose] || "其他"}</b>
      <span>{coverage(rows).text}</span>
    </div>)}
    {[...report.prices].map(([key, v]) => <p key={key}>
      估算 {v.currency} {v.amount.toLocaleString("zh-CN", { maximumSignificantDigits: 8 })}
      {" · 价格版本 "}{v.version} · 覆盖 {v.count}/{report.count} 次
    </p>)}
    <details><summary>调用明细</summary>
      {report.rows.map(row => <div className="usage-call" key={row.callId}>
        <b>{row.label} · {purposes[row.purpose] || row.purpose} · {row.result === "pending"
          ? pendingLabel : `${result[row.result]} · ${row.elapsedMs} ms`}</b>
        {row.targets.map(t => <span key={t.taskId}>任务 {t.taskId.slice(0,8)} · 第 {t.attempt} 次尝试</span>)}
        <span>{row.channel} · 请求 {row.requestedModel} · 实际 {row.actualModel || "未知"} · {source[row.source]}</span>
        {row.estimatedInputTokens != null && <span>
          输入估算（o200k_base） {row.beforeCompression != null && "自动压缩 " + num(row.beforeCompression) + " → "}
          {num(row.estimatedInputTokens)} Token
        </span>}
        {row.sent && <span>总量 {num(row.tokens?.total)} · 输入 {num(row.tokens?.input)} · 非缓存输入 {num(row.tokens?.nonCached)}
          {" · 缓存读 "}{num(row.tokens?.cached)} · 缓存写 {num(row.tokens?.cacheWrite)}
          {" · 输出 "}{num(row.tokens?.output)} · 推理 {num(row.tokens?.reasoning)}</span>}
        <small>{row.callId}</small>
      </div>)}
    </details>
  </details>;
}
