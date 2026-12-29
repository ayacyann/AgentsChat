import { useState } from "react";
import { levels, taskAccess, needsFullAccess, type Failure, type Spec, type View } from "./schema";
import { Play, WarningCircle } from "@phosphor-icons/react";
import { Sheet } from "./Theme";

const labels: Record<Failure["kind"], string> = {
  defect: "实现缺陷", testEvidence: "缺少测试条件", clarify: "待定位或澄清",
  technical: "编辑受阻",
  protocol: "交付格式不合规", permission: "权限或前置条件失效", handoff: "交接不完整",
  unknown: "投递结果待核", cancelled: "已取消", independentReview: "缺少独立审查",
  counterexample: "反例待核",
};
const actions: Record<string,string> = {
  retest: "补验当前交付", repair: "请原作者修订", takeover: "授权主控代写",
  save: "保留报告并重新规划",
  restart: "重新开始",
};
export function Issues({ items }: { items: Failure[] }) {
  return <>{items.map((issue,i) => (
    <details key={i} className="proof">
      <summary>第 {issue.stage} 阶段 · {labels[issue.kind]} · {issue.owner}</summary>
      <p>{issue.next} {issue.paths.join("、")}</p>
      <small>候选 {issue.snapshotId.slice(0,10)} {issue.evidenceId && " · 证据 " + issue.evidenceId.slice(0,8)}</small>
      <pre>{issue.detail}</pre>
    </details>
  ))}</>;
}
type ResolutionProps = {
  spec: Spec;
  view: View; disabled: boolean; resolve: (action:string, tasks:string[], assignments?:Record<string,number>)=>void;
};

// Only an explicit confirmation may retry a request. Keep the trigger in the
// fixed action bar and let the dialog body scroll independently of its footer.
export function ContinueExecution({ view, spec, disabled, resolve, error, busy }: ResolutionProps & {
  error: string;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [choices, assign] = useState<Record<string, number>>({});
  const uncertain = view.failures?.some(f => f.kind === "unknown");
  const close = () => {
    if (busy) return;
    setOpen(false);
    setSubmitted(false);
    assign({});
  };
  return <>
    <button type="button" className="strong" disabled={disabled} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>
      <Play weight="fill" />继续执行
    </button>
    {open && <Sheet title="继续执行 · 核对分工" onClose={close}
      footer={<>
        <button type="button" className="soft" disabled={busy} onClick={close}>返回</button>
        <button type="button" className="strong" disabled={disabled}
          onClick={() => { setSubmitted(true); resolve("continue", [], choices); }}>确认继续执行</button>
      </>}>
      <div className="continue-review">
        <p>保留有效成果，重试失败项及受影响的后续任务。改派后使用所选模型在本会话中的记忆，原模型的记忆仍会保留。</p>
        {uncertain ? <p role="alert"><WarningCircle size={17} />
          原请求可能已执行或计费。请先核对供应商记录，确认继续将重新请求。
        </p> : <p className="caption">重试可能再次计费。</p>}
        {view.cells.map((cell, i) => {
          const id = cell.taskId;
          if (!id || !cell.enabled || !["failed","unverified","rejected","checkpoint","pending","queued"].includes(cell.state)) return null;
          const phase = spec.stages[cell.stage - 1];
          const pinned = phase.kind === "summary" || !!phase.pinned;
          return <label key={id} className="recovery-entry">
            <b>#{i+1} {cell.title}</b>
            {pinned && <small>已绑定，重新开始可调整项目设置</small>}
            <select aria-label={"继续任务模型 " + (i+1)} disabled={disabled || pinned}
              value={choices[id] ?? cell.model}
              onChange={e => assign({...choices, [id]: Number(e.target.value)})}>
              {spec.members.map((m,n) => {
                const access = taskAccess(spec,cell,m);
                const blocked = (needsFullAccess(cell) && access !== "full") ||
                  (cell.writes.length > 0 && access === "read") ||
                  (phase.kind === "test" && spec.test !== "static" && access !== "full");
                return <option value={n+1} key={n} disabled={blocked}>{m.label} · {levels[access]}{blocked ? "（权限不足）" : ""}</option>;
              })}
            </select>
          </label>;
        })}
        {submitted && error && <p role="alert">{error}</p>}
      </div>
    </Sheet>}
  </>;
}

export function Resolution({ view, spec, disabled, resolve }: ResolutionProps) {
  const [decision, choose] = useState("");
  const [extra, select] = useState<string[]>([]);
  const fixed = new Set(view.failures?.flatMap(f => f.tasks));
  const available = (view.resolutionActions ?? []).filter(action => action !== "continue");
  function actionName(action:string) {
    if (action.startsWith("reviewer-")) return "由 " + spec.members[Number(action.split("-")[1])-1]?.label + " 复审";
    return actions[action];
  }
  const writing = decision === "repair" || decision === "takeover";
  return <section className="precondition-panel" aria-label="解除阻塞">
    <strong>待处理 · 已释放模型名额，仍保留候选和目录锁</strong>
    <Issues items={view.failures ?? []} />
    {decision && <div>
      <p>{decision === "restart" ? "保留本轮报告与各模型记忆，撤回未验收预览并释放目录。可调整分工，重新批准后从第一项执行，可能重复计费。" :
        decision === "save" ? "撤回预览并释放目录。重新载入计划后需要再次批准。" :
        decision.startsWith("reviewer-") ? "保留候选与运行测试，重新派发审查及受影响的后续任务。" :
        writing ? "仅授权本批修订。关联读写链与复验任务会一并重跑，未关联的交付保留。" :
        "保留实现结果并重做受影响的检查，外部测试仍需逐次授权。"}</p>
      {writing && view.cells.map((cell,i) => cell.enabled && cell.writes.length && cell.attempt && cell.taskId ?
        <label key={cell.taskId} className="inline">
          <input type="checkbox" disabled={fixed.has(cell.taskId)}
            checked={fixed.has(cell.taskId) || extra.includes(cell.taskId)}
            onChange={e => select(e.target.checked ? [...extra,cell.taskId!] : extra.filter(id => id !== cell.taskId))} />
          #{i+1} {cell.title} · {cell.writes.join("、")}
        </label> : null)}
      <div className="resolution-actions">
        <button className="soft" onClick={() => choose("")}>返回</button>
        <button className="strong" disabled={disabled || (writing && !fixed.size && !extra.length)}
          onClick={() => resolve(decision,extra)}>确认{actionName(decision)}</button>
      </div>
    </div>}
    {!decision && <div className="resolution-actions">{[...available,"restart","save"].map(action =>
      <button className="soft" key={action} disabled={disabled} onClick={() => choose(action)}>{actionName(action)}</button>)}</div>}
  </section>;
}
