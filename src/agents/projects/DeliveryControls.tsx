import { CaretDown, FileText, GitBranch, Warning } from "@phosphor-icons/react";
import { deliveryLabels, deliveryTips, type DeliveryMode, type deliveryOverview } from "./deliveryMode";
import type { Job } from "./schema";

export function DeliverySelect({ mode, onChange, disabled }: {
  mode: DeliveryMode;
  onChange: (value: DeliveryMode) => void;
  disabled?: boolean;
}) {
  return (
    <label className="delivery-select" title={deliveryTips[mode]}>
      <span>交付模式</span>
      <select aria-label="交付模式" disabled={disabled} value={mode}
        onChange={e => onChange(e.target.value as DeliveryMode)}>
        {Object.entries(deliveryLabels).map(([value, label]) =>
          <option key={value} value={value}>{label}</option>)}
      </select>
      <CaretDown size={11} aria-hidden="true" />
    </label>
  );
}

export function PlanOverview({ spec, stats }: {
  spec: Job["spec"];
  stats: ReturnType<typeof deliveryOverview>;
}) {
  const { read, write, added, unknown, problem } = stats;
  return (
    <section className="delivery-overview" aria-label="计划交付概览" aria-live="polite">
      <div className="delivery-metrics">
        <strong>{write ? <GitBranch size={15} /> : <FileText size={15} />}
          {write ? "文件变更" : "文字报告"}
        </strong>
        {spec.deliveryMode && <span>{deliveryLabels[spec.deliveryMode]}</span>}
        {spec.reportSourceId && <span>已引用分析报告</span>}
        <span>读取 <b>{read}</b></span>
        <span>写入 <b>{write}</b></span>
        <span>预计新建 <b>{added}</b></span>
        {write > 0 && <span>预计修改 <b>{write - added - unknown}</b></span>}
        {unknown > 0 && <span>待核对 <b>{unknown}</b></span>}
      </div>
      {problem ? <small role="alert"><Warning /> {problem}</small> :
        <small>{write ? "按启用任务的路径去重，生成候选差异后再验收写入。" : "本计划没有文件写入项。"}
          {unknown > 0 && " 部分路径需批准后核对是否已存在。"}
        </small>}
    </section>
  );
}
