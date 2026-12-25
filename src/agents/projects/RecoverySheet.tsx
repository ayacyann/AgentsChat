import { useState } from "react";
import { describeRoute } from "../engines";
import { Sheet } from "./Theme";
import { levels, checks, taskAccess, type Task } from "./schema";
import type { recoverAssignments } from "./recovery";

export function RecoverySheet({
  plan,
  separate,
  busy,
  close,
  confirm,
  error,
  settings,
}: {
  plan: ReturnType<typeof recoverAssignments>;
  separate: boolean;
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
        model === previous
          ? task.why
          : pinned
            ? "恢复时按当前阶段绑定指定"
            : "恢复时手动改派",
    };
  });
  const missing = tasks.some((t) => !spec.members[t.model - 1]);
  return (
    <Sheet
      title={separate ? "按原计划新建一轮" : "核对恢复范围"}
      hint={
        separate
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
            {busy ? "检查项目中…" : separate ? "载入计划" : "从中断点继续"}
          </button>
        </>
      }
    >
      <strong>
        {spec.title} · {entries.length} 项任务
      </strong>
      <div className="caption mono-path">{spec.root}</div>
      {separate && (
        <p className="recovery-hint">
          旧会话只保留了记录。新一轮会从第一项开始，可能重复请求并消耗额度，请先核对已有文件。
        </p>
      )}
      {!separate && (
        <p className="recovery-hint">
          已完成任务会保留为历史记录，未完成任务从中断阶段继续。候选文件不会绕过新的权限检查，继续前请核对项目目录。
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
                #{i + 1}　{task.title}
              </b>
              {(!previous || tasks[i].model !== previous) && (
                <small>
                  原执行者 · {original.label} · {describeRoute(original.route)}
                </small>
              )}
              <select
                aria-label={"恢复任务模型 " + (i + 1)}
                disabled={!!pinned || busy}
                value={tasks[i].model}
                onChange={(e) =>
                  choose({ ...choices, [i]: Number(e.target.value) })
                }
              >
                <option value={0} disabled>
                  选择执行者
                </option>
                {spec.members.map((m, n) => (
                  <option value={n + 1} key={m.route.id}>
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
