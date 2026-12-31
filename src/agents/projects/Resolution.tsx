import { useState } from "react";
import { levels, taskAccess, needsFullAccess, type Cell, type Failure, type Spec, type View } from "./schema";
import { Play, WarningCircle } from "@phosphor-icons/react";
import { Sheet } from "./Theme";

export const failureLabels: Record<Failure["kind"], string> = {
  defect: "实现缺陷", testEvidence: "缺少测试条件", clarify: "待定位或澄清",
  technical: "编辑受阻",
  protocol: "交付格式不合规", permission: "权限或前置条件失效", handoff: "交接不完整",
  unknown: "投递结果待核", cancelled: "已取消", independentReview: "缺少独立审查",
  counterexample: "异常情况测试待核验",
};
const actions: Record<string,string> = {
  retest: "补验当前交付", repair: "请原作者修订", takeover: "授权主控代写",
  save: "保留报告并重新规划",
  restart: "重新开始",
};

export function reviewOutcome(cell: Cell) {
  if (cell.state === "failed") return "执行失败";
  if (cell.state === "rejected" || cell.review?.decision === "rework") return "已退回";
  if (cell.review?.blocker) return failureLabels[cell.review.blocker];
  if (cell.review?.decision === "escalate") return "审查待澄清";
  return "待核验";
}
export function Issues({ items }: { items: Failure[] }) {
  return <>{items.map((issue,i) => (
    <details key={i} className="proof">
      <summary>第 {issue.stage} 阶段 · {failureLabels[issue.kind]} · {issue.owner}</summary>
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

export function Resolution({ view, spec, disabled, resolve, decision, choose }: ResolutionProps & {
  decision: string; choose: (action: string) => void;
}) {
  const [extra, select] = useState<string[]>([]);
  const writers = view.cells.flatMap((cell, i) =>
    cell.enabled && cell.writes.length && cell.attempt && cell.taskId ? [{ cell, i, id: cell.taskId }] : []);
  const required = new Set(view.failures?.flatMap(f => f.tasks));
  const fixed = new Set(writers.filter(({ id }) => required.has(id)).map(({ id }) => id));
  const available = (view.resolutionActions ?? []).filter(action => action !== "continue");
  function actionName(action:string) {
    if (action.startsWith("reviewer-")) return "由 " + spec.members[Number(action.split("-")[1])-1]?.label + " 复审";
    return actions[action];
  }
  const writing = decision === "repair" || decision === "takeover";
  const missing = [...new Set(view.cells.flatMap(c => c.enabled === false ? [] : [
    ...(c.gaps ?? []),
    ...(c.review && (c.review.blocker || c.state === "unverified") ? c.review.unverified ?? [] : []),
  ]))];
  return <section className="precondition-panel resolution-panel" aria-label="解除阻塞" tabIndex={-1}>
    <strong>待处理 · 已释放模型名额，仍保留候选和目录锁</strong>
    {!!missing.length && <div className="review-gaps">
      <b>待核验事项</b>
      {missing.map((text, i) => <p key={i}>{text}</p>)}
      {spec.test === "static" && view.tests.some(p => p.current && !p.skipped) &&
        <small>当前仅做静态检查。若需要运行证据，可让主控重新规划测试，运行前会单独申请授权。</small>}
    </div>}
    {view.previewWritten && <p className="caption">改动已写入，尚未通过验收。修订或补验前会核对并尝试撤回本地写入。</p>}
    <Issues items={view.failures ?? []} />
    {decision && <div>
      <p>{decision === "restart" ? "保留本轮报告与各模型记忆，撤回未验收预览并释放目录。可调整分工，重新批准后从第一项执行，可能重复计费。" :
        decision === "save" ? "撤回预览并释放目录。重新载入计划后需要再次批准。" :
        decision.startsWith("reviewer-") ? "保留候选与运行测试，重新派发审查及受影响的后续任务。" :
        writing ? "仅授权本批修订。关联读写链与复验任务会一并重跑，未关联的交付保留。" :
        "保留实现结果并重做受影响的检查，外部测试仍需逐次授权。"}</p>
      {writing && <fieldset className="resolution-writers">
        <legend>选择修订任务 · 已选 {fixed.size + extra.length} / {writers.length}</legend>
        {writers.map(({ cell, i, id }) => (
          <label key={id} className="resolution-writer">
            <input type="checkbox" disabled={disabled || fixed.has(id)}
              checked={fixed.has(id) || extra.includes(id)}
              onChange={e=>select(e.target.checked ? [...extra,id] : extra.filter(key=>key!==id))} />
            <span>
              <strong>#{i+1} {cell.title}{fixed.has(id) && " · 必选"}</strong>
              <small className="resolution-paths">{cell.writes.join("、")}</small>
            </span>
          </label>
        ))}
      </fieldset>}
      <div className="resolution-actions">
        <button className="soft" disabled={disabled} onClick={() => { choose(""); select([]); }}>返回</button>
        <button className="strong" disabled={disabled || (writing && !fixed.size && !extra.length)}
          onClick={() => resolve(decision,extra)}>确认{actionName(decision)}</button>
      </div>
    </div>}
    {!decision && <div className="resolution-actions">{[...available,"restart","save"].map(action =>
      <button className="soft" key={action} disabled={disabled} onClick={() => choose(action)}>{actionName(action)}</button>)}</div>}
  </section>;
}
