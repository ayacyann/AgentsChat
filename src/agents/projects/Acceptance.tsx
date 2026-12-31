import { checks, type Task, type Spec, type Cell, type Counterexample } from "./schema";
import { casePlan, type CaseTest } from "./acceptancePlan";
import { summarizeAcceptanceUsage, type AcceptanceUsageInput, type AcceptanceUsageItem } from "./usage";

export function CaseOptions({ state, spec, selected, original, disabled, busy, choice, chooseTest, reset, locate }: {
  state: ReturnType<typeof casePlan>; spec: Spec; selected?: CaseTest; original: Spec["test"];
  disabled: boolean; busy: boolean; choice?: CaseTest; chooseTest: (test: CaseTest) => void;
  reset: () => void; locate: (i: number) => void;
}) {
  const { missing, required, choose, suggested, problem } = state;
  const test = state.matched ?? choice ?? suggested;
  const pending = missing.length > 0;
  const numbers = pending ? missing : required;
  if (!state.blocked && !required.length && !selected) return null;
  return <div className="case-options">
    <div className="case-summary">
      <strong>异常情况测试</strong>
      {numbers.map(i => <button key={i} type="button" className="soft" onClick={() => locate(i)}
        aria-label={"查看任务 " + (i + 1) + " 验收要求"}>#{i + 1}</button>)}
      <span role="status">{busy ? "更新中…" : pending ? "主控补齐可能计费" :
        required.length ? "待运行" :
        selected ? "本轮已没有必测用例，请恢复项目测试方式。" : ""}</span>
      {selected && <button type="button" className="soft" disabled={disabled}
        onClick={reset}>恢复{checks[original]}</button>}
    </div>
    {problem && <span role="alert">{problem}</span>}
    {!problem && numbers.length > 0 && <div className="case-actions">
      {choose ? <>
        <label title={checks[spec.test] + "无法核验指定用例，本轮在副本中运行测试"}>本轮改用
          {state.matched ? <strong>{checks[state.matched]}</strong> :
          <select aria-label="本轮测试方式" disabled={disabled} value={test}
            onChange={event => chooseTest(event.target.value as CaseTest)}>
            {(["node", "python", "cargo"] as const).map(key =>
              <option key={key} value={key}>{checks[key]}</option>)}
          </select>}
        </label>
        <span><span className="case-context">{checks[spec.test]}无法核验用例，</span>确认方式不会运行测试，届时可暂缓并交付</span>
      </> : required.length > 0 && <span>
        {selected ? "仅本轮使用 " : ""}{checks[spec.test]} · <span className="case-context">在副本中测试，</span>运行前另行授权
      </span>}
    </div>}
    {!pending && state.files.length > 0 && <details className="case-files">
      <summary title={state.files.join("\n")}>测试文件 · {state.files.length === 1 ? state.files[0] : state.files.length + " 个"}</summary>
      {state.planned.map(c => <div key={c.task + "-" + c.caseName}>
        #{c.task} · {c.caseName}{state.files.length > 1 && " · " + c.source}
      </div>)}
    </details>}
  </div>;
}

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

function deriveAcceptanceItems(task: Task, cell: Cell): AcceptanceUsageItem[] {
  const report = cell.review;
  const cellState = cell.state ? String(cell.state) : "";
  const items: AcceptanceUsageItem[] = [];
  if (report) {
    const blocked = !!report.blocker || report.decision === "rework";
    if (blocked) {
      items.push({ status: "failed" });
    } else if (report.decision === "pass") {
      const needsIndependent = !report.independent && (!!task.highRisk || !!task.independentRequired);
      items.push({ status: needsIndependent ? "unverified" : "pass" });
    } else if (!report.unverified.length) {
      items.push({ status: "unverified" });
    }
    for (let i = 0; i < report.unverified.length; i++) {
      items.push({ status: "unverified" });
    }
    if (!blocked && (cellState === "failed" || cellState === "rejected")) {
      items.push({ status: "failed" });
    } else if (!blocked && !report.unverified.length && (cellState === "unverified" || cellState === "testApproval")) {
      items.push({ status: "unverified" });
    }
    return items;
  }
  if (cellState === "failed" || cellState === "rejected") {
    items.push({ status: "failed" });
  } else if (cellState === "unverified" || cellState === "testApproval") {
    items.push({ status: "unverified" });
  } else if (cellState === "done" && cell.gaps && cell.gaps.length) {
    for (let i = 0; i < cell.gaps.length; i++) {
      items.push({ status: "unverified" });
    }
  }
  return items;
}

export function Acceptance({ task, cell, plan, kind, reason, disabled, change, usage }: {
  task: Task; cell: Cell; plan: boolean; kind: string; reason?: string; disabled?: boolean;
  change: (patch: Partial<Task>) => void;
  usage?: AcceptanceUsageInput;
}) {
  const criteria = task.criteria ?? [];
  const report = cell.review;
  const eligible = !!task.writes.length || kind === "review";
  const cellState = cell.state ? String(cell.state) : "";
  const showSummary = Boolean(
    usage || report || criteria.length || eligible || cell.gaps?.length ||
    cellState === "failed" || cellState === "rejected" || cellState === "unverified" || cellState === "testApproval",
  );
  const summary = showSummary
    ? summarizeAcceptanceUsage(
      usage
        ? (usage.items ? usage : { ...usage, items: deriveAcceptanceItems(task, cell) })
        : { items: deriveAcceptanceItems(task, cell) },
    )
    : null;
  const verdictTone = !summary ? "pending"
    : summary.failedCount > 0 ? "failed"
    : summary.unverifiedCount > 0 ? "unverified"
    : summary.verifiedCount > 0 ? "verified"
    : "pending";
  const countParts: string[] = [];
  if (summary) {
    if (summary.verifiedCount > 0) countParts.push("已核验 " + summary.verifiedCount);
    if (summary.unverifiedCount > 0) countParts.push("未核验 " + summary.unverifiedCount);
    if (summary.failedCount > 0) countParts.push("阻断 " + summary.failedCount);
  }
  const requiredCount = criteria.filter(c => task.highRisk || c.required).length;
  if (summary && !countParts.length && criteria.length) {
    countParts.push(requiredCount ? "必测 " + requiredCount + "/" + criteria.length : "用例 " + criteria.length);
  }
  const decisionLabel = report
    ? (report.decision === "findings" ? "已交付发现，材料待核验"
      : report.decision === "pass" ? "通过"
      : report.decision === "rework" ? "返工" : "需裁决")
    : "";
  const update = (i:number,patch:Partial<Counterexample>) =>
    change({ criteria: criteria.map((c,n) => i===n ? {...c,...patch} : c) });
  return <>
    {task.highRisk && <p className="caption">
      涉及{reason || "高风险操作"}，需验证异常情况并由其他成员独立审查。
    </p>}
    {summary && <div className="ux-summary-strip" role="group" aria-label="验收结论与用量摘要">
      <span className="ux-verdict-pill" data-verdict={verdictTone}>{summary.verdictLabel}</span>{" "}
      {countParts.length > 0 && <><span className="caption">{countParts.join(" · ")}</span>{" "}</>}
      <span className="ux-usage-metric" title="Token 用量摘要">{summary.tokenLabel}</span>
    </div>}
    {plan && eligible && <details className="acceptance-editor">
      <summary>验收要求{criteria.length ? " · " + criteria.length + " 个测试用例" : ""}</summary>
      <label className="acceptance-standard">
        <span>验收标准 <small>可直接编辑</small></span>
        <textarea rows={3} maxLength={1100} value={task.accept} disabled={disabled}
          aria-label="验收标准" placeholder="可补充你希望看到的结果，留空沿用原验收标准"
          onChange={e=>change({accept:e.target.value})}
          onBlur={e=>{ if (!e.target.value.trim() && cell.accept) change({accept:cell.accept}); }} />
      </label>
      {!!task.writes.length && <p className="caption">主控负责设计异常情况测试，执行成员负责实现。你可以只确认预期结果。</p>}
      {criteria.map((c,i) => <p key={i} className="caption">
        {task.highRisk || c.required ? "必测" : "可选"} · {c.input} → {c.expected} · {c.source}
      </p>)}
      <details className="acceptance-options">
        <summary>高级设置 · 独立审查{task.writes.length ? "与测试用例" : ""}</summary>
      <label className="inline">
        <input type="checkbox" checked={!!task.highRisk || !!task.independentRequired}
          disabled={disabled || task.highRisk} onChange={e=>change({independentRequired:e.target.checked})} />
        必须由未参与实现的成员通过审查
      </label>
      {!!task.writes.length && <>
        <p className="caption">反例用来检查异常输入或缺失数据。程序核对测试文件中的输入、预期结果和唯一用例名，必测项以真实运行记录为准。</p>
        {criteria.map((c,i) => <fieldset key={i} disabled={disabled}>
          <legend>测试用例 {i+1}</legend>
          {([["source","测试文件"],["caseName","用例名称"],["input","反例输入"],["expected","期望结果"]] as const)
            .map(([key,label])=><label key={key}>{label}
              <input maxLength={250} value={c[key]} placeholder={label} onChange={e=>update(i,{[key]:e.target.value})}/>
            </label>)}
          <label className="inline"><input type="checkbox" checked={task.highRisk || c.required}
            disabled={task.highRisk} onChange={e=>update(i,{required:e.target.checked})}/>必测</label>
          <button type="button" className="soft" onClick={()=>change({criteria:criteria.filter((_,n)=>n!==i)})}>移除反例</button>
        </fieldset>)}
        {criteria.length<4 && <button type="button" className="soft" disabled={disabled} onClick={()=>change({criteria:[
          ...criteria,{source:"",caseName:"",input:"",expected:"",required:true},
        ]})}>添加反例</button>}
      </>}
      </details>
    </details>}
    {!plan && criteria.map((c,i)=><p className="caption" key={i}>
      {task.highRisk || c.required ? "必测" : "可选"} · {c.source} · {c.caseName} · {c.input} → {c.expected}
    </p>)}
    {report && <div className="acceptance-editor">
      <strong>{report.independent ? "独立审查" : "仅自检"} · {decisionLabel}{report.blocker ? " · 存在阻断项" : ""}</strong>
      {report.correlated && <p>使用相同模型，结论来源可能相关。</p>}
      {report.legacy && <p className="caption">旧版审查意见，未提供结构化证据引用。</p>}
      {!!report.paths.length && <p>涉及 {report.paths.join("、")}</p>}
      {report.repro && <p>复现条件 · {report.repro}</p>}
      {!!report.evidenceRefs.length && <p>证据 · {report.evidenceRefs.map(r=>r.slice(0,8)).join("、")}</p>}
      {!!report.unverified.length && <>
        {report.unverified.map((text,i)=><p key={i}>未验证 · {text}</p>)}
        <p className="caption">以上未验证项尚缺实测或复验依据，请补齐验证记录后再签收。</p>
      </>}
    </div>}
  </>;
}
