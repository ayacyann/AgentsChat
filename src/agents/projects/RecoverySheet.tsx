import { useState } from "react";
import { describeRoute } from "../engines";
import { Sheet } from "./Theme";
import { levels, checks, taskAccess, needsFullAccess, type Task } from "./schema";
import type { recoverAssignments } from "./recovery";

export function RecoverySheet({
  plan,
  reviewFirst,
  reuse,
  busy,
  close,
  confirm,
  error,
  settings,
}: {
  plan: ReturnType<typeof recoverAssignments>;
  reviewFirst: boolean;
  reuse?: string[];
  busy: boolean;
  close: () => void;
  settings: () => void;
  confirm: (tasks: Task[]) => void;
  error: string;
}) {
  const { spec, entries, problem } = plan;
  const [choices, choose] = useState<Record<number, number>>({});
  const tasks = entries.map(({ i, task, pinned, previous }) => {
    const model = pinned || choices[i] || previous;
    return {
      ...task,
      model,
      why:
        model === previous || reuse
          ? task.why
          : pinned
            ? "恢复时按当前阶段绑定指定"
            : "恢复时手动改派",
    };
  });
  const missing = tasks.some((t) => !spec.members[t.model - 1]);
  const approval = reviewFirst || tasks.some((t, i) => t.model !== entries[i].previous);
  return (
    <Sheet
      title={reuse ? "继续执行 · 核对分工" : approval ? "核对变更并载入计划" : "核对恢复范围"}
      hint={
        approval
          ? "只载入计划，批准前不会调用模型、执行测试或改写项目文件。"
          : "继续执行会重新检查当前目录和权限，并保留每个 Agent 已返回的公开答复。"
      }
      onClose={() => {
        if (!busy) close();
      }}
      footer={
        <>
          <button disabled={busy} onClick={close}>
            取消
          </button>
          <button disabled={busy} className="soft" onClick={settings}>
            项目设置
          </button>
          <button
            className="strong"
            onClick={() => confirm(tasks)}
            disabled={busy || !!problem || missing}
          >
            {busy ? "检查项目中…" : approval ? "载入计划" : "确认从头执行"}
          </button>
        </>
      }
    >
      <strong>
        {spec.title} · {entries.length} 项任务
      </strong>
      <div className="caption mono-path">{spec.root}</div>
      <p className="caption">改派后使用所选模型在本会话中的记忆，原模型记忆会保留。{spec.brief?.compact && "本轮启用了短交接，不会传入历史记忆。"}</p>
      {reuse && <p className="recovery-hint">
        将核对 {reuse.length} 项只读成果。失效的成果会列入重跑，文件候选、测试和审查会重新执行，可能再次计费。若原请求回执不明，请先核对供应商记录。
      </p>}
      {approval && (
        <p className="recovery-hint">
          原轮记录保留在本房间历史中。请核对本次成员、权限、交接版本和文件范围，再批准新一轮任务。
        </p>
      )}
      {!approval && (
        <p className="recovery-hint">
          原交付保留在历史记录中，本轮从第一项重新执行并重新验证，可能重复消耗额度。请先核对项目目录。
        </p>
      )}
      {problem ? (
        <p role="alert">{problem}</p>
      ) : (
        <>
          <p className="caption">
            沿用原工作流。使用当前项目的模型池和权限，主控为{" "}
            {spec.members[0].label}，项目{levels[spec.permission]}，
            {spec.rules.length} 条模块规则，{checks[spec.test]}。
          </p>
          {missing && (
            <p role="alert">
              原通道已移除或连接已改变，请为下列任务手动选择执行者。
            </p>
          )}
          {entries.map(({ i, task, original, pinned, previous }) => (
            <label key={i} className="recovery-entry">
              <b>
                #{i + 1}　{task.title}{reuse?.includes(task.taskId || "") && (previous && previous === tasks[i].model ? " · 待核对复用" : " · 需重新执行")}
              </b>
              {(!previous || tasks[i].model !== previous) && (
                <small>
                  原执行者 · {original.label} · {describeRoute(original.route)}
                </small>
              )}
              <select
                aria-label={"恢复任务模型 " + (i + 1)}
                disabled={!!pinned || busy || (!!previous && reuse?.includes(task.taskId || ""))}
                value={tasks[i].model}
                onChange={(e) =>
                  choose({ ...choices, [i]: Number(e.target.value) })
                }
              >
                <option value={0} disabled>
                  选择执行者
                </option>
                {spec.members.map((m, n) => (
                  <option value={n + 1} key={m.route.id}
                    disabled={needsFullAccess(task) && taskAccess(spec, { ...task, access: undefined }, m) !== "full"}>
                    {m.label} · {describeRoute(m.route)} · 上限
                    {levels[taskAccess(spec, task, m)]}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </Sheet>
  );
}
