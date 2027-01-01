import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  CaretDown,
  Folder,
  FolderOpen,
  Plus,
  Trash,
  PaperPlaneTilt,
  CircleNotch,
  Clock,
  WarningCircle,
  Stop,
  DotsThree,
  Gear,
  PencilSimple,
  PushPin,
  MagnifyingGlass,
  X,
} from "@phosphor-icons/react";
import { Sheet } from "./Theme";
import { recoveryMode } from "./recovery";
import {
  ended,
  type Project,
  type Job,
  type Flow,
  type Access,
  levels,
  projectDefault,
  readStorage,
  workflowForRoom,
} from "./schema";
import {
  DEFAULT_AGENT_PROJECT_ID,
  DEFAULT_AGENT_PROJECT_NAME,
  defaultAgentRooms,
  sortProjectThreads,
  threadActivity,
  threadProjectId,
  type Row,
  type ThreadActivityState,
} from "../sessions";

const DEFAULT_PROJECT_FOLDED_STORAGE_KEY = "agentschat.default-project-folded.1";
const PINNED_ROOMS_STORAGE_KEY = "agentschat.pinned-rooms.1";

type RoomFilter = "all" | "running" | "waiting" | "unread";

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
  chatDraft?: string;
  pictureDraft?: { ids: string[]; caption?: string };
  id: string;
  projectId?: string;
  draftProjectId?: string;
  draftError?: string;
  draftSubmittedAt?: number;
  title?: string;
  seed?: string;
  rows?: Row[];
  job?: Job;
  jobHistory?: Job[];
  workflow?: Flow;
};

function RoomActivityIcon({
  room,
  runtime,
  completionUnread,
}: {
  room: Room;
  runtime?: { status?: string; starting?: boolean };
  completionUnread?: boolean;
}) {
  const activity = runtime?.starting || runtime?.status
    ? { state: "running" as const, label: runtime.status || "正在执行" }
    : threadActivity(room);
  const icon = (state: ThreadActivityState) => {
    if (state === "running") return <CircleNotch size={15} className="room-status-spinner" aria-hidden="true" />;
    if (state === "completed") {
      return completionUnread
        ? <span className="agent-completion-dot unread" aria-hidden="true" />
        : <PaperPlaneTilt size={14} aria-hidden="true" />;
    }
    if (state === "waiting") return <Clock size={15} aria-hidden="true" />;
    if (state === "failed") return <WarningCircle size={15} aria-hidden="true" />;
    if (state === "stopped" || state === "interrupted") return <Stop size={15} aria-hidden="true" />;
    return <PaperPlaneTilt size={14} aria-hidden="true" />;
  };
  return (
    <span
      className={`room-status room-status-${activity.state}`}
      role="status"
      aria-label={activity.label}
      title={activity.label}
    >
      {icon(activity.state)}
    </span>
  );
}

function RoomMenu({
  anchor,
  point,
  pinned,
  onTogglePin,
  onRename,
  onDelete,
  onClose,
}: {
  anchor: HTMLElement | null;
  point: { x: number; y: number } | null;
  pinned?: boolean;
  onTogglePin?: () => void;
  onRename: () => void;
  onDelete: () => void;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu || !anchor?.isConnected) return;
    inheritProjectPalette(menu, anchor);
    const list = anchor.closest("section");
    const place = () => {
      if (!anchor.isConnected) { onClose(); return; }
      positionProjectMenu(menu, anchor, point);
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    observer.observe(anchor);
    if (list) observer.observe(list);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [anchor, point, onClose]);

  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const frame = requestAnimationFrame(() => menu.querySelector<HTMLButtonElement>("button[role='menuitem']")?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    };
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [onClose]);

  const navigate = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button[role='menuitem']") ?? []);
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      items[(current + offset + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      event.preventDefault();
      onClose(true);
    }
  };

  return createPortal(
    <div ref={menuRef} className="room-menu" role="menu" aria-label="会话操作" onKeyDown={navigate}>
      {onTogglePin && (
        <button type="button" role="menuitem" onClick={() => { onClose(true); onTogglePin(); }}>
          <PushPin size={13} weight={pinned ? "fill" : "regular"} aria-hidden="true" />
          {pinned ? "取消置顶" : "置顶会话"}
        </button>
      )}
      <button type="button" role="menuitem" onClick={() => { onClose(true); onRename(); }}><PencilSimple size={13} aria-hidden="true" />重命名会话</button>
      <button type="button" role="menuitem" onClick={() => { onClose(true); onDelete(); }}><Trash size={13} aria-hidden="true" />删除会话</button>
    </div>,
    document.body,
  );
}

