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
  Gear,
  PencilSimple,
} from "@phosphor-icons/react";
import { Sheet } from "./Theme";
import { recoveryMode } from "./recovery";
import {
  ended,
  phases,
  type Project,
  type Job,
  type Flow,
  type Access,
  levels,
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
  choose: (path: string, name: string, access?: Access) => void;
  close: () => void;
  selected?: string;
}) {
  const [path, set] = useState("");
  const [err, fail] = useState("");
  const [busy, wait] = useState(false);
  const openDir = async (p: string) => {
    if (!p.trim() || busy) return;
    wait(true);
    fail("");
    try {
      const result = await invoke<{ name: string; path: string }>("project_info", {
        path: p.trim().replace(/^"|"$/g, ""),
      });
      choose(result.path, result.name);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  };
  return (
    <Sheet
      title={selected ? `为「${selected}」选择项目` : "打开项目文件夹"}
      hint="会话按目录归组。项目文件保留在本机，权限和工作流可在项目设置中调整。"
      onClose={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button className="strong" disabled={!path.trim() || busy} onClick={() => void openDir(path)}>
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
            onKeyDown={(e) => { if (e.key === "Enter") void openDir(path); }}
          />
          <button className="soft" disabled={busy} onClick={async () => {
            try {
              const result = await invoke<string | null>("choose_project");
              if (typeof result === "string") { set(result); fail(""); }
            } catch (e) { fail(String(e)); }
          }}>
            <FolderOpen /> 浏览
          </button>
        </div>
      </div>
      {err && <p role="alert">{err}</p>}
      {projects.length > 0 && <>
        <h3>已有项目</h3>
        {projects.map((p) => (
          <button key={p.id} disabled={busy} className="path-choice" onClick={() => void openDir(p.path)}>
            <Folder size={21} />
            <span><strong>{p.name}</strong><small>{p.path}</small></span>
          </button>
        ))}
      </>}
    </Sheet>
  );
}

export function ProjectConfigSheet({
  project,
  workflows,
  close,
  save,
}: {
  project: Project;
  workflows: Flow[];
  close: () => void;
  save: (project: Project) => void;
}) {
  const [name, setName] = useState(project.name);
  const [permission, setPermission] = useState<Access>(project.config.permission || "read");
  const [flowId, setFlowId] = useState(project.config.flowId);
  const [error, setError] = useState("");
  const submit = () => {
    const nextName = name.trim();
    if (!nextName) { setError("项目名称不能为空"); return; }
    const flow = workflows.find((item) => item.id === flowId) || workflows[0];
    save({ ...project, name: nextName, config: { ...project.config, permission, flowId: flow?.id || flowId } });
  };
  return (
    <Sheet title={`项目设置 · ${project.name}`} hint="这里修改项目显示名称、默认工作流和本地任务权限。历史会话与已完成结果会保留。" onClose={close} footer={<><button onClick={close}>取消</button><button className="strong" onClick={submit}>保存设置</button></>}>
      <div className="project-config-sheet">
        <label>项目名称<input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <label>默认工作流<select value={flowId} onChange={(e) => setFlowId(e.target.value)}>{workflows.map((flow) => <option key={flow.id} value={flow.id}>{flow.title}</option>)}</select></label>
        <label>项目权限<select value={permission} onChange={(e) => setPermission(e.target.value as Access)}>{Object.entries(levels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>项目目录<input value={project.path} readOnly /></label>
        {error && <p role="alert">{error}</p>}
      </div>
    </Sheet>
  );
}

export type Room = {
  id: string;
  projectId?: string;
  title?: string;
  seed?: string;
  job?: Job;
  jobHistory?: Job[];
  workflow?: Flow;
};

function RoomMenu({ onRename, onDelete }: { onRename: () => void; onDelete: () => void }) {
  return <div className="room-menu" role="menu">
    <button onClick={onRename}><PencilSimple size={13} />重命名会话</button>
    <button onClick={onDelete}><Trash size={13} />删除会话</button>
  </div>;
}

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
  onConfigureProject,
  onOpenDirectory,
  onRenameRoom,
  onDeleteRoom,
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
  onConfigureProject?: (project: Project) => void;
  onOpenDirectory?: (project: Project) => void;
  onRenameRoom: (room: Room) => void;
  onDeleteRoom: (room: Room) => void;
  disabled: boolean;
}) {
  const [menu, setMenu] = useState("");
  const selectedRoom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setMenu("");
    selectedRoom.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const closeMenu = () => setMenu("");
  return <>
    {projects.map((project) => {
      const items = rooms.filter((room) => room.projectId === project.id);
      const defaultFlow = projectDefault(project, workflows);
      const ongoing = items.some((room) => room.job && !ended(room.job.view));
      const projectContextMenu = menu === `project:${project.id}:context`;
      const projectOptionsMenu = menu === `project:${project.id}:options`;
      const projectMenu = projectContextMenu || projectOptionsMenu;
      return <div className="project-folder" key={project.id}>
        <div className="folder-top" onContextMenu={(event) => { event.preventDefault(); setMenu(`project:${project.id}:context`); }}>
          <button title={project.path} className="fold" aria-expanded={!project.folded} aria-label={`展开或收起 ${project.name}`} onClick={() => onFold(project)}>
            <CaretDown className={project.folded ? "folded" : ""} size={12} />
            {project.folded ? <Folder size={16} /> : <FolderOpen size={16} />}
            <span>{project.name}</span>
          </button>
          <button disabled={disabled} title="新建项目任务" aria-label={`新任务 ${project.name}`} onClick={() => onNew(project)}><Plus /></button>
          <button title="文件夹选项" aria-label={`文件夹选项 ${project.name}`} onClick={() => setMenu(projectOptionsMenu ? "" : `project:${project.id}:options`)}><DotsThree size={18} weight="bold" /></button>
        </div>
        {projectMenu && <div className={`folder-menu ${projectContextMenu ? "project-context-menu" : "project-options-menu"}`} onMouseLeave={closeMenu}>
          {projectContextMenu && <>
            <small>{project.path}</small>
            {onConfigureProject && <button disabled={disabled} onClick={() => { closeMenu(); onConfigureProject(project); }}><Gear size={13} />配置项目</button>}
            {onOpenDirectory && <button disabled={disabled} onClick={() => { closeMenu(); onOpenDirectory(project); }}><FolderOpen size={13} />打开项目目录</button>}
            <button disabled={disabled || ongoing} onClick={() => { closeMenu(); onForget(project); }}><Trash size={13} />{ongoing ? "请先结束任务" : "移除项目"}</button>
          </>}
          {projectOptionsMenu && <label className="project-flow-default">新任务默认工作流<select aria-label={`默认工作流 ${project.name}`} value={defaultFlow.id} disabled={disabled} onChange={(e) => { const flow = workflows.find((item) => item.id === e.target.value); if (flow) onDefault(project, flow); }}>{workflows.map((flow) => <option key={flow.id} value={flow.id}>{flow.title}</option>)}</select></label>}
        </div>}
        {!project.folded && items.map((room) => {
          const activeRoom = room.id === active;
          const roomMenu = menu === `room:${room.id}`;
          const goalLine = room.job?.spec.goal.split(/\r?\n/).find((line) => line.trim())?.trim();
          const label = room.title?.trim() || goalLine || (room.seed?.trim() ? `草稿 · ${room.seed.trim()}` : "新项目任务");
          const historyTurns = [
            ...(room.jobHistory || []).flatMap((item) => item.view.conversation || []),
            ...(room.job?.view.conversation || []),
          ].filter((turn, index, all) =>
            all.findIndex((other) => other.time === turn.time && other.role === turn.role && other.text === turn.text) === index,
          ).sort((a, b) => a.time - b.time);
          const current = activeRoom && room.workflow ? workflowForRoom(room.workflow, workflows, room.id) : room.workflow || defaultFlow;
          const recover = room.job && recoveryMode(room.job.view);
          const caption = (room.job?.spec.title || current.title) + (recover === "plan" ? " · 可恢复" : recover ? " · 可重跑" : "");
          return <div className={`project-entry ${activeRoom ? "active" : ""}`} key={room.id} data-room={room.id} ref={activeRoom ? selectedRoom : undefined} onContextMenu={(event) => { event.preventDefault(); setMenu(`room:${room.id}`); }}>
            <button disabled={disabled} className={`project-room ${activeRoom ? "chosen" : ""}`} onClick={() => onVisit(room.id)} aria-label={label} title={`${label} · ${caption}`}>
              {room.job && !ended(room.job.view) ? <span className="activity-dot" title={phases[room.job.view.status]} /> : recover ? <ArrowCounterClockwise size={15} aria-label={recover === "plan" ? "可恢复计划" : "可复用任务清单"} /> : room.job ? <Files size={14} /> : <PaperPlaneTilt size={14} />}
              <span>{label}</span>
            </button>
            {activeRoom && !room.job ? <select className="room-flow" disabled={disabled} aria-label={`会话工作流 ${project.name}`} value={current.id} title="仅切换当前会话的工作流" onChange={(e) => { const flow = workflows.find((item) => item.id === e.target.value); if (flow) onWorkflow(room.id, flow); }}>{current.id.startsWith("saved-") && <option value={current.id}>{current.title} · 会话版本</option>}{workflows.map((flow) => <option key={flow.id} value={flow.id}>{flow.title}</option>)}</select> : <button disabled={disabled} className="room-flow" title={caption} aria-label={`打开 ${caption} · ${label}`} onClick={() => onVisit(room.id)}>{caption}</button>}
            {activeRoom && historyTurns.length ? (
              <details className="room-history">
                <summary>会话历史 · {historyTurns.length}</summary>
                <div className="room-history-list">
                  {historyTurns.map((turn, index) => (
                    <div key={`${turn.time}-${index}`} className={turn.role === "user" ? "user" : "agent"} title={turn.text}>
                      <b>{turn.role === "user" ? "你" : turn.agent || "主控"}</b>
                      <span>{turn.text.replace(/\s+/g, " ").trim().slice(0, 72)}{turn.text.trim().length > 72 ? "…" : ""}</span>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
            {roomMenu && <RoomMenu onRename={() => { closeMenu(); onRenameRoom(room); }} onDelete={() => { closeMenu(); onDeleteRoom(room); }} />}
          </div>;
        })}
      </div>;
    })}
  </>;
}
