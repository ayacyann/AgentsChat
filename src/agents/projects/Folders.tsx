import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CaretDown,
  Folder,
  FolderOpen,
  Plus,
  Trash,
  Files,
  PaperPlaneTilt,
  ArrowCounterClockwise,
  DotsThree,
} from "@phosphor-icons/react";
import { Sheet } from "./Theme";
import { recoveryMode } from "./recovery";
import {
  ended,
  phases,
  type Project,
  type Job,
  type Flow,
  projectDefault,
  workflowForRoom,
} from "./schema";

export function FolderPicker({
  projects,
  choose,
  close,
  selected,
}: {
  projects: Project[];
  choose: (path: string, name: string) => void;
  close: () => void;
  selected?: string;
}) {
  const [path, set] = useState(""),
    [err, fail] = useState(""),
    [busy, wait] = useState(false);
  const openDir = async (p: string) => {
    if (!p.trim() || busy) return;
    wait(true);
    fail("");
    try {
      const result = await invoke<{ name: string; path: string }>(
        "project_info",
        { path: p.trim().replace(/^"|"$/g, "") },
      );
      choose(result.path, result.name);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  };
  return (
    <Sheet
      title={selected ? "为「" + selected + "」选择项目" : "打开项目文件夹"}
      hint="会话按目录归组。选择后可设置成员和权限，默认只读。"
      onClose={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button
            className="strong"
            disabled={!path.trim() || busy}
            onClick={() => openDir(path)}
          >
            打开项目
          </button>
        </>
      }
    >
      <div className="folder-field">
        <label htmlFor="path-input">项目路径</label>
        <div className="inline">
          <input
            id="path-input"
            autoFocus
            placeholder="粘贴本机文件夹路径"
            value={path}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void openDir(path);
            }}
          />
          <button
            className="soft"
            disabled={busy}
            onClick={async () => {
              try {
                const result = await invoke<string | null>("choose_project");
                if (typeof result === "string") {
                  set(result);
                  fail("");
                }
              } catch (e) {
                fail(String(e));
              }
            }}
          >
            <FolderOpen />
            浏览
          </button>
        </div>
      </div>
      {err && <p role="alert">{err}</p>}
      {projects.length > 0 && (
        <>
          <h3>已有项目</h3>
          {projects.map((p) => (
            <button
              key={p.id}
              disabled={busy}
              className="path-choice"
              onClick={() => openDir(p.path)}
            >
              <Folder size={21} />
              <span>
                <strong>{p.name}</strong>
                <small>{p.path}</small>
              </span>
            </button>
          ))}
        </>
      )}
    </Sheet>
  );
}
export type Room = {
  id: string;
  projectId?: string;
  seed?: string;
  job?: Job;
  workflow?: Flow;
};
export function FolderList({
  projects,
  rooms,
  workflows,
  onWorkflow,
  onDefault,
  active,
  onVisit,
  onNew,
  onForget,
  onFold,
  disabled,
}: {
  projects: Project[];
  rooms: Room[];
  workflows: Flow[];
  onWorkflow: (id: string, flow: Flow) => void;
  onDefault: (p: Project, flow: Flow) => void;
  active: string;
  onVisit: (r: string) => void;
  onNew: (project: Project) => void;
  onForget: (project: Project) => void;
  onFold: (p: Project) => void;
  disabled: boolean;
}) {
  const [menu, toggle] = useState("");
  const selectedRoom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    toggle("");
    selectedRoom.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <>
      {projects.map((project) => {
        const items = rooms.filter((t) => t.projectId === project.id);
        const defaultFlow = projectDefault(project, workflows);
        const ongoing = items.some((t) => t.job && !ended(t.job.view));
        return (
          <div className="project-folder" key={project.id}>
            <div className="folder-top">
              <button
                title={project.path}
                className="fold"
                aria-expanded={!project.folded}
                aria-label={"展开或收起 " + project.name}
                onClick={() => onFold(project)}
              >
                <CaretDown
                  className={project.folded ? "folded" : ""}
                  size={12}
                />
                {project.folded ? (
                  <Folder size={16} />
                ) : (
                  <FolderOpen size={16} />
                )}
                <span>{project.name}</span>
              </button>
              <button
                disabled={disabled}
                title="新建项目任务"
                aria-label={"新任务 " + project.name}
                onClick={() => onNew(project)}
              >
                <Plus />
              </button>
              <button
                title="文件夹选项"
                aria-label={"文件夹选项 " + project.name}
                onClick={() => toggle(menu === project.id ? "" : project.id)}
              >
                <DotsThree size={18} weight="bold" />
              </button>
            </div>
            {menu === project.id && (
              <div className="folder-menu">
                <small>{project.path}</small>
                <label className="project-flow-default">
                  新任务默认工作流
                  <select
                    aria-label={"默认工作流 " + project.name}
                    value={defaultFlow.id}
                    disabled={disabled}
                    onChange={(e) => {
                      const flow = workflows.find(
                        (f) => f.id === e.target.value,
                      );
                      if (flow) onDefault(project, flow);
                    }}
                  >
                    {workflows.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={disabled || ongoing}
                  onClick={() => {
                    toggle("");
                    onForget(project);
                  }}
                >
                  <Trash size={13} />
                  {ongoing ? "请先结束任务" : "移除本机记录"}
                </button>
              </div>
            )}
            {!project.folded &&
              items.map((t) => {
                const activeRoom = t.id === active;
                const label =
                  t.job?.spec.goal ||
                  (t.seed?.trim() ? "草稿 · " + t.seed.trim() : "新项目任务");
                const current =
                  activeRoom && t.workflow
                    ? workflowForRoom(t.workflow, workflows, t.id)
                    : t.workflow || defaultFlow;
                const recover = t.job && recoveryMode(t.job.view);
                const caption =
                  (t.job?.spec.title || current.title) +
                  (recover === "plan"
                    ? " · 可恢复"
                    : recover
                      ? " · 可重跑"
                      : "");
                return (
                  <div
                    className={"project-entry " + (activeRoom ? "active" : "")}
                    key={t.id}
                    data-room={t.id}
                    ref={activeRoom ? selectedRoom : undefined}
                  >
                    <button
                      disabled={disabled}
                      className={"project-room " + (activeRoom ? "chosen" : "")}
                      onClick={() => onVisit(t.id)}
                      aria-label={label}
                      title={label + " · " + caption}
                    >
                      {t.job && !ended(t.job.view) ? (
                        <span
                          className="activity-dot"
                          title={phases[t.job.view.status]}
                        />
                      ) : recover ? (
                        <ArrowCounterClockwise
                          size={15}
                          aria-label={
                            recover === "plan" ? "可恢复计划" : "可复用任务清单"
                          }
                        />
                      ) : t.job ? (
                        <Files size={14} />
                      ) : (
                        <PaperPlaneTilt size={14} />
                      )}
                      <span>{label}</span>
                    </button>
                    {activeRoom && !t.job ? (
                      <select
                        className="room-flow"
                        disabled={disabled}
                        aria-label={"会话工作流 " + project.name}
                        value={current.id}
                        title="仅切换当前会话的工作流"
                        onChange={(e) => {
                          const flow = workflows.find(
                            (f) => f.id === e.target.value,
                          );
                          if (flow) onWorkflow(t.id, flow);
                        }}
                      >
                        {current.id.startsWith("saved-") && (
                          <option value={current.id}>
                            {current.title} · 会话版本
                          </option>
                        )}
                        {workflows.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.title}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        disabled={disabled}
                        className="room-flow"
                        title={caption}
                        aria-label={"打开 " + caption + " · " + label}
                        onClick={() => onVisit(t.id)}
                      >
                        {caption}
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        );
      })}
    </>
  );
}
