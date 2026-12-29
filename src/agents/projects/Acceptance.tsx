import type { Task, Spec, Cell, Counterexample } from "./schema";

export function reviewWarning(spec: Spec, tasks: Task[]) {
  const writers = tasks.filter(t => t.enabled !== false && t.writes.length);
  const required = tasks.some(t => t.enabled !== false && (t.independentRequired || t.highRisk));
  const reviewers = tasks.filter(t => t.enabled !== false && spec.stages[t.stage-1]?.kind === "review");
  const conflicts = reviewers.filter(r => writers.some(t => t.stage < r.stage && t.model === r.model));
  if (required && !reviewers.length) return "需要独立审查，请先设置交付后的审查阶段。";
  if (!conflicts.length) return "";
  const labels = conflicts.map(r => (spec.stages[r.stage-1]?.pinned ? "固定审查人 " : "") +
    spec.members[r.model-1]?.label).join("、");
  return labels + " 也参与写入，相关审查只能计作自检。" +
    (required ? "请改派其他已授权成员，否则会等待独立复验。" : "可保留带限制的报告。");
}

export function Acceptance({ task, cell, plan, kind, change }: {
  task: Task; cell: Cell; plan: boolean; kind: string; change: (patch: Partial<Task>) => void;
}) {
  const criteria = task.criteria ?? [];
  const report = cell.review;
  const eligible = !!task.writes.length || kind === "review";
  const update = (i:number,patch:Partial<Counterexample>) =>
    change({ criteria: criteria.map((c,n) => i===n ? {...c,...patch} : c) });
  return <>
    {task.highRisk && <p className="caption">高风险变更 · 需运行反例并独立审查</p>}
    {plan && eligible && <details className="acceptance-editor">
      <summary>设置验收要求与反例 {criteria.length || ""}</summary>
      <label>验收标准
        <textarea rows={2} maxLength={1100} value={task.accept} onChange={e=>change({accept:e.target.value})} />
      </label>
      <label className="inline">
        <input type="checkbox" checked={!!task.highRisk || !!task.independentRequired}
          disabled={task.highRisk} onChange={e=>change({independentRequired:e.target.checked})} />
        必须由未参与实现的成员通过审查
      </label>
      {!!task.writes.length && <>
        <p className="caption">填写测试文件中的原文片段和唯一用例名。来源文件需在读写清单内。必测项须由交付后的 Node、Python 或 Cargo 测试实际通过。</p>
        {criteria.map((c,i) => <fieldset key={i}>
          <legend>反例 {i+1}</legend>
          {([["source","测试文件"],["caseName","用例名称"],["input","反例输入"],["expected","期望结果"]] as const)
            .map(([key,label])=><label key={key}>{label}
              <input maxLength={250} value={c[key]} onChange={e=>update(i,{[key]:e.target.value})}/>
            </label>)}
          <label className="inline"><input type="checkbox" checked={task.highRisk || c.required}
            disabled={task.highRisk} onChange={e=>update(i,{required:e.target.checked})}/>必测</label>
          <button className="soft" onClick={()=>change({criteria:criteria.filter((_,n)=>n!==i)})}>移除反例</button>
        </fieldset>)}
        {criteria.length<4 && <button className="soft" onClick={()=>change({criteria:[
          ...criteria,{source:"",caseName:"",input:"",expected:"",required:true},
        ]})}>添加反例</button>}
      </>}
    </details>}
    {!plan && criteria.map((c,i)=><p className="caption" key={i}>
      {c.required ? "必测" : "可选"} · {c.source} · {c.caseName} · {c.input} → {c.expected}
    </p>)}
    {report && <div className="acceptance-editor">
      <strong>{report.independent ? "独立审查" : "仅自检"} · {report.blocker ? "待核验" :
        report.decision === "findings" ? "已交付发现，材料待核验" :
        report.decision === "pass" ? "通过" : report.decision === "rework" ? "返工" : "需裁决"}</strong>
      {report.correlated && <p>使用相同模型，结论来源可能相关。</p>}
      {report.legacy && <p className="caption">旧版审查意见，未提供结构化证据引用。</p>}
      {!!report.paths.length && <p>涉及 {report.paths.join("、")}</p>}
      {report.repro && <p>复现条件 · {report.repro}</p>}
      {!!report.evidenceRefs.length && <p>证据 · {report.evidenceRefs.map(r=>r.slice(0,8)).join("、")}</p>}
      {report.unverified.map((text,i)=><p key={i}>未验证 · {text}</p>)}
    </div>}
  </>;
}