function positionProjectMenu(menu: HTMLDivElement, anchor: HTMLElement, point?: { x: number; y: number } | null) {
  const anchorRect = anchor.getBoundingClientRect();
  const edge = 8;
  const gap = 4;
  // Pointer-opened menus should start at the actual pointer location. The
  // small gap is reserved for keyboard/focus-triggered menus where there is
  // no pointer coordinate to honor.
  const pointerGap = point ? 0 : gap;
  const leftEdge = edge;
  const rightEdge = window.innerWidth - edge;
  // The menu is portaled out of the sidebar, so use the complete viewport for
  // vertical placement. Restricting it to the scrolling section would leave
  // no room above a low row and make the menu overlap its trigger.
  const topEdge = edge;
  const bottomEdge = window.innerHeight - edge;
  const belowTop = point ? point.y + pointerGap : anchorRect.bottom + gap;
  const aboveBottom = point ? point.y - pointerGap : anchorRect.top - gap;
  const spaceBelow = Math.max(0, bottomEdge - belowTop);
  const spaceAbove = Math.max(0, aboveBottom - topEdge);
  menu.style.maxHeight = `${Math.min(380, Math.max(48, Math.max(spaceBelow, spaceAbove)))}px`;
  const menuRect = menu.getBoundingClientRect();
  const width = Math.min(menuRect.width, Math.max(0, rightEdge - leftEdge));
  const maxLeft = Math.max(leftEdge, rightEdge - width);
  const rightOfAnchor = point ? point.x : anchorRect.right + gap;
  const leftOfAnchor = point ? point.x - width : anchorRect.left - width - gap;
  const left = rightOfAnchor + width <= rightEdge
    ? rightOfAnchor
    : leftOfAnchor >= leftEdge
      ? leftOfAnchor
      : Math.max(leftEdge, Math.min(anchorRect.right - width - gap, maxLeft));
  const fitsBelow = menuRect.height <= spaceBelow;
  const fitsAbove = menuRect.height <= spaceAbove;
  let top: number;
  if (fitsBelow || (!fitsAbove && spaceBelow >= spaceAbove)) {
    if (!fitsBelow) menu.style.maxHeight = `${Math.max(48, Math.min(380, spaceBelow))}px`;
    top = belowTop;
  } else {
    if (!fitsAbove) menu.style.maxHeight = `${Math.max(48, Math.min(380, spaceAbove))}px`;
    top = aboveBottom - menu.getBoundingClientRect().height;
  }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(Math.max(topEdge, Math.min(top, bottomEdge - menu.getBoundingClientRect().height)))}px`;
}

// Portals keep the menu above the scroll pane but outside the themed shell.
function inheritProjectPalette(menu: HTMLElement, anchor: HTMLElement) {
  const palette = getComputedStyle(anchor);
  for (const name of ["--text", "--hint", "--control", "--raised", "--line", "--line2", "--tint", "--accent", "--danger"]) {
    menu.style.setProperty(name, palette.getPropertyValue(name));
  }
  menu.style.colorScheme = palette.colorScheme;
}

function ProjectMenu({
  anchor,
  point,
  project,
  mode,
  items,
  disabled,
  projectBusy,
  defaultFlow,
  workflows,
  onConfigureProject,
  onOpenDirectory,
  onForget,
  onClearProjectRooms,
  onDefault,
  onClose,
}: {
  anchor: HTMLElement | null;
  point: { x: number; y: number } | null;
  project: Project;
  mode: "context" | "options";
  items: Room[];
  disabled: boolean;
  projectBusy: boolean;
  defaultFlow: Flow;
  workflows: Flow[];
  onConfigureProject?: (project: Project) => void;
  onOpenDirectory?: (project: Project) => void;
  onForget: (project: Project) => void;
  onClearProjectRooms: (project: Project, rooms: Room[]) => void;
  onDefault: (project: Project, flow: Flow) => void;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu || !anchor?.isConnected) return;
    inheritProjectPalette(menu, anchor);
    const list = anchor.closest("section");
    const place = () => {
      if (!anchor.isConnected) { onClose(); return; }
      positionProjectMenu(menu, anchor, point);
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    observer.observe(anchor);
    if (list) observer.observe(list);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [anchor, point, onClose]);

  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const frame = requestAnimationFrame(() => {
      menu.querySelector<HTMLElement>("button[role='menuitem'], select")?.focus();
    });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    };
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [onClose]);

  const navigate = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLSelectElement && event.key !== "Tab") return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("button[role='menuitem'], select") ?? []);
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      items[(current + offset + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      event.preventDefault();
      onClose(true);
    }
  };

  const action = (run: () => void) => {
    onClose(true);
    run();
  };
  return createPortal(
    <div
      ref={menuRef}
      className="folder-menu project-context-menu"
      role="menu"
      aria-label={mode === "context" ? `项目操作 ${project.name}` : `项目选项 ${project.name}`}
      onKeyDown={navigate}
    >
      {mode === "context" ? <>
        <small>{project.path}</small>
        {onConfigureProject && <button type="button" role="menuitem" onClick={() => action(() => onConfigureProject(project))}><Gear size={13} />配置项目</button>}
        {onOpenDirectory && <button type="button" role="menuitem" onClick={() => action(() => onOpenDirectory(project))}><FolderOpen size={13} />打开项目目录</button>}
        <button type="button" role="menuitem" disabled={disabled || projectBusy} onClick={() => action(() => onForget(project))}><Trash size={13} />{projectBusy ? "请先结束任务" : "移除项目"}</button>
        <button type="button" role="menuitem" disabled={disabled || projectBusy || !items.length} onClick={() => action(() => onClearProjectRooms(project, items))}><Trash size={13} />{projectBusy ? "请先结束任务" : items.length ? "清除所有会话" : "暂无会话"}</button>
      </> : <label className="project-flow-default">新任务默认工作流<select aria-label={`默认工作流 ${project.name}`} value={defaultFlow.id} onChange={(e) => { const flow = workflows.find((item) => item.id === e.target.value); if (flow) onDefault(project, flow); }}>{workflows.map((flow) => <option key={flow.id} value={flow.id}>{flow.title}</option>)}</select></label>}
    </div>,
    document.body,
  );
}

function DefaultProjectMenu({
  anchor,
  point,
  rooms,
  disabled,
  busy,
  onClear,
  onClose,
}: {
  anchor: HTMLElement | null;
  point: { x: number; y: number } | null;
  rooms: Room[];
  disabled: boolean;
  busy: boolean;
  onClear: (rooms: Room[]) => void;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu || !anchor?.isConnected) return;
    inheritProjectPalette(menu, anchor);
    const list = anchor.closest("section");
    const place = () => {
      if (!anchor.isConnected) { onClose(); return; }
      positionProjectMenu(menu, anchor, point);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    observer.observe(anchor);
    if (list) observer.observe(list);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [anchor, point, onClose]);
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const frame = requestAnimationFrame(() => menu.querySelector<HTMLButtonElement>("button[role='menuitem']")?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    };
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [onClose]);
  return createPortal(
    <div ref={menuRef} className="folder-menu project-context-menu" role="menu" aria-label="默认项目操作">
      <button type="button" role="menuitem" disabled={disabled || busy} title={busy ? "请先结束默认项目中的任务" : "清除所有默认项目会话"} onClick={() => { onClose(true); onClear(rooms); }}>
        <Trash size={13} />{busy ? "请先结束任务" : "清除全部默认项目会话"}
      </button>
    </div>,
    document.body,
  );
}

export const FolderList = memo(function FolderList({
  projects,
  rooms,
  pageSize = 5,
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
  onClearDefaultRooms,
  onClearProjectRooms,
  renderStandaloneIcon,
  runtimeStates = {},
  completionUnreadIds = new Set(),
  disabled,
}: {
  projects: Project[];
  rooms: Room[];
  pageSize?: number;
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
  onRenameRoom: (room: Room, title?: string) => void;
  onDeleteRoom: (room: Room) => void;
  onClearDefaultRooms: (rooms: Room[]) => void;
  onClearProjectRooms: (project: Project, rooms: Room[]) => void;
  renderStandaloneIcon?: (room: Room) => ReactNode;
  runtimeStates?: Record<string, { status?: string; starting?: boolean }>;
  completionUnreadIds?: ReadonlySet<string>;
  disabled: boolean;
}) {
  const [menu, setMenu] = useState("");
  const menuAnchor = useRef<HTMLElement | null>(null);
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const [defaultFolded, setDefaultFolded] = useState(() =>
    readStorage<boolean>(DEFAULT_PROJECT_FOLDED_STORAGE_KEY, false) === true,
  );
  const [visibleRoomCounts, setVisibleRoomCounts] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<RoomFilter>("all");
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(() => {
    const saved = readStorage<string[]>(PINNED_ROOMS_STORAGE_KEY, []);
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  });
  const togglePin = (id: string) => {
    setPinnedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(PINNED_ROOMS_STORAGE_KEY, JSON.stringify([...next]));
      } catch {}
      return next;
    });
  };
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const startRename = (room: Room) => {
    const current = room.title?.trim() || "";
    setRenamingId(room.id);
    setRenameDraft(current);
  };
  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft("");
  };
  const commitRename = (room: Room) => {
    const next = renameDraft.trim();
    setRenamingId(null);
    setRenameDraft("");
    if (next && next !== (room.title?.trim() || "")) onRenameRoom(room, next);
  };
  useEffect(() => { setVisibleRoomCounts({}); }, [pageSize]);
  const selectedRoom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setMenu("");
    menuAnchor.current = null;
    setMenuPoint(null);
    selectedRoom.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  useEffect(() => {
    if (!menu) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(".folder-menu, .room-menu")
      )
        return;
      setMenu("");
      setMenuPoint(null);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [menu]);
  const closeMenu = () => {
    setMenu("");
    setMenuPoint(null);
    menuAnchor.current = null;
  };
  const openProjectMenu = (id: string, trigger: HTMLElement, point?: { x: number; y: number }) => {
    menuAnchor.current = trigger;
    setMenuPoint(point ?? null);
    setMenu(id);
  };
  const closeRoomMenu = (restoreFocus = false) => {
    const trigger = menuAnchor.current;
    setMenu("");
    setMenuPoint(null);
    menuAnchor.current = null;
    if (restoreFocus && trigger) {
      requestAnimationFrame(() => {
        if (trigger.isConnected) trigger.focus();
      });
    }
  };
  const openRoomMenu = (id: string, trigger: HTMLElement, point?: { x: number; y: number }) => {
    menuAnchor.current = trigger;
    setMenuPoint(point ?? null);
    setMenu(`room:${id}`);
  };
  const onRoomContextMenu = (event: ReactMouseEvent<HTMLElement>, id: string) => {
    event.preventDefault();
    const trigger = event.currentTarget.matches("button")
      ? event.currentTarget
      : event.currentTarget.querySelector<HTMLElement>("button.project-room") ?? event.currentTarget;
    openRoomMenu(id, trigger, { x: event.clientX, y: event.clientY });
  };
  const onRoomKeyDown = (event: ReactKeyboardEvent<HTMLElement>, id: string) => {
    if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
    openRoomMenu(id, event.currentTarget);
  };
  const resetVisibleRooms = (id: string) => {
    setVisibleRoomCounts((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  };
  const showMoreRooms = (id: string, total: number) => {
    setVisibleRoomCounts((current) => ({
      ...current,
      [id]: Math.min(total, (current[id] ?? pageSize) + pageSize),
    }));
  };
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filtering = !!normalizedQuery || statusFilter !== "all";
  const matchesFilter = (room: Room, projectName = "") => {
    if (statusFilter !== "all") {
      const runtime = runtimeStates[room.id];
      const state = runtime?.starting || runtime?.status ? "running" : threadActivity(room).state;
      if (statusFilter === "running" && state !== "running") return false;
      if (statusFilter === "waiting" && state !== "waiting" && state !== "failed" && state !== "interrupted") return false;
      if (statusFilter === "unread" && !completionUnreadIds.has(room.id)) return false;
    }
    if (!normalizedQuery) return true;
    const goalLine = room.job?.spec.goal || "";
    const haystack = [
      projectName,
      room.title || "",
      room.seed || "",
      goalLine,
      room.rows?.[0]?.text || "",
    ].join(" ").toLowerCase();
    return normalizedQuery.split(/\s+/).every((term) => haystack.includes(term));
  };
  const prioritizePinned = <T extends Room>(list: T[]) => {
    if (!pinnedIds.size) return list;
    const pinned: T[] = [];
    const rest: T[] = [];
    for (const item of list) {
      if (pinnedIds.has(item.id)) pinned.push(item);
      else rest.push(item);
    }
    return [...pinned, ...rest];
  };
  const projectIds = new Set(projects.map((project) => project.id));
  const defaultRooms = prioritizePinned(
    defaultAgentRooms(rooms, projectIds).filter((room) => matchesFilter(room, DEFAULT_AGENT_PROJECT_NAME)),
  );
  const defaultProjectMenu = menu === "default-project:context";
  const defaultVisibleCount = filtering ? defaultRooms.length : (visibleRoomCounts[DEFAULT_AGENT_PROJECT_ID] ?? pageSize);
  const visibleDefaultRooms = defaultFolded && !filtering ? [] : defaultRooms.slice(0, defaultVisibleCount);
  const defaultHasMore = !defaultFolded && !filtering && defaultRooms.length > defaultVisibleCount;
  const defaultProjectBusy = defaultRooms.some((room) =>
    runtimeStates[room.id]?.starting ||
    !!runtimeStates[room.id]?.status ||
    (!!room.job && !ended(room.job.view)),
  );
  const toggleDefaultProject = () => {
    resetVisibleRooms(DEFAULT_AGENT_PROJECT_ID);
    setDefaultFolded((current) => {
      const next = !current;
      try { localStorage.setItem(DEFAULT_PROJECT_FOLDED_STORAGE_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const renderDefaultRoom = (room: Room) => {
    const activeRoom = room.id === active;
    const roomMenu = menu === `room:${room.id}`;
    const name = room.title?.trim() || room.rows?.[0]?.text?.trim() || room.seed?.trim();
    const images = room.pictureDraft?.ids.length ?? 0;
    const draft = (room.pictureDraft?.caption ?? room.chatDraft)?.trim();
    const hasDraft = !!(draft || images);
    // Only preview unsent text in an unnamed room without history.
    let label = name || "新会话";
    if (hasDraft) {
      if (name || room.rows?.length) label += " · 草稿";
      else {
        const preview = draft?.match(/^[^\r\n]{1,40}/u)?.[0];
        label = ["草稿", images && `${images} 张图片`, preview].filter(Boolean).join(" · ");
      }
    }
    return (
      <div className={`standalone-entry ${activeRoom ? "active" : ""}`} key={room.id} data-room={room.id}
        ref={activeRoom ? selectedRoom : undefined}
        onContextMenu={(event) => onRoomContextMenu(event, room.id)}>
        {renamingId === room.id ? (
          <input
            className="room-rename-input"
            aria-label="重命名会话"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => commitRename(room)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                commitRename(room);
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancelRename();
              }
            }}
          />
        ) : (
          <button className={`project-room ${activeRoom ? "chosen" : ""}`} onClick={() => onVisit(room.id)} onDoubleClick={() => startRename(room)} onKeyDown={(event) => onRoomKeyDown(event, room.id)} aria-label={label} aria-haspopup="menu" aria-expanded={roomMenu} title={hasDraft ? "打开会话 · 有未发送的草稿" : "打开会话"}>
            {renderStandaloneIcon?.(room) ?? <PaperPlaneTilt size={14} />}
            {pinnedIds.has(room.id) && <PushPin size={12} weight="fill" className="room-pin-icon" aria-label="已置顶" />}
            <span>{label}</span>
          </button>
        )}
        {roomMenu && <RoomMenu anchor={menuAnchor.current} point={menuPoint} pinned={pinnedIds.has(room.id)} onTogglePin={() => togglePin(room.id)} onClose={closeRoomMenu} onRename={() => startRename(room)} onDelete={() => onDeleteRoom(room)} />}
      </div>
    );
  };
  const totalRooms = rooms.length;
  return <>
    {totalRooms > 2 && (
      <div className="sidebar-filter-box" role="search" aria-label="筛选会话">
        <div className="sidebar-search-input">
          <MagnifyingGlass size={13} aria-hidden="true" />
          <input
            type="search"
            aria-label="搜索会话或项目"
            placeholder="搜索会话…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button type="button" aria-label="清空搜索" onClick={() => setSearchQuery("")}>
              <X size={12} />
            </button>
          )}
        </div>
        <div className="sidebar-filter-pills" role="group" aria-label="状态筛选">
          {([
            ["all", "全部"],
            ["running", "运行"],
            ["waiting", "待处理"],
            ["unread", "未读"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={statusFilter === key}
              onClick={() => setStatusFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    )}
    {projects.map((project) => {
      const items = prioritizePinned(
        sortProjectThreads(rooms.filter((room) =>
          threadProjectId(room) === project.id &&
          (room.id === active || room.projectId || room.job || room.rows?.length || room.seed?.trim() || room.pictureDraft?.ids.length || room.draftError?.trim() || room.title?.trim()),
        )).filter((room) => matchesFilter(room, project.name)),
      );
      if (filtering && items.length === 0) return null;
      const visibleCount = filtering ? items.length : (visibleRoomCounts[project.id] ?? pageSize);
      const visibleItems = project.folded && !filtering ? [] : items.slice(0, visibleCount);
      const hasMore = !project.folded && !filtering && items.length > visibleCount;
      const defaultFlow = projectDefault(project, workflows);
      const ongoing = items.some((room) => room.job && !ended(room.job.view));
      const runtimeOngoing = items.some((room) => runtimeStates[room.id]?.starting || !!runtimeStates[room.id]?.status);
      const projectBusy = ongoing || runtimeOngoing;
      const projectContextMenu = menu === `project:${project.id}:context`;
      const projectOptionsMenu = menu === `project:${project.id}:options`;
      const projectMenu = projectContextMenu || projectOptionsMenu;
      return <div className="project-folder" key={project.id}>
        <div className="folder-top" onContextMenu={(event) => { event.preventDefault(); openProjectMenu(`project:${project.id}:context`, event.currentTarget, { x: event.clientX, y: event.clientY }); }}>
          <button title={project.path} className="fold" aria-expanded={!project.folded} aria-label={`展开或收起 ${project.name}`} onClick={() => { resetVisibleRooms(project.id); onFold(project); }}>
            <CaretDown className={project.folded ? "folded" : ""} size={12} />
            {project.folded ? <Folder size={16} /> : <FolderOpen size={16} />}
            <span>{project.name}</span>
          </button>
          <button title="新建项目任务" aria-label={`新任务 ${project.name}`} onClick={() => onNew(project)}><Plus /></button>
          <button title="文件夹选项" aria-label={`文件夹选项 ${project.name}`} onClick={(event) => { event.stopPropagation(); projectOptionsMenu ? closeMenu() : openProjectMenu(`project:${project.id}:options`, event.currentTarget, { x: event.clientX, y: event.clientY }); }}><DotsThree size={18} weight="bold" /></button>
        </div>
        {projectMenu && <ProjectMenu anchor={menuAnchor.current} point={menuPoint} project={project} mode={projectContextMenu ? "context" : "options"} items={items} disabled={disabled} projectBusy={projectBusy} defaultFlow={defaultFlow} workflows={workflows} onConfigureProject={onConfigureProject} onOpenDirectory={onOpenDirectory} onForget={onForget} onClearProjectRooms={onClearProjectRooms} onDefault={onDefault} onClose={closeRoomMenu} />}
        {visibleItems.map((room) => {
          const activeRoom = room.id === active;
          const roomMenu = menu === `room:${room.id}`;
          const goalLine = room.job?.spec.goal.split(/\r?\n/).find((line) => line.trim())?.trim();
          const label = room.title?.trim() || goalLine || (room.seed?.trim() ? `草稿 · ${room.seed.trim()}`
            : room.pictureDraft?.ids.length ? `草稿 · ${room.pictureDraft.ids.length} 张图片` : "新项目任务");
          const current = activeRoom && room.workflow ? workflowForRoom(room.workflow, workflows, room.id) : room.workflow || defaultFlow;
          const recover = room.job && recoveryMode(room.job.view);
          const caption = (room.job?.spec.title || current.title)
            + (room.job?.view.status === "interrupted" ? " · 已中断" : "")
            + (recover === "plan" ? " · 可恢复" : recover ? " · 可重跑" : "");
          return <div className={`project-entry ${activeRoom ? "active" : ""}`} key={room.id} data-room={room.id} ref={activeRoom ? selectedRoom : undefined} onContextMenu={(event) => onRoomContextMenu(event, room.id)}>
          {renamingId === room.id ? (
            <input
              className="room-rename-input"
              aria-label="重命名会话"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => commitRename(room)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  commitRename(room);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancelRename();
                }
              }}
            />
          ) : (
            <button className={`project-room ${activeRoom ? "chosen" : ""}`} onClick={() => onVisit(room.id)} onDoubleClick={() => startRename(room)} onKeyDown={(event) => onRoomKeyDown(event, room.id)} aria-label={label} aria-haspopup="menu" aria-expanded={roomMenu} title={`${label} · ${caption}`}>
              <RoomActivityIcon
                room={room}
                runtime={runtimeStates[room.id]}
                completionUnread={completionUnreadIds.has(room.id)}
              />
              {pinnedIds.has(room.id) && <PushPin size={12} weight="fill" className="room-pin-icon" aria-label="已置顶" />}
              <span>{label}</span>
            </button>
          )}
            {activeRoom && !room.job ? <select className="room-flow" aria-label={`会话工作流 ${project.name}`} value={current.id} title="仅切换当前会话的工作流" onChange={(e) => { const flow = workflows.find((item) => item.id === e.target.value); if (flow) onWorkflow(room.id, flow); }}>{current.id.startsWith("saved-") && <option value={current.id}>{current.title} · 会话版本</option>}{workflows.map((flow) => <option key={flow.id} value={flow.id}>{flow.title}</option>)}</select> : <button className="room-flow" title={caption} aria-label={`打开 ${caption} · ${label}`} onClick={() => onVisit(room.id)}>{caption}</button>}
            {roomMenu && <RoomMenu anchor={menuAnchor.current} point={menuPoint} pinned={pinnedIds.has(room.id)} onTogglePin={() => togglePin(room.id)} onClose={closeRoomMenu} onRename={() => startRename(room)} onDelete={() => onDeleteRoom(room)} />}
          </div>;
        })}
        {hasMore && (
          <button
            type="button"
            className="project-show-more"
            aria-label={`展开显示 ${Math.min(pageSize, items.length - visibleCount)} 个会话`}
            onClick={() => showMoreRooms(project.id, items.length)}
          >
            <CaretDown size={14} />
            展开显示 {Math.min(pageSize, items.length - visibleCount)} 个
          </button>
        )}
      </div>;
    })}
    {defaultRooms.length > 0 && (
      <div className="project-folder default-project-folder" data-project-id={DEFAULT_AGENT_PROJECT_ID}>
        <div
          className="folder-top"
          aria-haspopup="menu"
          onContextMenu={(event) => {
            event.preventDefault();
            defaultProjectMenu ? closeMenu() : openProjectMenu("default-project:context", event.currentTarget, { x: event.clientX, y: event.clientY });
          }}
        >
          <button
            title="没有固定项目目录的单聊"
            className="fold"
            aria-expanded={!defaultFolded}
            aria-label={`${defaultFolded ? "展开" : "收起"}${DEFAULT_AGENT_PROJECT_NAME}`}
            onClick={toggleDefaultProject}
          >
            <CaretDown className={defaultFolded ? "folded" : ""} size={12} />
            {defaultFolded ? <Folder size={16} /> : <FolderOpen size={16} />}
            <span>{DEFAULT_AGENT_PROJECT_NAME}</span>
          </button>
          <small className="default-project-count">{defaultRooms.length}</small>
          {defaultProjectMenu && <DefaultProjectMenu anchor={menuAnchor.current} point={menuPoint} rooms={defaultRooms} disabled={disabled} busy={defaultProjectBusy} onClear={onClearDefaultRooms} onClose={closeRoomMenu} />}
        </div>
        {visibleDefaultRooms.map(renderDefaultRoom)}
        {defaultHasMore && (
          <button
            type="button"
            className="project-show-more"
            aria-label={`展开显示 ${Math.min(pageSize, defaultRooms.length - defaultVisibleCount)} 个会话`}
            onClick={() => showMoreRooms(DEFAULT_AGENT_PROJECT_ID, defaultRooms.length)}
          >
            <CaretDown size={14} />
            展开显示 {Math.min(pageSize, defaultRooms.length - defaultVisibleCount)} 个
          </button>
        )}
      </div>
    )}
  </>;
});
