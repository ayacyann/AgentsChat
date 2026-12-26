import { useState } from "react";
import type { Failure, Spec, View } from "./schema";

const labels: Record<Failure["kind"], string> = {
  defect: "实现缺陷", testEvidence: "缺少测试条件", clarify: "待定位或澄清",
  protocol: "交付格式不合规", permission: "权限或前置条件失效", handoff: "交接不完整",
  unknown: "投递结果待核", cancelled: "已取消", independentReview: "缺少独立审查",
  counterexample: "反例待核",
};
const actions: Record<string,string> = {
  retest: "补验当前交付", repair: "请原作者修订", takeover: "授权主控代写",
  save: "保留报告并重新规划",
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
export function Resolution({ view, spec, disabled, resolve }: {
  spec: Spec;
  view: View; disabled: boolean; resolve: (action:string, tasks:string[])=>void;
}) {
  const [decision, choose] = useState("");
  const [extra, select] = useState<string[]>([]);
  const fixed = new Set(view.failures?.flatMap(f => f.tasks));
  const available = view.resolutionActions ?? [];
  function actionName(action:string) {
    if (action.startsWith("reviewer-")) return "由 " + spec.members[Number(action.split("-")[1])-1]?.label + " 复审";
    return actions[action];
  }
  const writing = decision === "repair" || decision === "takeover";
  return <section className="precondition-panel" aria-label="解除阻塞">
    <strong>待处理 · 已释放模型名额，仍保留候选和目录锁</strong>
    <Issues items={view.failures ?? []} />
    {decision && <div>
      <p>{decision === "save" ? "撤回预览并释放目录。重新载入计划后需要再次批准。" :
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
      <button className="soft" onClick={() => choose("")}>返回</button>
      <button className="strong" disabled={disabled || (writing && !fixed.size && !extra.length)}
        onClick={() => resolve(decision,extra)}>确认{actionName(decision)}</button>
    </div>}
    {!decision && [...available,"save"].map(action =>
      <button className="soft" key={action} disabled={disabled} onClick={() => choose(action)}>{actionName(action)}</button>)}
  </section>;
}
