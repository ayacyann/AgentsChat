import { CaretRight } from "@phosphor-icons/react";
import { useId, useState } from "react";
import { assignModule, moduleLayout, moduleWarning } from "./modules";
import { ended, type Spec, type Task, type View } from "./schema";

type Props = {
  view: View; spec: Spec; tasks: Task[];
  edit: (next:Task[])=>void;
  hold: (kind:"module"|"task", key:string, pause:boolean)=>void;
  disabled: boolean;
};
const states: Record<string,string> = {
  pending:"待派发", working:"执行中", paused:"暂停中", blocked:"待处理",
  stopped:"已停止", delivered:"已交付，待集成", integrated:"集成已核验",
};

export function ModulePanel({ view:v, spec, tasks, edit, hold, disabled }: Props) {
  const bodyId = useId();
  const [expandedRun, setExpandedRun] = useState<string>();
  const plan = v.status === "plan";
  const grouped = moduleLayout(tasks);
  const candidates = tasks.map((t,i)=>({t,i,kind:spec.stages[t.stage-1]?.kind}));
  const jobs = candidates.filter(c=>["analysis","build","slides"].includes(c.kind));
  const reviews = candidates.filter(c=>c.kind==="review" && c.t.enabled!==false);
  const audit = tasks.findIndex(t=>t.integration);
  if (!grouped.size && audit<0 &&
      (!plan || !spec.moduleMode || spec.reportOnFailure || jobs.length<2 || !reviews.length)) return null;
  const integration = tasks[audit]?.integration;
  const member = (t: Task) => spec.members[t.model-1]?.label || "未分配";
  const handles = ["working","paused","plan","implementationApproval","testApproval","needsAction"].includes(v.status);
  const warning = plan && moduleWarning(spec,tasks);
  const finished = ended(v);
  const held = !finished && !!(v.pausedModules?.length || v.pausedTasks?.length);
  const expanded = !grouped.size || expandedRun === v.id;
  const children = tasks.filter(t => t.module).length;
  const modules = plan ? [] : v.modules || [];
  const completed = modules.reduce((n, m) => n + m.completed, 0);
  const blocked = modules.filter(m => m.state === "blocked").length;
  const verified = modules.length === grouped.size && modules.every(m => m.state === "integrated");
  const review = v.cells[audit];
  const reviewProblem = !plan && (review?.review?.blocker ||
    ["failed", "rejected", "checkpoint", "unverified"].includes(review?.state));
  const reviewLabel = plan ? `集成审查 #${audit + 1}`
    : reviewProblem ? "集成审查待处理" : verified ? "集成审查已核验"
    : !finished && review?.state === "busy" ? "集成审查中" : "集成审查未核验";
  const setReview = (n:number, next: Task["integration"]) =>
    edit(tasks.map((t,i)=>({...t,integration:i===n ? next : undefined})));
  function pauseButton(kind:"task"|"module", key:string, label:string) {
    const paused = (kind==="module" ? v.pausedModules : v.pausedTasks)?.includes(key);
    const available = v.cells.some(c => c.module &&
      (kind==="module" ? c.module.name === key : c.taskId===key));
    if (!handles || !available || !key) return null;
    const op = paused ? "恢复" : "暂停";
    return <button type="button" disabled={disabled} aria-pressed={!!paused}
      aria-label={op+label} onClick={()=>hold(kind,key,!paused)}>{op}</button>;
  }
  return <section aria-label="模块协作" className="module-panel">
    {grouped.size > 0 && (
      <button type="button" className="module-toggle" aria-controls={bodyId} aria-expanded={expanded}
        onClick={() => setExpandedRun(expanded ? undefined : v.id)}>
        <strong><CaretRight aria-hidden="true" />模块交付 · {grouped.size} 组</strong>
        <span>{modules.length ? `已交付 ${completed}/${children} 项` : `${children} 项`}</span>
        {integration && <span className={reviewProblem ? "problem" : undefined}>{reviewLabel}</span>}
        {blocked > 0 && <span className="problem">{blocked} 组待处理</span>}
        {held && <span className="module-holds">已暂停 {[
          v.pausedModules?.length && v.pausedModules.length + " 组",
          v.pausedTasks?.length && v.pausedTasks.length + " 项",
        ].filter(Boolean).join("、")}</span>}
        <span className="module-action">{expanded ? "收起" : "展开"}</span>
      </button>
    )}
    {warning && <p role="status" className="problem">{warning}</p>}
    <div id={bodyId} className="module-body" hidden={!expanded} key={v.id}>
    {[...grouped].map(([name,positions])=>{
      const leader = positions.find(i=>tasks[i].module?.owner);
      const status = v.modules?.find(m=>m.name===name);
      const stopped = finished && status && ["working", "pending", "paused"].includes(status.state);
      const paths = [...new Set(positions.flatMap(i=>tasks[i].writes))];
      const reads = [...new Set(positions.flatMap(i=>tasks[i].reads))];
      return <div className="module-group" key={name}>
        <div className="inline spaced">
          <b>{name} · 负责人 {leader==null ? "未指定" : member(tasks[leader])}</b>
          {!plan && status && <span title={status.version || "当前版本尚未形成"}>
            {stopped ? states.stopped : states[status.state] || status.state} · {status.completed}/{positions.length}
            {status.version && " · " + status.version.slice(0,8)}
          </span>}
          {pauseButton("module",name,"模块 "+name)}
        </div>
        <small>写入 {paths.join("、") || "无"} · 读取 {reads.join("、") || "无"}</small>
        {positions.map(i=><div className="inline spaced module-child" key={i}>
          <span>#{i+1} {tasks[i].title} · {member(tasks[i])}{i===leader && " · 接口核对"}</span>
          {pauseButton("task",tasks[i].taskId || "","子任务 "+(i+1))}
        </div>)}
      </div>;
    })}
    {integration && <p>集成审查 #{audit+1} · {member(tasks[audit])} · {integration.criterion || "待填写"}
      {integration.index && " · " + integration.index.path + " 对照 " + integration.index.exportModule + " 的全部输出"}
    </p>}
    {handles && !!grouped.size && <small>暂停只拦截新派发，执行中的任务可以完成。恢复模块会保留子任务自己的暂停。</small>}
    {plan && <details className="module-edit">
      <summary>调整模块与集成范围</summary>
      <p>留空可直接派发。每组末项的执行者负责核对接口并汇总风险，宿主会添加该组内的前置依赖。下方任务卡可改派成员。</p>
      <fieldset disabled={disabled}>
        {held && <p>请先恢复已暂停的模块和子任务，再修改分组。集成判据仍可编辑。</p>}
        {jobs.map(({t,i})=><label key={i}>#{i+1} {t.title} · {member(t)}
          <input maxLength={40} disabled={held} placeholder="模块名，留空直派" aria-label={"模块名 "+(i+1)}
            value={t.module?.name || ""} onChange={e=>{
              // Keep the editor open when the first group creates its own toggle.
              setExpandedRun(v.id);
              edit(assignModule(tasks,i,e.target.value));
            }}/>
        </label>)}
        {grouped.size>0 && <>
          <label>集成审查任务
            <select value={audit} onChange={e=>setReview(Number(e.target.value),integration || {criterion:""})}>
              <option value={-1}>选择独立审查任务</option>
              {reviews.map(({i,t})=><option key={i} value={i}>#{i+1} {t.title} · {member(t)}</option>)}
            </select>
          </label>
          {integration && <>
            <label>集成判据
              <textarea maxLength={600} rows={2} value={integration.criterion}
                onChange={e=>setReview(audit,{...integration,criterion:e.target.value})}/>
            </label>
            <label className="check-field">
              <input type="checkbox" checked={!!integration.index}
                onChange={e=>setReview(audit,{...integration,index:e.target.checked ? {path:"",exportModule:""} : undefined})}/>
              核对 JSON 索引与实际导出文件
            </label>
            {integration.index && <>
              <label>导出模块
                <select value={integration.index.exportModule}
                  onChange={e=>setReview(audit,{...integration,index:{...integration.index!,exportModule:e.target.value}})}>
                  <option value="">选择输出范围</option>
                  {[...grouped.keys()].map(n=><option key={n}>{n}</option>)}
                </select>
              </label>
              <label>索引文件
                <select value={integration.index.path} onChange={e=>setReview(audit,{...integration,
                  index:{...integration.index!,path:e.target.value}})}>
                  <option value="">选择已批准的输出</option>
                  {jobs.filter(j=>j.t.module).flatMap(j=>j.t.writes.filter(p=>/\.json$/i.test(p))
                    .map(path=><option key={j.i+path}>{path}</option>))}
                </select>
              </label>
              <small>索引须为相对路径的 JSON 字符串数组，逐项核对导出模块的写入清单。多余、缺失或重复条目都会被拦截。</small>
            </>}
          </>}
        </>}
        <button type="button" disabled={held} onClick={()=>edit(tasks.map(t=>({...t,module:undefined,integration:undefined})))}>
          恢复平级分工
        </button>
      </fieldset>
    </details>}
    </div>
  </section>;
}
