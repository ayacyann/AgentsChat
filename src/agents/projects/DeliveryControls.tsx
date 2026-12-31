import { CaretDown, FileText, GitBranch, Warning } from "@phosphor-icons/react";
import { deliveryLabels, deliveryTips, type DeliveryMode, type deliveryOverview } from "./deliveryMode";
import { absolutePath, levels, taskAccess, type Cell, type Change, type Job, type Task } from "./schema";
import { MarkdownBody } from "../../components/MarkdownBody";

export function DeliveryFileList({ changes }: { changes: Change[] }) {
  return <ul className="delivery-files" aria-label="本次核对的文件">
    {changes.map(change => (
      <li key={change.path}>
        <span>{change.nature === "add" ? "新增" : "修改"}</span>
        <span className="mono-path">{change.path}</span>
      </li>
    ))}
  </ul>;
}

export function ImplementationScope({ spec, tasks, analysis }: {
  spec: Job["spec"];
  tasks: Task[];
  analysis?: Cell[];
}) {
  const writers = tasks.map((task, i) => ({ task, i }))
    .filter(({ task }) => task.enabled !== false && task.writes.length);
  const external = writers.some(({ task }) => task.writes.some(absolutePath));
  return <section className="implementation-scope">
    <p>{analysis ? "保留本轮分析结果，按下列分工继续实施。" : "批准后按下列分工直接实施。"}
      {external ? "包含项目外写入，本轮先生成候选，验收时单独确认写入。" :
        "写入任务全部完成后，程序会在后续核验前将改动写入项目。仍需核对差异并验收。"}
    </p>
    <code className="cmd">{spec.root}</code>
    {writers.map(({ task, i }) => {
      const member = spec.members[task.model - 1];
      return <div className="implementation-files" key={task.taskId || i}>
        <strong>#{i+1} {task.title}</strong>
        <small>{member.label} · {levels[taskAccess(spec, task, member)]}</small>
        {task.writes.map((name,n) => <span className="mono-path" key={n}>{name}</span>)}
      </div>;
    })}
    {!external && <p className="caption">放弃时会尝试撤回，遇外部修改会停止覆盖。退出应用后无法自动撤回。
      选择“仅生成候选”可等验收时再写入。</p>}
    {analysis?.map((cell, i) => {
      if (cell.state !== "done" || spec.stages[cell.stage - 1]?.kind !== "analysis") return null;
      const text = cell.responses?.slice().reverse().find(r => r.kind === "reply" && r.attempt === cell.attempt)?.text || cell.output;
      return text && <details className="implementation-analysis" key={cell.taskId || i}>
        <summary>查看分析结果 · #{i + 1} {cell.title}</summary>
        <MarkdownBody className="rendered-markdown">{text}</MarkdownBody>
      </details>;
    })}
  </section>;
}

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

export function PlanOverview({ spec, stats, expanded, onExpand }: {
  spec: Job["spec"];
  stats: ReturnType<typeof deliveryOverview>;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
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
        <button type="button" className="soft"
          title="仅切换任务详情，保留原有分工和审批步骤" onClick={() => onExpand(!expanded)}>
          {expanded ? "收起全部详情" : "展开全部详情"}
        </button>
      </div>
      {problem ? <small role="alert"><Warning /> {problem}</small> :
        <small>{!write ? "本计划没有文件写入项。" :
          spec.deliveryMode === "analyzeThenImplement" ? "批准后先分析。分析结束会暂停，等你授权实施。" :
          spec.deliveryMode === "implement" ? "批准时核对写入范围，执行后仍需验收。" :
          "按启用任务的路径去重，生成候选差异后再验收写入。"}
          {unknown > 0 && " 部分路径需批准后核对是否已存在。"}
        </small>}
    </section>
  );
}
