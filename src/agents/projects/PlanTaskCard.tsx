import { useId, type ReactNode } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { Portrait } from "../Portrait";
import { describeRoute } from "../engines";
import { mark } from "./Theme";
import { permissionProblem } from "./deliveryMode";
import { absolutePath, levels, needsFullAccess, taskAccess, type Access, type Spec, type Task } from "./schema";

function paths(items: string[]) {
  if (!items.length) return "无";
  const outside = items.filter(absolutePath).length;
  const names = items.length <= 2 ? items.join("、") : "";
  const compact = !names || names.length > 42;
  if (compact && outside === items.length) return "外部文件 " + outside + " 项";
  const summary = compact ? items.length + " 项" : names;
  return outside ? summary + "（外部 " + outside + " 项）" : summary;
}

export function PlanTaskCard({ index, task, state, spec, reuse, rerunReason, loading, expanded, onToggle, onChange, children }: {
  index: number;
  task: Task;
  state: string;
  spec: Spec;
  reuse: string[];
  rerunReason?: string;
  loading: boolean;
  expanded: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<Task>) => void;
  children: ReactNode;
}) {
  const detailsId = useId();
  const number = index + 1;
  const phase = spec.stages[task.stage - 1];
  const member = spec.members[task.model - 1];
  const pinned = phase.pinned > 0 || phase.kind === "summary";
  const keep = reuse.includes(task.taskId || "");
  const enabled = task.enabled !== false;
  const planned = taskAccess(spec, { ...task, access: undefined }, member);
  const access = taskAccess(spec, task, member);
  const fullRequired = needsFullAccess(task);
  const problem = permissionProblem(spec, task);
  const review = task.highRisk ? "高风险，需独立审查" : task.independentRequired ? "需独立审查" : "";

  return (
    <div className="task-card plan-task" data-task={index} data-state={state} style={mark(member.route)}>
      <div className="plan-task-header">
        <button type="button" className="plan-task-toggle" aria-expanded={expanded} aria-controls={detailsId}
          aria-label={"任务 " + number + " 详情 · " + task.title} aria-describedby={detailsId + "-scope"}
          title={expanded ? "收起任务详情" : "展开任务详情"} onClick={onToggle}>
          <CaretRight className="chevron" size={14} aria-hidden="true" />
          <Portrait route={member.route} size={34} />
          <span className="flex-text">
            <strong>#{number}　{task.title}</strong>
            <small id={detailsId + "-scope"} className="task-scope-summary">
              {!enabled && "本轮停用 · "}
              {task.reads.length > 0 && "读取 " + paths(task.reads) + " · "}
              {"写入 " + paths(task.writes)}
              {access === "full" && " · 可补读外部文件"}
            </small>
          </span>
        </button>
        {keep ? (
          <small className="plan-task-reused">复核已有成果 · {member.label} · {levels[access]}</small>
        ) : (
          <div className="task-assignment-controls">
            <label className="task-enable">
              <input type="checkbox" aria-label={"本轮执行任务 " + number} disabled={pinned || loading}
                checked={enabled} onChange={e => onChange({
                  enabled: e.target.checked,
                  why: e.target.checked ? "用户重新纳入本轮执行" : "用户暂不执行，可在下一轮重新启用",
                })} />
              本轮执行
            </label>
            <label>
              执行模型
              <select aria-label={"任务模型 " + number} disabled={pinned || loading || !enabled}
                title={member.label + " · " + describeRoute(member.route)} value={task.model}
                onChange={e => onChange({ model: Number(e.target.value), why: reuse.length ? task.why : "用户手动指定" })}>
                {spec.members.map((candidate, j) => {
                  const cap = taskAccess(spec, { ...task, access: "full" }, candidate);
                  return (
                    <option key={candidate.route.id} value={j + 1} disabled={fullRequired && cap !== "full"}>
                      {candidate.label} · {describeRoute(candidate.route)} · 上限{levels[cap]}
                    </option>
                  );
                })}
              </select>
            </label>
            <label>
              任务权限
              <select aria-label={"任务权限 " + number} disabled={loading || !enabled || (pinned && planned !== "full")}
                value={access} onChange={e => onChange({ access: e.target.value as Access, why: "用户手动指定任务权限" })}>
                {Object.entries(levels).map(([id, label]) => {
                  const allowed = taskAccess(spec, { ...task, access: id as Access }, member) === id;
                  return (
                    <option key={id} value={id} disabled={!allowed}>
                      {label}{!allowed ? " · 超出上限" : ""}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>
        )}
      </div>
      {rerunReason && <small className="permission-warning rerun-reason">
        {enabled ? "需重跑" : "已停用"} · {rerunReason}
      </small>}
      {(review || !!task.commands?.length) && (
        <small className="permission-warning">
          {[review, task.commands?.length ? task.commands.length + " 条本机命令待确认" : ""].filter(Boolean).join(" · ")}
        </small>
      )}
      {problem && <small className="permission-warning" role="note">{problem}</small>}
      {!keep && !fullRequired && !task.writes.length && task.access && access !== "read" && (
        <small className="permission-warning" role="note">
          无写入路径，当前审核权限为“{levels[access]}”。原计划建议“{levels[planned]}”，请确认确有命令或文件写入需求。
        </small>
      )}
      <div id={detailsId} className="plan-task-details" hidden={!expanded}>{children}</div>
    </div>
  );
}
