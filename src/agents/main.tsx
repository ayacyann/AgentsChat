import { useState, useRef, useEffect, useLayoutEffect, useMemo, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { usePictureComposer, usePicturePreparation } from "./PictureComposer";
import { imageArgs, imageIssue, pictureReferences, releasePictures } from "./pictures";
import {
  ArrowUp,
  ArrowsClockwise,
  Plus,
  UsersThree,
  Trash,
  CheckCircle,
  Clock,
  WarningCircle,
  X,
  Flask,
  ArrowsLeftRight,
  Stop,
  Gear,
  SidebarSimple,
  DownloadSimple,
} from "@phosphor-icons/react";
import { validate, type Model, type Message } from "./workbuddy.ts";
import { Routes, through } from "./Routes";
import {
  type Preferences,
  type Route,
  type Engine,
  clientIds,
  isMagpie,
  labels,
  quickRoutes,
  displayRouteTitle,
  displayRouteModel,
  isAntigravityOrchestrator,
  orchestratorOptions,
  routeModelLabel,
  describeRoute,
  sameConnection,
} from "./engines";
import {
  reasoningChoices,
  reasoningHint,
  reasoningLabel,
  reasoningMetaFor,
  reasoningRuntime,
  reasoningValue,
  loadReasoningMeta,
  type ReasoningMeta,
} from "./projects/reasoning";
import { useInventory } from "./inventory";
import { runTeam, lenses } from "./team";
import "./room.css";
import {
  FolderPlus,
  Palette,
  Sparkle,
  FolderOpen,
} from "@phosphor-icons/react";
import { FolderList, FolderPicker, ProjectConfigSheet } from "./projects/Folders";
import { SidebarResize } from "./SidebarResize";
import { SettingsCenter, loadReading } from "./SettingsCenter";
import { loadSchedulingDefaults } from "./projects/scheduling";
import { Workspace } from "./projects/Workspace";
import { canConvert, defaultDelivery, deliveryChoice, DeliveryError, prepareDelivery, reportGoal } from "./projects/deliveryMode";
import { useDeliveryQueue } from "./projects/useDeliveryQueue";
import type { PendingUserMessage } from "./projects/delivery";
import {
  WorkflowChoices,
  SortWorkflows,
  WorkflowOrder,
} from "./projects/Workflows";
import {
  ThemePicker,
  ModeSwitch,
  Sheet,
  loadTheme,
  usePalette,
  mark,
} from "./projects/Theme";
import {
  type Project,
  type Job,
  type Flow,
  type Access,
  type View,
  initialConfig,
  projectRoutes,
  withoutMember,
  readStorage,
  presets,
  workflowCatalog,
  workflowOrderKey,
  projectDefault,
  restoreWorkflow,
  restoreProject,
  workflowForRoom,
  ended,
  getSpec,
  updateProjectReasoning,
  appendAgentContextForMembers,
  appendPublicAgentRepliesForMembers,
  mergeAgentContexts,
  mergeAppendMessages,
  DEFAULT_USER_NAME,
  normalizeUserName,
} from "./projects/schema";
import { composerKey } from "./composer";
import { allowNativeContextMenu } from "./contextMenu";
import { useConfirm } from "./ConfirmSheet";
import { CommandPalette, type CommandItem } from "./CommandPalette";
import { exportSoloMarkdown } from "./exportMarkdown";
import { interrupt, updateView } from "./projects/recovery";
import { shareSnapshot, statusPoll } from "./projects/statusPoll";
import "./projects/project.css";
import "./projects/order.css";

import {
  seats,
  fresh,
  restoreThread,
  restoreSoloChat,
  outstandingSoloRequest,
  settleSoloRequest,
  type SoloRequest,
  type SoloResult,
  soloHistory,
  retainSavedSelections,
  webOptions,
  threadProjectId,
  changeDraftPictures,
  editMessageDraft,
  createSessionWriter,
  pruneOrphanRunStorage,
  retainProjectThreads,
  commitProjectDraft,
  recordProjectDraftError,
  threadActivity,
  type Seat,
  type Row,
  type Thread,
  type Slots,
} from "./sessions";
const [firstSeat, secondSeat] = seats;

import { Portrait } from "./Portrait";
import { SoloChatRow } from "./SoloChatRow";
import { SoloShortcuts } from "./SoloShortcuts";
import appIcon from "../../src-tauri/agentschat-icons/128x128.png";
import "./picker.css";
import {
  discoveryKey,
  exclusions,
  exclusionStorage,
  includeInDiscovery,
  removeFromDiscovery,
  matchesRemoval,
  writeProfile,
  nameStorage,
  pinStorage,
  routeStorage,
} from "./pool";
import "./provider.css";
import {
  MonitorButton,
  MonitorProvider,
  MonitorSettings,
  ChatMonitor,
} from "./Monitor";

const native = isTauri();
const AGENT_COMPLETION_UNREAD_KEY = "agentschat.completion-unread.1";
const AGENT_COMPLETION_PHASE_KEY = "agentschat.completion-phase.1";
const AGENT_USER_NAME_KEY = "agentschat.user-name.1";
async function api(path: string, input?: unknown, signal?: AbortSignal) {
  const r = await fetch(
    "/api/" + path,
    input
      ? {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }
      : {},
  );
  if (!r.headers.get("content-type")?.includes("json"))
    throw Error("请使用 npm start 启动本机网关");
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "网关错误");
  return data;
}
const storage = "agentschat.rooms.2";
const activeRoomKey = "agentschat.active-room.1";
function initial(projects: Project[], templates: Flow[]): Thread[] {
  try {
    const data = JSON.parse(localStorage.getItem(storage) || "[]");
    if (Array.isArray(data) && data.length) {
      const flows = workflowCatalog(templates);
      return data
        .map((room) => restoreSoloChat(restoreThread(room), native))
        .map((t) => {
          const boundProjectId = threadProjectId(t);
          const project = boundProjectId && projects.find((p) => p.id === boundProjectId);
          const legacyEmpty = !!t.projectId && !t.job && !t.jobHistory?.length && !t.rows.length && !t.seed?.trim() && !t.pictureDraft?.ids.length;
          const normalized = project || !boundProjectId
            ? (legacyEmpty && project
              ? { ...t, projectId: undefined, draftProjectId: project.id }
              : t)
            : { ...t, projectId: undefined, draftProjectId: undefined };
          return project
            ? { ...normalized, workflow: restoreWorkflow(project, flows, normalized) }
            : normalized;
        });
    }
  } catch {}
  return [fresh()];
}
function localProjects(): Project[] {
  return readStorage<Project[]>("agentschat.projects.1", [])
    .filter((project) => !project.path.startsWith("ssh://"))
    .map(restoreProject);
}
function App() {
  const [projects, setProjects] = useState<Project[]>(localProjects);
  useEffect(() => {
    // Remove configuration left by the retired SSH/remote model pool feature.
    localStorage.removeItem("agentschat.remote-agent-config.1");
  }, []);
  const [templates, setTemplates] = useState<Flow[]>(() =>
    readStorage("agentschat.workflows.1", []),
  );
  const [threads, setThreads] = useState(() => initial(projects, templates));
  const [writer] = useState(createSessionWriter);
  const sqliteHydrated = useRef(false);
  const userMutatedRooms = useRef(false);
  useEffect(() => {
    if (!native || sqliteHydrated.current) return;
    sqliteHydrated.current = true;
    void invoke<string | null>("rooms_store_load")
      .then((raw) => {
        if (!raw || userMutatedRooms.current) return;
        const parsed = JSON.parse(raw) as Thread[];
        if (!Array.isArray(parsed) || !parsed.length) return;
        setThreads((current) => {
          const existing = new Set(current.map((t) => t.id));
          const missing = parsed
            .filter((t) => t && typeof t.id === "string" && !existing.has(t.id))
            .map((t) => restoreSoloChat(restoreThread(t), native));
          return missing.length ? [...current, ...missing] : current;
        });
      })
      .catch(() => {
        /* Mocked or first-run environments may not have a SQLite store yet. */
      });
  }, []);
  const removedRooms = useRef(new Map<string, string>());
  const removedNotes = useRef<{ projectId: string; roomId?: string }[]>([]);
  const savedPictures = useRef<Set<string>>(new Set());
  const [selectedId, select] = useState(() => {
    const last = readStorage<string>(activeRoomKey, "");
    return threads.some((t) => t.id === last) ? last : threads[0].id;
  });
  const thread = threads.find((t) => t.id === selectedId) ?? threads[0];
  const active = thread.id;
  const { mode, lead, rows, extra = [] } = thread;
  const [completionUnread, setCompletionUnread] = useState<Set<string>>(() => {
    const saved = readStorage<string[]>(AGENT_COMPLETION_UNREAD_KEY, []);
    return new Set(Array.isArray(saved) ? saved : []);
  });
  const completionHistory = useRef<{ phases: Map<string, string>; dirty: boolean }>();
  useEffect(() => {
    const history = completionHistory.current ??= {
      phases: new Map(Object.entries(readStorage<Record<string, string>>(AGENT_COMPLETION_PHASE_KEY, {}))),
      dirty: false,
    };
    const changed = new Map<string, boolean>();
    for (const room of threads) {
      const phase = threadActivity(room).state;
      const previous = history.phases.get(room.id);
      if (phase !== previous) {
        history.phases.set(room.id, phase);
        history.dirty = true;
        if (phase === "completed" && previous && room.id !== active) changed.set(room.id, true);
      }
      if (phase !== "completed" && completionUnread.has(room.id)) changed.set(room.id, false);
    }
    if (history.dirty) {
      try {
        localStorage.setItem(AGENT_COMPLETION_PHASE_KEY, JSON.stringify(Object.fromEntries(history.phases)));
        history.dirty = false;
      } catch { /* retry on the next room update */ }
    }
    if (changed.size) setCompletionUnread(current => {
      const next = new Set(current);
      changed.forEach((unread, id) => { if (unread) next.add(id); else next.delete(id); });
      try { localStorage.setItem(AGENT_COMPLETION_UNREAD_KEY, JSON.stringify([...next])); } catch {}
      return next;
    });
  }, [threads, active, completionUnread]);
  function markCompletionRead(id: string) {
    setCompletionUnread((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      try { localStorage.setItem(AGENT_COMPLETION_UNREAD_KEY, JSON.stringify([...next])); } catch {}
      return next;
    });
  }
  const [prefs, save] = useState<Preferences>(() =>
    JSON.parse(localStorage.getItem("agentschat.names") || "{}"),
  );
  const [userAvatar, setUserAvatar] = useState(() =>
    localStorage.getItem("agentschat.user-avatar.1") || "",
  );
  const [userName, setUserName] = useState(() =>
    normalizeUserName(localStorage.getItem(AGENT_USER_NAME_KEY) || DEFAULT_USER_NAME),
  );
  const withPref = (r: Route) => ({ ...r, ...prefs[r.id] });
  const title = (r: Route) =>
    displayRouteTitle(withPref(r));

  const [excluded, setExcluded] = useState(exclusions);
  const [custom, setCustom] = useState<Route[]>(() => {
    const stored = readStorage<Route[]>(routeStorage, []);
    if (!native) return [];
    const pins = readStorage<Route[]>(pinStorage, []);
    return retainSavedSelections(
      stored,
      [
        ...(Array.isArray(pins) ? pins : []),
        ...projects.flatMap((p) => p.config.members.map((m) => m.route)),
        ...threads
          .filter(
            (t) => !t.job && !t.rows.length && !t.projectId && !t.soloOnly,
          )
          .flatMap((t) => [...Object.values(t.slots), ...(t.extra || [])]),
      ],
      (r) => excluded.includes(discoveryKey(r)),
    );
  });
  const [pinRevision, reloadPins] = useState(0);
  const inventory = useInventory(native, () => api("models"), custom);
  const { reports, checking, detected, proxy, refresh, routeIssue, markLogin } =
    inventory;
  const [dialog, show] = useState<Engine | null>(null);
  const hidden = new Set(excluded);
  const visible = (r: Route) => !hidden.has(discoveryKey(r));
  const knownRoutes = useMemo(
    () =>
      native
        ? [
            ...quickRoutes(reports).filter(
              (r) => !custom.some((c) => sameConnection(c, r)),
            ),
            ...custom,
          ]
        : webOptions(proxy),
    [reports, custom, proxy],
  );
  const options = knownRoutes.filter(visible);
  const catalog = useMemo(
    () =>
      native && dialog ? projectRoutes(knownRoutes, reports) : knownRoutes,
    [knownRoutes, reports, !!dialog],
  );
  const projectOptions = options.map(withPref);
  const soloOnly = (r: Route) =>
    mode !== "team" &&
    thread.soloOnly === r.id &&
    thread.slots[mode]?.id === r.id &&
    sameConnection(thread.slots[mode]!, r);
  const slots: Slots = {};
  for (const seat of seats) {
    const entry = thread.slots[seat];
    if (entry) slots[seat] = withPref(entry);
  }
  const selectedReasoningRoute = mode === "team" ? undefined : slots[mode];
  useEffect(() => {
    const route = selectedReasoningRoute;
    const requestKey = route && `${route.id}\u0000${route.model}`;
    if (!route || !reasoningRuntime(route) || !requestKey || soloReasoningRequested.current.has(requestKey)) return;
    soloReasoningRequested.current.add(requestKey);
    void loadReasoningMeta(route).then((meta) => {
      setSoloReasoningMeta((current) => ({ ...current, [route.id]: meta }));
    });
  }, [mode, selectedReasoningRoute?.id, selectedReasoningRoute?.model]);
  const inPool = (r?: Route) =>
    !!r && projectOptions.some((o) => o.id === r.id && sameConnection(o, r));
  const emptySeat = (seat: Seat) => {
    const route = slots[seat];
    return (
      !route ||
      (!rows.length &&
        !soloOnly(route) &&
        !inPool(route) &&
        (!checking || !visible(route)))
    );
  };
  const name = (seat: Seat) =>
    emptySeat(seat) ? "选择模型" : title(slots[seat]!);
  const describe = (seat: Seat) =>
    emptySeat(seat) ? "请选择可用通道" : describeRoute(slots[seat]!);
  function reason(r: Route) {
    if (soloOnly(r)) return routeIssue(r);
    if (!visible(r)) return "已从模型池删除";
    // A completed conversation keeps its original target, even if it was
    // selected from an older catalog. Never add it to a new user's choices.
    if (
      native &&
      rows.length &&
      ((isMagpie(r) && r.auth === "none") ||
        (r.auth === "client" && r.id.startsWith("catalog-"))) &&
      [...Object.values(thread.slots), ...extra].some(
        (old) => old.id === r.id && sameConnection(old, r),
      )
    )
      return routeIssue(r);
    if (!inPool(r))
      return (
        routeIssue(r) ||
        (r.id.startsWith("linked-")
          ? "代理绑定已变化，请重新选取"
          : "此通道已删除")
      );
    return routeIssue(r);
  }
  const routeReady = (r: Route) => !reason(r);
  const deliver = async (r: Route, messages: Message[], signal?: AbortSignal, imageIds?: string[], allowPlanner = false, solo?: SoloRequest) => {
    if (!native) {
      if (imageIds?.length) throw Error("请使用桌面版发送图片");
      const request = { messages, model: r.model as Model };
      validate(request);
      return api("chat", request, signal);
    }
    if (signal?.aborted) throw new Error("已取消本轮对话");
    const requestId = solo?.id ?? crypto.randomUUID();
    for (const [threadId, control] of abortByThread.current) {
      if (signal === control.signal) {
        updateRuntime(threadId, { requestId });
        break;
      }
    }
    const uploads = imageIds?.length ? await imageArgs(imageIds, r, allowPlanner) : undefined;
    const request = through(r, messages, requestId, signal, uploads, solo?.roomId);
    return request.catch((err) => {
      if (r.auth === "client" && /要求登录|请重新登录/.test(String(err)))
        markLogin(r.engine);
      throw err;
    });
  };
  const team = mode === "team";
  const reviewer = lead === firstSeat ? secondSeat : firstSeat;

  const setInput = (text: string) => change(t => editMessageDraft(t, "chatDraft", text), thread.id);
  const { confirm: confirmDialog, modal: confirmModal } = useConfirm();
  const [channelSearch, setChannelSearch] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState<{ id: string } | null>(null);
  const [defaultClearConfirmation, setDefaultClearConfirmation] = useState<{ ids: string[] } | null>(null);
  const [projectClearConfirmation, setProjectClearConfirmation] = useState<{
    projectId: string;
    projectName: string;
    ids: string[];
  } | null>(null);
  const [projectDeleteConfirmation, setProjectDeleteConfirmation] = useState<Project | null>(null);
  type ThreadRuntime = {
    status?: string;
    requestId?: string;
    starting?: boolean;
    error?: string;
    retryText?: string;
    retryImageIds?: string[];
  };
  const [runtimes, setRuntimes] = useState<Record<string, ThreadRuntime>>(() => {
    const pending: Record<string, ThreadRuntime> = {};
    for (const room of threads) {
      const requestId = outstandingSoloRequest(room);
      if (requestId) pending[room.id] = { requestId, starting: true };
    }
    return pending;
  });
  const [visibleRows, setVisibleRows] = useState(40);
  const probe = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [removalNotice, setRemovalNotice] = useState("");
  const [pool, setPool] = useState(window.innerWidth >= 1080);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [reading, setReading] = useState(loadReading);
  const [navWidth, setNavWidth] = useState(() =>
    Math.max(180, Math.min(420, readStorage<number>("agentschat.nav-width.1", 230))),
  );
  const [poolWidth, setPoolWidth] = useState(() =>
    Math.max(260, Math.min(520, readStorage<number>("agentschat.pool-width.1", 310))),
  );
  useEffect(() => {
    localStorage.setItem("agentschat.nav-width.1", String(navWidth));
  }, [navWidth]);
  useEffect(() => {
    localStorage.setItem("agentschat.pool-width.1", String(poolWidth));
  }, [poolWidth]);
  const [testing, test] = useState("");
  const [trials, record] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  useEffect(() => {
    record({});
  }, [inventory.tick]);
  const [copied, setCopied] = useState(-1);
  type ReplyExpansion = Record<string, Record<string, boolean>>;
  const [expandedReplies, setExpandedReplies] = useState<ReplyExpansion>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("agentschat.reply-expansion.1") || "{}");
      return saved && typeof saved === "object" ? saved : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try { localStorage.setItem("agentschat.reply-expansion.1", JSON.stringify(expandedReplies)); } catch {}
  }, [expandedReplies]);
  const [unsaved, setUnsaved] = useState(false);
  const abortByThread = useRef(new Map<string, AbortController>());
  const pendingAcks = useRef(new Map<string, string>());
  function finishSolo(request: SoloRequest, result: SoloResult) {
    if (native && result.status !== "missing") pendingAcks.current.set(request.id, request.roomId);
    change(room => settleSoloRequest(room, request, result), request.roomId);
  }
  const updateRuntime = (id: string, patch: ThreadRuntime) => {
    setRuntimes((current) => ({
      ...current,
      [id]: { ...current[id], ...patch },
    }));
  };
  // Snapshot only the requests found at boot. Selecting another room must
  // never take ownership of an in-flight send or start a second request.
  useEffect(() => {
    const stopWatching = Object.entries(runtimes).map(([roomId, { requestId }]) => {
      if (!requestId) return;
      const request = { roomId, id: requestId };
      let disposed = false, following = false, timer = 0;
      const control = new AbortController();
      abortByThread.current.set(roomId, control);
      control.signal.addEventListener("abort", () => {
        void invoke("route_cancel", request).catch(() => {
          if (!disposed) updateRuntime(roomId, { error: "停止请求未确认，正在核对状态。" });
        });
      }, { once: true });
      const check = async () => {
        try {
          const result = await invoke<SoloResult | { status: "running" }>("route_chat_result", request);
          if (disposed) return;
          if (result.status !== "running") {
            finishSolo(request, result);
            disposed = true;
            abortByThread.current.delete(roomId);
            updateRuntime(roomId, { starting: false, status: "", requestId: "", error: "" });
            return;
          }
          if (!control.signal.aborted && !following) {
            following = true;
            updateRuntime(roomId, { starting: false, status: "原请求仍在运行，完成后将回复本会话", error: "" });
          }
          timer = window.setTimeout(check, 750);
        } catch {
          if (disposed) return;
          following = false;
          updateRuntime(roomId, { error: "暂时无法核对原请求，未重新发送。" });
          timer = window.setTimeout(check, 5000);
        }
      };
      void check();
      return () => {
        disposed = true;
        window.clearTimeout(timer);
        abortByThread.current.delete(roomId);
      };
    });
    return () => stopWatching.forEach(stop => stop?.());
  }, []);
  const runtime = runtimes[thread.id] || {};
  const status = runtime.status || "";
  const requestId = runtime.requestId || "";
  useEffect(() => {
    setError("");
  }, [thread.id]);
  const bottom = useRef<HTMLDivElement>(null);
  const emptySelect = useRef<HTMLSelectElement>(null);
  const [theme, setTheme] = useState(loadTheme);
  useEffect(() => {
    if (!native) return;
    // Keep the native title bar in sync. Passing null restores OS control.
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) =>
        getCurrentWindow().setTheme(
          theme.mode === "system" ? null : theme.mode,
        ),
      )
      .catch(() => {
        /* The in-app palette also works in a web preview. */
      });
  }, [theme.mode]);
  const [colors, paint] = useState(false);
  const [flowOrder, setFlowOrder] = useState(() =>
    readStorage<string[]>(workflowOrderKey, []),
  );
  const [sortingFlows, sortFlows] = useState(false);
  const workflows = useMemo(
    () => workflowCatalog(templates, flowOrder),
    [templates, flowOrder],
  );
  const [picker, pick] = useState<string | null>(null);
  const [projectConfig, setProjectConfig] = useState<Project | null>(null);
  const [soloReasoningMeta, setSoloReasoningMeta] = useState<Record<string, ReasoningMeta>>({});
  const soloReasoningRequested = useRef(new Set<string>());
  const project = projects.find((p) => p.id === threadProjectId(thread));
  const { outbox, isSending } = useDeliveryQueue(threads, projects, thread, continueConversation, updateRoomView);
  const workflow = project
    ? workflowForRoom(
        restoreWorkflow(project, workflows, thread),
        workflows,
        thread.id,
      )
    : undefined;
  const projectMembers = thread.job?.spec ?? project?.config;
  const focusRoute = projectMembers
    ? projectMembers.members[projectMembers.main - 1]?.route
    : slots[team ? lead : mode];
  const appearance = usePalette(theme, focusRoute);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.mode = appearance["data-mode"];
    root.dataset.palette = appearance["data-palette"];
    const vars = appearance.style as Record<string, string> | undefined;
    if (vars?.["--tone"]) root.style.setProperty("--tone", vars["--tone"]);
    if (vars?.["--tone2"]) root.style.setProperty("--tone2", vars["--tone2"]);
  }, [appearance]);
  // Runtime state belongs to the selected conversation. A busy conversation
  // must not disable navigation or execution in other projects.
  const busy = !!status || !!runtime.starting;
  const required = team ? [lead, reviewer] : [mode];
  const total = required.length + (team ? extra.length : 0);
  const participating = [
    ...required.map((seat) => slots[seat]),
    ...(team ? extra : []),
  ].filter((r): r is Route => !!r);
  const pictured = participating.filter((r) => inPool(r) || soloOnly(r));
  const incomplete = required.some(emptySeat);
  const identical =
    new Set(participating.map((r) => r.id)).size !== participating.length;
  const ready = !incomplete && !identical && participating.every(routeReady);
  const onPictures = (ids?: string[], captionOverride?: string) => {
    change((t) => changeDraftPictures(t, thread, ids, captionOverride), thread.id);
  };
  const preparation = usePicturePreparation();
  const soloExternalDraft = thread.pictureDraft?.caption ?? thread.chatDraft ?? "";
  const soloDraft = {
    value: soloExternalDraft,
    update: setInput,
    flush: () => soloExternalDraft,
    syncNow: setInput,
  };
  const pictures = usePictureComposer({
    room: thread.id, text: soloExternalDraft, setText: setInput, route: slots[team ? lead : mode],
    pictureDraft: project ? undefined : thread.pictureDraft, onPictures, preparation,
  });
  const activeRoom = useRef(thread.id);
  activeRoom.current = thread.id;
  function updatePool(routes: Route[], added: Route[]) {
    const keys = includeInDiscovery(excluded, added);
    writeProfile({ [routeStorage]: routes, [exclusionStorage]: keys });
    setCustom(routes);
    setExcluded(keys);
  }
  async function deleteRoute(r: Route, label: string, fromCheckbox = false) {
    const matches = (o: Route) => matchesRemoval(o, r);
    if (
      threads.some(
        (t) =>
          t.job &&
          !ended(t.job.view) &&
          t.job.spec.members.some((m) => matches(m.route)),
      )
    ) {
      throw Error("该模型还有进行中的项目任务，请在任务结束或停止后删除。");
    }
    const hasKey =
      custom.some((c) => c.id === r.id) && !["client", "none"].includes(r.auth);
    const affected = projects.filter((p) =>
      p.config.members.some((m) => matches(m.route)),
    );
    const pins = readStorage<Route[] | null>(pinStorage, null);
    const pinned = Array.isArray(pins) && pins.some(matches);
    const multipleAliases = isAntigravityOrchestrator(r) &&
      custom.filter(isAntigravityOrchestrator).length > 1;
    const inDraft = threads.some(
      (t) =>
        !t.rows.length &&
        !t.job &&
        [...Object.values(t.slots), ...(t.extra || [])].some(matches),
    );
    const reversible =
      fromCheckbox &&
      !hasKey &&
      !affected.length &&
      !multipleAliases &&
      !pinned &&
      !inDraft &&
      !prefs[r.id];
    const confirmed =
      reversible ||
      (await confirmDialog({
        title: "从模型池删除",
        lines: [
          "从模型池删除「" + label + "」？",
          describeRoute(r) +
            " · " +
            (r.model === "@default" ? "默认模型" : routeModelLabel(r)),
          "将从常用列表和后续选择中移除。历史对话与已完成任务保留。",
          multipleAliases ? "原有的 Neon 和 Carbon 编排入口已合并，本次将同时移除这两个编排入口。" : "",
          pinned ? "此通道也会从左栏的常用模型中移除。" : "",
          inDraft ? "未开始的对话会清空此通道。" : "",
          affected.length
            ? "同时移除 " +
              affected.length +
              " 个项目中的该成员及其阶段绑定。若为主控，由首位剩余成员接任。"
            : "",
          hasKey
            ? "同时删除此通道保存在 Windows 凭据库的密钥。再次使用需要重新配置。"
            : discoveryKey(r)
              ? "不会卸载客户端或修改供应商。默认项可恢复，其他模型可重新添加。"
              : "不会修改外部供应商配置。",
        ].filter(Boolean),
        confirmLabel: "确定删除",
        cancelLabel: "取消",
        danger: true,
      }));
    if (!confirmed) return false;
    const keys = removeFromDiscovery(excluded, r);
    const routes = custom.filter((c) => !matches(c));
    const cleaned = { ...prefs };
    const removed = new Set([
      r.id,
      ...custom.filter(matches).map((c) => c.id),
      ...catalog.filter(matches).map((c) => c.id),
    ]);
    if (r.auth === "client" && r.model === "@default")
      removed.add("native-" + r.engine);
    for (const id of removed) delete cleaned[id];
    const nextProjects = projects.map((p) => {
      if (!affected.includes(p)) return p;
      const config = p.config.members
        .filter((m) => matches(m.route))
        .reduce((cfg, m) => withoutMember(cfg, m.route.id), p.config);
      return { ...p, config };
    });
    const rollback = writeProfile({
      [routeStorage]: routes,
      [exclusionStorage]: keys,
      [nameStorage]: cleaned,
      ...(Array.isArray(pins)
        ? { [pinStorage]: pins.filter((p) => !matches(p)) }
        : {}),
      ...(affected.length ? { "agentschat.projects.1": nextProjects } : {}),
    });
    try {
      if (hasKey) await invoke("route_secret", { route: r, secret: null });
    } catch (e) {
      rollback();
      throw e;
    }
    setCustom(routes);
    setExcluded(keys);
    save(cleaned);
    if (affected.length) setProjects(nextProjects);
    setThreads((prev) =>
      prev.map((t) => {
        if (t.rows.length || t.job) return t;
        const slots = { ...t.slots };
        for (const seat of seats) {
          const entry = slots[seat];
          if (entry && matches(entry)) delete slots[seat];
        }
        return { ...t, slots, extra: t.extra?.filter((o) => !matches(o)) };
      }),
    );
    reloadPins((n) => n + 1);
    record((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([id]) => !removed.has(id)),
      ),
    );
    return true;
  }
  function rescan() {
    record({});
    setError("");
    void refresh();
  }
  async function testRoute(route: Route, preview = false) {
    if (busy || (preview ? !!routeIssue(route) : !routeReady(route))) return;
    const control = new AbortController();
    probe.current = control;
    test(route.id);
    const code = "AC" + crypto.randomUUID().slice(0, 6).toUpperCase();
    try {
      const result = await deliver(
        route,
        [
          {
            role: "user",
            content:
              "连通性检查。只回复以下短码，不要加标点，不要调用工具。" + code,
          },
        ],
        control.signal,
      );
      const ok = result.text.trim() === code;
      record((prev) => ({
        ...prev,
        [route.id]: {
          ok,
          message: ok
            ? "测试通过 · " + (result.elapsed / 1000).toFixed(1) + " s"
            : "已收到回复，但未准确返回短码",
        },
      }));
    } catch (e) {
      record((prev) => ({
        ...prev,
        [route.id]: {
          ok: false,
          message: control.signal.aborted ? "测试已停止" : String(e),
        },
      }));
    } finally {
      probe.current = null;
      test("");
    }
  }
  function testButton(r: Route) {
    const why = reason(r);
    const result = trials[r.id];
    return (
      <div className="connection-status">
        <small
          data-outcome={
            why ? "off" : result ? (result.ok ? "ok" : "fail") : "ready"
          }
        >
          {why || (testing === r.id ? "等待回复…" : result?.message) || (
            <>
              <CheckCircle weight="fill" />
              {r.auth === "client" ? "本机配置" : "已配置"}
            </>
          )}
        </small>
        <button
          title={why || "仅发送一条测试消息"}
          aria-label={testing === r.id ? "停止测试" : "测试 " + title(r)}
          disabled={testing !== r.id && (busy || !!why)}
          onClick={() =>
            testing === r.id ? probe.current?.abort() : testRoute(r)
          }
        >
          {testing === r.id ? "停止" : "测试"}
        </button>
      </div>
    );
  }

  function visit(id: string) {
    markCompletionRead(id);
    select(id);
    setError("");
  }
  function renameRoom(room: { id: string; title?: string }, nextTitle?: string) {
    const title = nextTitle?.trim();
    if (!title) return;
    setThreads((prev) => prev.map((item) => item.id === room.id ? { ...item, title } : item));
  }
  function requestDeleteRoom(room: { id: string }) {
    if (roomIsBusy(room.id)) {
      setRemovalNotice("请先结束当前会话的任务，再删除会话。");
      return;
    }
    setDeleteConfirmation({ id: room.id });
  }
  function roomIsBusy(id: string) {
    const room = threads.find((item) => item.id === id);
    const photo = preparation.byRoom.get(id);
    return !!(photo && "busy" in photo) || isSending(id) || !!runtimes[id]?.starting ||
      !!runtimes[id]?.status ||
      abortByThread.current.has(id) ||
      (!!room?.job && !ended(room.job.view));
  }
  // The native check can finish after a switch, a draft edit, an
  // arriving reply or another deletion. Only the confirmed targets belong to
  // that earlier render. Never restore its entire room list or its selection.
  const currentRooms = useRef({ threads, roomIsBusy });
  useLayoutEffect(() => { currentRooms.current = { threads, roomIsBusy }; });
  function removeConfirmedRooms(ids: Set<string>, notes?: { projectId: string; roomId?: string }, forget = false) {
    const latest = currentRooms.current;
    const original = new Map(threads.map(t => [t.id, t]));
    const targets = latest.threads.filter(t => ids.has(t.id));
    const changed = targets.some(t => original.get(t.id) !== t || latest.roomIsBusy(t.id));
    const newRoom = notes && !notes.roomId && latest.threads.some(t =>
      threadProjectId(t) === notes.projectId && !ids.has(t.id));
    if (changed || newRoom) {
      setRemovalNotice("操作期间会话有更新，已保留会话和草稿。请重新确认删除范围。");
      return;
    }
    if (native && notes && (targets.length || forget)) removedNotes.current.push(notes);
    if (forget && notes) setProjects(prev => prev.filter(p => p.id !== notes.projectId));
    if (!targets.length) return;
    for (const room of targets) {
      removedRooms.current.set(room.id, threadProjectId(room) ?? "");
    }
    // Two deletions may be batched. Never reinsert an old room as fallback.
    const empty = fresh();
    const fallbackId = latest.threads.find(t => !ids.has(t.id))?.id ?? empty.id;
    setThreads(prev => {
      const kept = prev.filter(t => !ids.has(t.id) || original.get(t.id) !== t);
      return kept.length ? kept : [empty];
    });
    select(current => ids.has(current) ? fallbackId : current);
    setRemovalNotice("");
  }
  function requestClearDefaultRooms(rooms: { id: string }[]) {
    const ids = [...new Set(rooms.map((room) => room.id))];
    if (!ids.length) return;
    if (ids.some((id) => roomIsBusy(id))) {
      setRemovalNotice("默认项目中仍有任务正在执行，请先结束任务。");
      return;
    }
    setDefaultClearConfirmation({ ids });
  }
  function clearDefaultRooms(ids: string[]) {
    const remove = new Set(ids);
    if ([...remove].some((id) => roomIsBusy(id))) {
      setRemovalNotice("默认项目中仍有任务正在执行，请先结束任务。");
      return;
    }
    removeConfirmedRooms(remove);
  }
  function requestClearProjectRooms(project: { id: string; name: string }, rooms: { id: string }[]) {
    const ids = [...new Set(rooms.map((room) => room.id))];
    if (!ids.length) return;
    if (ids.some((id) => roomIsBusy(id))) {
      setRemovalNotice(`项目「${project.name}」中仍有任务正在执行，请先结束任务。`);
      return;
    }
    setProjectClearConfirmation({ projectId: project.id, projectName: project.name, ids });
  }
  async function clearProjectRooms(projectId: string, ids: string[]) {
    const remove = new Set(ids);
    if ([...remove].some((id) => roomIsBusy(id))) {
      setRemovalNotice("项目中仍有任务正在执行，请先结束任务。");
      return;
    }
    if (native) {
      try {
        await invoke("flow_check_clear_notes", { projectId });
      } catch (e) {
        setRemovalNotice(String(e));
        return;
      }
    }
    removeConfirmedRooms(remove, { projectId });
  }
  async function deleteRoom(room: { id: string }) {
    if (roomIsBusy(room.id)) {
      setRemovalNotice("请先结束当前会话的任务，再删除会话。");
      return;
    }
    const projectId = threads.find(t=>t.id===room.id)?.projectId;
    if (native && projectId) {
      try { await invoke("flow_check_clear_notes", { projectId, roomId:room.id }); }
      catch (e) { setRemovalNotice(String(e)); return; }
    }
    removeConfirmedRooms(new Set([room.id]), projectId ? { projectId, roomId: room.id } : undefined);
  }
  function updateProject(p: Project) {
    setProjects((list) => list.map((q) => (p.id === q.id ? p : q)));
  }
  async function openProjectDirectory(p: Project) {
    try {
      await invoke("open_local_project_directory", { path: p.path });
    } catch (e) {
      setError(String(e));
    }
  }
  function switchWorkflow(id: string, workflow: Flow) {
    setThreads((prev) =>
      prev.map((t) =>
        // Workflow is a room setting. Keep the current job and its history in
        // place when it changes, including after an accepted task.
        t.id === id && (t.projectId || t.draftProjectId) ? { ...t, workflow } : t,
      ),
    );
  }
  function projectTask(p: Project, seed = "", selected?: Flow) {
    const next = {
      ...fresh(),
      draftProjectId: p.id,
      createdAt: Date.now(),
      seed,
      workflow: selected ?? projectDefault(p, workflows),
    };
    setProjects((prev) => [
      { ...p, folded: false },
      ...prev.filter((it) => it.id !== p.id),
    ]);
    setThreads((prev) => [next, ...retainProjectThreads(prev, undefined, preparation.byRoom)]);
    visit(next.id);
    pick(null);
  }
  function rowsFromJob(currentJob: Job): Row[] {
    const historicalRows: Row[] = currentJob.view.cells.flatMap((cell) => {
      const member = currentJob.spec.members[cell.model - 1];
      const route = member?.route;
      return (cell.responses || []).map((response) => ({
        text: response.text,
        kind: response.kind === "runtime" ? "runtime" : "reply",
        extra: route,
        stage: currentJob.spec.stages[cell.stage - 1]?.title,
        time: response.time || cell.ended || cell.started || currentJob.view.started,
      }));
    });
    const conversationRows = (currentJob.view.conversation || []).map((turn) => ({
      text: turn.text,
      kind: turn.role === "user" ? ("user" as const) : ("reply" as const),
      extra:
        turn.role === "assistant"
          ? currentJob.spec.members[currentJob.spec.main - 1]?.route
          : turn.role === "member"
            ? currentJob.spec.members.find((m) => m.label === turn.agent)?.route
            : undefined,
      stage: "主控对话",
      time: turn.time,
    }));
    const summary = currentJob.view.summary.trim();
    return [
      ...historicalRows,
      ...conversationRows,
      ...(summary
        ? [
            {
              text: summary,
              kind: "reply" as const,
              extra: currentJob.spec.members[0]?.route,
              time: currentJob.view.ended || currentJob.view.started,
            },
          ]
        : []),
    ];
  }
  function continueProject(
    p: Project,
    seed = "",
    selected?: Flow,
    sourceJob: Job | undefined = thread.job,
  ) {
    const currentJob = sourceJob;
    // Starting over must not turn an unfinished follow-up (or its pictures)
    // into a new goal. Leave the original room available in the sidebar.
    if (!currentJob || thread.followupDraft || thread.pictureDraft?.ids.length) {
      projectTask(p, seed, selected ?? workflow);
      return;
    }
    change((t) => ({
      ...t,
      projectId: p.id,
      workflow: selected ?? workflow,
      deliveryMode: undefined,
      reportSourceId: undefined,
      seed,
      agentContext: mergeAgentContexts([
        ...(t.jobHistory || []).map((item) => item.view.agentContext),
        currentJob.view.agentContext,
      ]),
      job: undefined,
      jobHistory: [...(t.jobHistory || []), currentJob],
      rows: [...t.rows, ...rowsFromJob(currentJob)],
    }));
    setError("");
  }
  function convertReport(p: Project, source: Job) {
    // Prepare a draft only. No IPC, no replay of pending messages and no
    // second copy of the lengthy report in the goal or the stored spec.
    if (!canConvert(source, p.id, thread.id, p.path)) return;
    const chosen = workflow?.stages.some(stage => stage.kind === "build" || stage.kind === "slides")
      ? workflow : presets.find(item => item.id === "develop")!;
    change(t => {
      if (t.pictureDraft?.ids.length || t.followupDraft || (t.job ? !ended(t.job.view) : t.seed?.trim())) return t;
      const history = [...(t.jobHistory ?? [])];
      if (t.job && !history.some(h => h.view.id === t.job!.view.id)) history.push(t.job);
      if (!history.some(h => h.view.id === source.view.id)) return t;
      return {
        ...t, job: undefined, jobHistory: history, workflow: chosen,
        seed: reportGoal,
        reportSourceId: source.view.id, draftError: undefined, deliveryMode: "implement",
      };
    });
  }
  function openFolder(
    path: string,
    name: string,
    access?: Access,
  ) {
    const old = projects.find(
      (p) => p.path.toLowerCase() === path.toLowerCase(),
    );
    const selected = orchestratorOptions(
      participating.filter((r) => inPool(r) && routeReady(r)),
    ).map(withPref);
    const candidates = selected.length
      ? selected
      : orchestratorOptions(custom.filter((r) => inPool(r) && routeReady(r)))
          .slice(0, 2)
          .map(withPref);
    const project = old || {
      id: crypto.randomUUID(),
      name,
      path,
      config: {
        ...initialConfig(candidates, picker || "develop"),
        ...loadSchedulingDefaults(),
        permission: access || "read",
      },
    };
    if (!old) setProjects((prev) => [project, ...prev]);
    // Choosing a workflow when opening an existing folder applies only to
    // this new conversation. A separate sidebar action changes its default.
    projectTask(
      project,
      "",
      workflows.find((f) => f.id === picker),
    );
  }
  function requestForget(p: Project) {
    if (threads.some((t) => threadProjectId(t) === p.id && roomIsBusy(t.id))) {
      setRemovalNotice("请先结束项目中的任务，再移除项目。");
      return;
    }
    setProjectDeleteConfirmation(p);
  }
  async function forget(p: Project) {
    if (threads.some((t) => threadProjectId(t) === p.id && roomIsBusy(t.id))) {
      setRemovalNotice("请先结束项目中的任务，再移除项目。");
      return;
    }
    if (native) {
      try { await invoke("flow_check_clear_notes", { projectId:p.id }); }
      catch (e) { setRemovalNotice(String(e)); return; }
    }
    const ids = new Set(threads.filter(t => threadProjectId(t) === p.id).map(t => t.id));
    removeConfirmedRooms(ids, { projectId: p.id }, true);
  }
  function setProjectTemplates(next: Flow[]) {
    // A stage binding belongs to one exact revision of a shared template.
    const changed = templates.filter((f) => !next.includes(f)).map((f) => f.id);
    setProjects((prev) =>
      prev.map((p) => {
        const { flowId, bindings } = p.config;
        const current =
          changed.includes(flowId) && !next.some((f) => f.id === flowId)
            ? presets[0].id
            : flowId;
        const clean = Object.fromEntries(
          Object.entries(bindings).filter(
            ([k]) => !changed.some((id) => k.startsWith(id + ".")),
          ),
        );
        return {
          ...p,
          config: { ...p.config, flowId: current, bindings: clean },
        };
      }),
    );
    setTemplates(next);
  }
  const background = threads
    .filter((t) => native && t.id !== active && t.job && !ended(t.job.view))
    .map((t) => t.job!.view.id)
    .join(",");
  useEffect(() => {
    if (!background) return;
    const ids = new Set(background.split(","));
    const readers = [...ids].map(id => ({ id, read: statusPoll(id) }));
    let stop = false,
      timer = 0,
      receivedPush = false,
      unlisten: (() => void) | undefined;
    const tick = async () => {
      await Promise.all(
        readers.map(async ({ id, read }) => {
          let result: View | null | undefined;
          try {
            result = await read();
            if (!result) return;
          } catch (e) {
            if (!String(e).includes("离线")) return;
          }
          if (stop) return;
          setThreads((prev) => {
            const current = prev.find((t) => t.job?.view.id === id);
            if (!current?.job || ended(current.job.view)) return prev;
            const old = current.job.view;
            if (result && result.version < old.version) return prev;
            const updated = result ? shareSnapshot(old, result) : interrupt(old);
            if (updated === old) return prev;
            return prev.map((t) =>
              t === current
                ? { ...t, job: updateView(current.job!, updated) }
                : t,
            );
          });
        }),
      );
      if (!stop) timer = window.setTimeout(tick, receivedPush ? 4000 : 2200);
    };
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ id: string }>("agentschat:flow-changed", (event) => {
          if (stop || !ids.has(event.payload?.id)) return;
          receivedPush = true;
          clearTimeout(timer);
          timer = window.setTimeout(() => void tick(), 120);
        }),
      )
      .then((fn) => {
        if (stop) fn();
        else unlisten = fn;
      })
      .catch(() => {
        /* Mocked environments may omit Tauri event internals. */
      });
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
      unlisten?.();
    };
  }, [background]);
  function saveJob(job: Job, separate = false) {
    updateRuntime(thread.id, { status: "", starting: false });
    if (separate && project && workflow) {
      const next = { ...fresh(), projectId: project.id, workflow, job };
      setThreads((prev) => [next, ...prev]);
      visit(next.id);
      return;
    }
    change((t) => ({
      ...t, seed: undefined, draftError: undefined, job,
      ...(t.reportSourceId ? { reportSourceId: undefined, deliveryMode: undefined } : {}),
      pictureDraft: t.job ? t.pictureDraft : undefined,
      jobHistory: job.restoredFrom && t.job?.view.id === job.restoredFrom && t.job.view.id !== job.view.id
        ? [...(t.jobHistory ?? []),t.job] : t.jobHistory,
    }));
  }
  function updateRoomView(roomId: string, view: View) {
    change(t => {
      if (!t.job || t.job.view.id !== view.id || t.job.view.version > view.version) return t;
      return { ...t, job: updateView(t.job, view) };
    }, roomId);
  }
  async function continueConversation(thread: Thread, project: Project, pending: PendingUserMessage): Promise<View> {
    const { text: message, time: sentAt, id: messageId, target, imageIds, allowPlanner } = pending;
    const current = thread.job;
    if (!current || !target || !messageId || target.runId !== current.view.id ||
        target.roomId !== thread.id || target.projectId !== project.id)
      throw Error("追加消息目标已变化，请核对原轮记录");
    const origin = { runId: target.runId, message, sentAt, messageId, retryOf: target.retryOf };
    if (!target.nextPlan) {
      // A lost IPC reply can follow a completed provider call. Only query the
      // receipt from here on. Never resubmit through another transport.
      const uploads = await imageArgs(imageIds, current.spec.members[current.spec.main - 1]?.route, allowPlanner);
      const result = await invoke<View>("flow_message", {
        id: target.runId, projectId: target.projectId, roomId: target.roomId,
        message, sentAt, messageId, retryOf: target.retryOf, ...uploads,
      });
      updateRoomView(target.roomId, result);
      return result;
    }
    if (!ended(current.view)) throw Error("原轮尚未结束，未创建新计划");
    const updated = current.view;
    const nextGoal = [
      "用户追加要求：",
      message.trim(),
    ].join("\n");
    // Keep the same project thread and replace its active run in place. The
    // previous run stays in this thread's history, while the new plan remains
    // visible in the same conversation window instead of opening a new room.
    const workflow = workflowForRoom(restoreWorkflow(project, workflows, thread), workflows, thread.id);
    if (!workflow) throw Error("当前会话没有可用工作流");
    const inheritedContext = mergeAgentContexts([
      ...(thread.jobHistory || []).map((item) => item.view.agentContext),
      current.view.agentContext,
      updated.agentContext,
    ]);
    const publicContext = appendPublicAgentRepliesForMembers(
      inheritedContext,
      project.config.members,
      updated.cells,
      updated.id,
    );
    const baseSpec = getSpec(
      project,
      workflow,
      nextGoal,
      appendAgentContextForMembers(publicContext, project.config.members,
        { time: sentAt, role: "user", text: message, agent: "用户", messageId }),
      thread.id,
      thread.brief,
    );
    const delivery = prepareDelivery(baseSpec, deliveryChoice(pending.deliveryMode ?? thread.deliveryMode));
    if (delivery.problem) throw new DeliveryError(delivery.problem);
    const nextSpec = delivery.spec;
    // Very old persisted runs predate the project/room ledger and cannot be
    // used as an origin. A new explicit user message can still start the next
    // plan in this same room without replaying any old pending delivery.
    const legacyOrigin = !updated.projectId || !updated.roomId;
    const uploads = await imageArgs(imageIds, nextSpec.members[nextSpec.main - 1]?.route, allowPlanner);
    const nextView = await invoke<View>(
      "flow_plan",
      { spec: nextSpec, ...(!legacyOrigin && { origin }), ...uploads },
    );
    const syntheticAppend = legacyOrigin
      ? [{
          id: messageId,
          runId: updated.id,
          sentAt,
          time: sentAt,
          status: "applied" as const,
          needsPlan: true,
          successor: nextView.id,
        }]
      : [];
    const mergedView: View = {
      ...nextView,
      ...(legacyOrigin && { sourceRunId: updated.id }),
      conversation: [
        ...(updated.conversation || []),
        ...(nextView.conversation || []).filter(turn => turn.messageId === messageId),
        ...(legacyOrigin && !(nextView.conversation || []).some(turn => turn.messageId === messageId)
          ? [{ time: sentAt, role: "user", text: message, messageId, imageIds }]
          : []),
      ],
      agentContext: nextView.agentContext ?? nextSpec.agentContext,
      appendMessages: mergeAppendMessages(current.view.appendMessages, updated.appendMessages, nextView.appendMessages, syntheticAppend),
    };
    change((t) => t.job?.view.id !== current.view.id ? t : ({
      ...t,
      seed: undefined,
      agentContext: mergedView.agentContext,
      job: { spec: nextSpec, view: mergedView },
      jobHistory: [...(t.jobHistory || []), current],
    }), target.roomId);
    return mergedView;
  }
  useEffect(() => {
    try {
      writer.value("agentschat.projects.1", projects);
      writer.value("agentschat.workflows.1", templates);
      // Project jobs are deliberately stored with their public agent replies
      // and test evidence. Raw prompts, credentials and hidden reasoning are
      // never part of the View model, so there is no lossy "reduced" copy.
      const retained = retainProjectThreads(threads, active);
      let serializedRooms: string | null = null;
      let localFailed = false;
      try {
        serializedRooms = writer.rooms(storage, retained, pendingAcks.current.size > 0);
      } catch (err) {
        localFailed = true;
        if (err && typeof err === "object" && "payload" in err && typeof err.payload === "string") {
          serializedRooms = err.payload;
        }
      }
      if (native && serializedRooms) {
        userMutatedRooms.current = true;
        void invoke("rooms_store_save", { roomsJson: serializedRooms })
          .then(() => {
            if (localFailed) setUnsaved(false);
          })
          .catch(() => {
            if (localFailed) setUnsaved(true);
          });
      } else if (localFailed) {
        setUnsaved(true);
      }
      if (localFailed) return;
      if (removedRooms.current.size) pruneOrphanRunStorage(retained);
      // The preflight never deletes anything. Recheck the committed list
      // before releasing notes, including when a local write had to be retried.
      for (const notes of removedNotes.current.splice(0)) {
        if (threads.some(t => notes.roomId ? t.id === notes.roomId : threadProjectId(t) === notes.projectId)) continue;
        void invoke("flow_clear_notes", notes).catch(() =>
          setRemovalNotice("会话已删除，未能清理对应的本机交接笔记和任务记录。"));
      }
      // Delete excerpts only after the corresponding history deletion commits.
      if (removedRooms.current.size) {
        const rooms = [...removedRooms.current].filter(([id]) => !retained.some(t => t.id === id))
          .map(([id, project]) => [project, id]);
        removedRooms.current.clear();
        if (native && rooms.length) void invoke("clear_interrupted_output", { rooms }).catch(() =>
          setRemovalNotice("会话已删除，未能清理本机中断输出记录。"));
      }
      // Reading a result does not consume it. Only release the host copy once
      // the corresponding terminal turn is safely in this room's history.
      for (const [id, roomId] of pendingAcks.current) {
        const room = retained.find(t => t.id === roomId);
        if (!room) {
          pendingAcks.current.delete(id);
          continue;
        }
        if (!room.rows.some(row => row.id === id)) continue;
        pendingAcks.current.delete(id);
        void invoke("route_chat_ack", { id, roomId }).catch(() => { /* bounded host cache */ });
      }
      writer.value(activeRoomKey, active);
      const references = pictureReferences(retained);
      const dropped = [...savedPictures.current].filter(id => !references.has(id));
      savedPictures.current = references;
      void releasePictures(dropped, storage, retained.map(t => t.id)).catch(() => { /* preserve data on storage errors */ });
      if (!localFailed) setUnsaved(false);
    } catch {
      setUnsaved(true);
    }
  }, [threads, projects, templates, active]);
  useEffect(() => {
    if (rows.length || status || error)
      bottom.current?.scrollIntoView({ block: "end" });
    else bottom.current?.parentElement?.scrollTo({ top: 0 });
    setCopied(-1);
  }, [rows, status, error]);
  useEffect(() => {
    setVisibleRows(40);
  }, [thread.id]);
  const shortcutRef = useRef({
    createNew: () => {
      if (project) projectTask(project);
      else create("team");
    },
    togglePool: () => setPool((p) => !p),
    openSettings: () => setSettingsOpen(true),
    togglePalette: () => setPaletteOpen((o) => !o),
    stopActive: () => {
      const ctrl = abortByThread.current.get(activeRoom.current);
      if (ctrl) {
        ctrl.abort();
        updateRuntime(activeRoom.current, { status: "正在停止当前请求" });
      }
    },
  });
  shortcutRef.current = {
    createNew: () => {
      if (project) projectTask(project);
      else create("team");
    },
    togglePool: () => setPool((p) => !p),
    openSettings: () => setSettingsOpen(true),
    togglePalette: () => setPaletteOpen((o) => !o),
    stopActive: () => {
      const ctrl = abortByThread.current.get(activeRoom.current);
      if (ctrl) {
        ctrl.abort();
        updateRuntime(activeRoom.current, { status: "正在停止当前请求" });
      }
    },
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        shortcutRef.current.togglePalette();
      } else if (key === "n" && !event.shiftKey) {
        event.preventDefault();
        shortcutRef.current.createNew();
      } else if (key === "b" || key === "\\") {
        event.preventDefault();
        shortcutRef.current.togglePool();
      } else if (key === ",") {
        event.preventDefault();
        shortcutRef.current.openSettings();
      } else if (key === ".") {
        event.preventDefault();
        shortcutRef.current.stopActive();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const commandItems = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      { id: "act-new-team", group: "动作", title: "新建双模型协作", shortcut: "Ctrl+N", run: () => create("team") },
      { id: "act-pool", group: "动作", title: pool ? "收起模型池" : "展开模型池", shortcut: "Ctrl+B", run: () => setPool((p) => !p) },
      { id: "act-settings", group: "动作", title: "打开设置中心", shortcut: "Ctrl+,", run: () => setSettingsOpen(true) },
      { id: "act-theme", group: "动作", title: "外观与配色", run: () => paint(true) },
    ];
    if (native) {
      list.push(
        { id: "act-open-project", group: "动作", title: "打开项目文件夹", run: () => pick("") },
        { id: "act-providers", group: "动作", title: "配置供应商与客户端", run: () => show("codex") },
      );
    }
    for (const p of projects) {
      list.push({
        id: `proj-${p.id}`,
        group: "项目",
        title: `新建任务 · ${p.name}`,
        subtitle: p.path,
        run: () => projectTask(p),
      });
    }
    for (const r of threads) {
      const label = r.title?.trim() || r.job?.spec.goal?.split(/\r?\n/)[0]?.trim().slice(0, 40) || r.job?.spec.title || r.rows[0]?.text?.trim().slice(0, 40) || r.seed?.trim().slice(0, 40) || "新会话";
      const proj = projects.find((p) => p.id === threadProjectId(r));
      list.push({
        id: `room-${r.id}`,
        group: "会话",
        title: label,
        subtitle: proj ? proj.name : r.mode === "team" ? "双模型协作" : "单聊",
        keywords: `${r.job?.spec.title ?? ""} ${r.job?.spec.goal ?? ""}`,
        run: () => visit(r.id),
      });
    }
    return list;
  }, [projects, threads, pool, native]);
  function create(
    next: Thread["mode"],
    selected?: Route,
    onlyThisChat = false,
  ) {
    const t = fresh(next, lead);
    if (next === "team" && team && !project)
      for (const seat of seats)
        if (inPool(slots[seat])) t.slots[seat] = slots[seat];
    if (selected && next !== "team") {
      t.slots[next] = selected;
      if (onlyThisChat) t.soloOnly = selected.id;
    }
    if (next === "team" && team && !project) t.extra = extra.filter(inPool);
    setThreads((prev) => [
      t,
      ...retainProjectThreads(prev, undefined, preparation.byRoom),
    ]);
    select(t.id);
    setError("");
  }
  function change(update: (t: Thread) => Thread, id = thread.id) {
    setThreads((prev) => prev.map((t) => (t.id === id ? update(t) : t)));
  }
  function submitProjectDraft(id: string, goal: string) {
    updateRuntime(id, { status: "正在规划", starting: true, error: "", retryText: "" });
    setThreads((prev) => prev.map((t) =>
      t.id === id ? commitProjectDraft(t, Date.now(), goal) : t,
    ));
  }
  async function run(_authorized = false, suppliedTask?: string) {
    const flushed = suppliedTask === undefined ? soloDraft.flush() : undefined;
    const task = (suppliedTask ?? (pictures.ids.length ? pictures.message : flushed ?? pictures.message)).trim();
    const threadId = thread.id;
    const imageIds = suppliedTask ? runtime.retryImageIds : pictures.ids;
    const allowPlanner = pictures.allowPlanner() && pictures.ids.join() === imageIds?.join();
    if (!suppliedTask && pictures.disabled) return;
    if (imageIds?.length && imageIssue(slots[team ? lead : mode])) {
      setError(imageIssue(slots[team ? lead : mode]));
      return;
    }
    if (!task || !ready || busy || abortByThread.current.has(threadId)) return;
    const control = new AbortController();
    abortByThread.current.set(threadId, control);
    updateRuntime(threadId, { status: "正在准备", requestId: "", error: "", retryText: "", retryImageIds: undefined });
    const append = (r: Row) => change((t) => ({ ...t, rows: [...t.rows, { ...r, time: r.time || Date.now() }] }), threadId);
    change((t) => ({
      ...t,
      slots,
      rows: [...t.rows, { id: crypto.randomUUID(), text: task, kind: "user", time: Date.now(),
        imageIds: imageIds?.length ? imageIds : undefined }],
    }), threadId);
    setError("");
    if (!suppliedTask || (pictures.message === task && pictures.ids.join() === (imageIds ?? []).join())) {
      soloDraft.syncNow("");
      pictures.clear();
    }
    let solo: SoloRequest | undefined;
    try {
      if (team) {
        const past = rows
          .filter((r) => r.kind !== "runtime" && (!r.model || r.stage === "定稿"))
          .map((r) => (r.model ? "定稿" : "用户") + "：" + r.text)
          .join("\n");
        const runId = crypto.randomUUID();
        const started = new Map<string, number>();
        await runTeam(
          past ? "本会话最近记录：\n" + past + "\n本轮请求：" + task : task,
          slots[lead]!,
          [slots[reviewer]!, ...extra],
          (route, messages, signal, stage) => deliver(route, messages, signal, stage === "起草" ? imageIds : undefined, allowPlanner),
          (stage, r, reply, phaseStatus = reply ? "completed" : "running", detail) => {
            const slot = seats.find((m) => slots[m]?.id === r.id);
            const runKey = `${runId}:${stage}:${r.id}`;
            const now = Date.now();
            if (phaseStatus === "running") started.set(runKey, now);
            const elapsed = started.has(runKey) ? now - started.get(runKey)! : reply?.elapsed;
            if (phaseStatus !== "running") {
              change((t) => ({
                ...t,
                rows: t.rows.map((row) =>
                  row.runKey === runKey
                    ? {
                        ...row,
                        phaseStatus,
                        elapsed,
                        text:
                          title(r) +
                          " " +
                          (phaseStatus === "completed"
                            ? "已完成"
                            : phaseStatus === "stopped"
                              ? "已停止"
                              : "失败") +
                          (detail && phaseStatus === "failed" ? " · " + detail : ""),
                      }
                    : row,
                ),
              }), threadId);
            }
            if (reply)
              append({
                ...reply,
                kind: "reply",
                model: slot ?? reviewer,
                extra: slot ? undefined : r,
                stage,
                phaseStatus: "completed",
                runKey,
              });
            else if (phaseStatus === "running") {
              updateRuntime(threadId, { status: title(r) + " 正在" + stage });
              append({
                id: runKey,
                text: title(r) + " 正在" + stage,
                kind: "runtime",
                model: slot ?? reviewer,
                extra: slot ? undefined : r,
                stage,
                phaseStatus,
                runKey,
                time: now,
              });
            }
          },
          control.signal,
          !!imageIds?.length,
        );
      } else {
        updateRuntime(threadId, { status: name(mode) + " 正在回复" });
        const requestId = crypto.randomUUID();
        const runKey = `${requestId}:单聊:${mode}`;
        solo = { roomId: threadId, id: requestId };
        const startedAt = Date.now();
        append({
          text: name(mode) + " 正在回复",
          kind: "runtime",
          model: mode,
          phaseStatus: "running",
          runKey,
          requestId,
          time: startedAt,
        });
        const history: Message[] = soloHistory(rows)
          .slice(-20)
          .map((r) => ({
          role: r.model ? "assistant" : "user",
          content: r.text,
          }));
        const reply = await deliver(
          slots[mode]!,
          [...history, { role: "user", content: task }],
          control.signal,
          imageIds,
          allowPlanner,
          solo,
        );
        if (!control.signal.aborted) {
          const time = Date.now();
          finishSolo(solo, { status: "completed", text: reply.text, time, elapsed: time - startedAt, usage: reply.usage });
        }
      }
    } catch (e) {
      if (!control.signal.aborted) {
        if (solo) finishSolo(solo, { status: "failed" });
        const message = String(e) + "。可修改后重新发送。";
        updateRuntime(threadId, { error: message, retryText: task, retryImageIds: imageIds });
        // Restore the full failed turn to its originating room even when the
        // user has already switched away. Never replace a more recent draft.
        change(t => t.chatDraft || t.pictureDraft ? t : {
          ...t, chatDraft: imageIds?.length ? undefined : task,
          pictureDraft: imageIds?.length ? { ids: imageIds, caption: task } : undefined,
        }, threadId);
        if (threadId === activeRoom.current) setError(message);
      }
    } finally {
      if (control.signal.aborted) {
        if (solo) finishSolo(solo, { status: "stopped" });
        if (threadId === activeRoom.current) setError("已停止后续派发，当前请求可能已计费。");
      }
      updateRuntime(threadId, { status: "", requestId: "" });
      abortByThread.current.delete(threadId);
    }
  }
  const shownRows = rows.slice(-visibleRows);
  return (
    <div
      {...appearance}
      style={
        {
          "--tone": (appearance.style as Record<string, string> | undefined)?.["--tone"],
          "--tone2": (appearance.style as Record<string, string> | undefined)?.["--tone2"],
          // Preserve the preferred widths when the window shrinks. Leave space
          // for the conversation, even if both rails were set to their maximum.
          "--nav-width": pool ? `min(${navWidth}px, max(180px, 100vw - 640px))` : `${navWidth}px`,
          "--pool-width": `min(${poolWidth}px, max(260px, 100vw - var(--nav-width) - 330px))`,
          "--reply-preview-lines": reading.lines,
        } as CSSProperties
      }
      className={
        "shell" + (pool ? " open" : "") + (project ? " project-mode" : "")
      }
      onContextMenu={(event) => {
        if (!allowNativeContextMenu(event.nativeEvent)) event.preventDefault();
      }}
    >
      <nav className={dialog ? "has-dialog" : undefined}>
        <div className="logo">
          <img
            className="app-mark"
            src={appIcon}
            alt=""
            width={36}
            height={36}
            draggable={false}
          />
          AgentsChat
        </div>
        <button className="new" onClick={() => create("team")}>
          <Plus size={17} />
          新建协作
        </button>
        <SoloShortcuts
          revision={pinRevision}
          onDelete={native ? deleteRoute : undefined}
          routes={projectOptions}
          current={team ? undefined : slots[mode]}
          start={(r) => create(firstSeat, r)}
          reason={reason}
          disabled={false}
          configure={native ? () => show("codex") : undefined}
          refresh={rescan}
          checking={checking}
        />
        <button disabled={!native} onClick={() => show("codex")}>
          <Plus size={18} />
          配置供应商
        </button>
        {native && (
          <button
            className="open-folder"
            title="打开项目"
            onClick={() => pick("")}
          >
            <FolderPlus size={18} />
            打开项目
          </button>
        )}
        <small className="recent-label">最近会话</small>
        {removalNotice && <div className="room-removal-notice">
          <span role="status">{removalNotice}</span>
          <button aria-label="关闭会话操作提示" onClick={() => setRemovalNotice("")}><X size={14} /></button>
        </div>}
        <section>
          {native && (
            <FolderList
              pageSize={reading.rooms}
              projects={projects}
              rooms={threads}
              workflows={workflows}
              onWorkflow={switchWorkflow}
              onDefault={(p, flow) =>
                updateProject({
                  ...p,
                  config: { ...p.config, flowId: flow.id },
                })
              }
              active={thread.id}
              onVisit={visit}
              onNew={(p) => projectTask(p)}
              onForget={requestForget}
              onFold={(p) => updateProject({ ...p, folded: !p.folded })}
              onConfigureProject={(p) => setProjectConfig(p)}
              onOpenDirectory={openProjectDirectory}
              onRenameRoom={(room, title) => renameRoom(room, title)}
              onDeleteRoom={(room) => requestDeleteRoom(room)}
              onClearDefaultRooms={(rooms) => requestClearDefaultRooms(rooms)}
              onClearProjectRooms={(project, rooms) => requestClearProjectRooms(project, rooms)}
              runtimeStates={runtimes}
              completionUnreadIds={completionUnread}
              renderStandaloneIcon={(room) => {
                const standalone = room as Thread;
                const activity = threadActivity(standalone);
                if (activity.state === "running") {
                  return <span className="agent-activity-spinner" role="status" aria-label={activity.label} title={activity.label} />;
                }
                if (activity.state === "completed") {
                  const unread = completionUnread.has(standalone.id);
                  if (unread) {
                    return <span className="agent-completion-dot unread" role="status" aria-label="任务完成，点击会话标记为已读" title="任务完成，点击会话标记为已读" />;
                  }
                  return standalone.mode === "team" || !standalone.slots[standalone.mode]
                    ? <UsersThree size={18} aria-label={activity.label} />
                    : <Portrait route={withPref(standalone.slots[standalone.mode]!)} size={20} />;
                }
                if (activity.state === "waiting") return <span role="img" aria-label={activity.label} title={activity.label}><Clock size={17} aria-hidden="true" /></span>;
                if (activity.state === "failed") return <span role="img" aria-label={activity.label} title={activity.label}><WarningCircle size={17} aria-hidden="true" /></span>;
                if (activity.state === "interrupted")
                  return <span className="interrupted-label" role="status" aria-label={activity.label}>{activity.label}</span>;
                if (activity.state === "stopped") return <span role="img" aria-label={activity.label} title={activity.label}><Stop size={17} aria-hidden="true" /></span>;
                return standalone.mode === "team" || !standalone.slots[standalone.mode]
                  ? <UsersThree size={18} />
                  : <Portrait route={withPref(standalone.slots[standalone.mode]!)} size={20} />;
              }}
              disabled={false}
            />
          )}
        </section>
        {native && <MonitorButton />}
        <div className="appearance-row">
          <button className="palette-link" onClick={() => paint(true)}>
            <Palette size={18} />
            外观与配色 <i />
          </button>
          <ModeSwitch
            current={theme}
            light={appearance["data-mode"] === "light"}
            update={setTheme}
          />
        </div>
        <footer className="app-footer">
          <span>本机保存 · {native ? "桌面版" : "Web 版"}<br />基于 CrewVela · MIT</span>
          <button type="button" className="settings-entry" aria-label="设置" title="设置 (Ctrl+,)"
            aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
            <Gear size={20} />
          </button>
        </footer>
        <SidebarResize
          side="left"
          width={navWidth}
          min={180}
          max={420}
          onResize={setNavWidth}
        />
      </nav>
      {settingsOpen && <SettingsCenter
        native={native}
        projects={projects}
        active={project}
        job={thread.job}
        workflow={workflow}
        workflows={workflows}
        custom={templates}
        onCustom={setProjectTemplates}
        routes={projectOptions}
        routeIssue={routeIssue}
        refresh={rescan}
        checking={checking}
        update={updateProject}
        layout={{ nav: navWidth, pool: poolWidth, ...reading }}
        resize={({ nav, pool, rooms, lines }) => {
          setNavWidth(nav);
          setPoolWidth(pool);
          setReading({ rooms, lines });
        }}
        theme={() => paint(true)}
        providers={() => show("codex")}
        sort={() => sortFlows(true)}
        close={() => setSettingsOpen(false)}
      />}
      {native && <MonitorSettings />}
      {native && project && workflow ? (
        <Workspace
          key={thread.id}
          project={project}
          deliveryMode={deliveryChoice(thread.deliveryMode)}
          onDeliveryMode={deliveryMode => change(t => ({ ...t, deliveryMode }))}
          reportSourceId={thread.reportSourceId}
          onConvert={source => convertReport(project, source)}
          onDetach={() => change(t => ({ ...t, reportSourceId: undefined, deliveryMode: defaultDelivery,
            seed: t.seed === reportGoal ? "" : t.seed, draftError: undefined }))}
          job={thread.job}
          queueKey={thread.id}
          brief={thread.brief}
          onBrief={brief => change(t => ({ ...t, brief }), thread.id)}
          history={thread.jobHistory || []}
          seed={thread.seed}
          followupDraft={thread.followupDraft ?? ""}
          setFollowupDraft={text => change(t => editMessageDraft(t, "followupDraft", text), thread.id)}
          pictureDraft={thread.pictureDraft}
          onPictures={onPictures}
          preparation={preparation}
          draftError={thread.draftError}
          agentContext={thread.agentContext ?? thread.job?.view.agentContext}
          userAvatar={userAvatar}
          userName={userName}
          setGoal={(seed) => change((t) => (t.job ? t : { ...t, seed }))}
          options={projectOptions}
          custom={templates}
          workflows={workflows}
          flow={workflow}
          onWorkflow={(next) => switchWorkflow(thread.id, next)}
          onSort={() => sortFlows(true)}
          change={updateProject}
          onReasoning={(route, value) => setProjects(prev => prev.map(p =>
            p.id === project.id ? updateProjectReasoning(p, route, value) : p,
          ))}
          onJob={saveJob}
          onSubmit={(goal) => submitProjectDraft(thread.id, goal)}
          onDraftError={(message) => {
            updateRuntime(thread.id, { status: "", starting: false });
            change((t) => recordProjectDraftError(t, message), thread.id);
          }}
          onView={(view) => updateRoomView(thread.id, view)}
          onCustom={setProjectTemplates}
          again={(s, chosen) =>
            continueProject(project, s, chosen ?? (s ? workflow : undefined))
          }
          outbox={outbox}
          remove={() => requestDeleteRoom(thread)}
          issue={routeIssue}
          refresh={rescan}
          checking={checking}
          pool={pool}
          toggle={() => setPool(!pool)}
          poolWidth={poolWidth}
          onResizePool={setPoolWidth}
          onProvider={() => show("codex")}
          lock={(value) => updateRuntime(thread.id, { starting: value })}
          unsaved={unsaved}
        />
      ) : (
        <>
          <main>
            <header>
              <strong>
                {team
                  ? extra.length
                    ? total + " 人协作"
                    : "双模型协作"
                  : name(mode)}
              </strong>
              {rows.length > 0 && (
                <button
                  type="button"
                  title="导出对话为 Markdown"
                  aria-label="导出对话"
                  onClick={() => exportSoloMarkdown(thread, title)}
                >
                  <DownloadSimple size={18} />
                </button>
              )}
              <button
                aria-label="删除会话"
                disabled={busy}
                onClick={() => requestDeleteRoom(thread)}
              >
                <Trash size={18} />
              </button>
              <button title="切换模型池 (Ctrl+B)" aria-label="切换模型池" onClick={() => setPool(!pool)}>
                <SidebarSimple size={21} />
              </button>
            </header>
            <section
              className="feed"
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.scrollTop < 48 && visibleRows < rows.length)
                  setVisibleRows((n) => Math.min(rows.length, n + 40));
              }}
            >
              {visibleRows < rows.length && (
                <button
                  className="history-more"
                  onClick={() => setVisibleRows((n) => Math.min(rows.length, n + 40))}
                >
                  ↑ 加载更早消息（还剩 {rows.length - visibleRows} 条）
                </button>
              )}
              {!rows.length && (
                <div className="intro">
                  <div>
                    {!pictured.length && (
                      <img
                        src={appIcon}
                        className="empty-art"
                        alt=""
                        width={82}
                        height={82}
                      />
                    )}
                    {pictured.map((r, i) => (
                      <Portrait key={i} route={withPref(r)} size={76} />
                    ))}
                  </div>
                  <h1>
                    {incomplete
                      ? team
                        ? "选择两位协作成员"
                        : "选择单聊模型"
                      : team
                        ? extra.length
                          ? "多人审查，汇总定稿"
                          : "两位成员，一份定稿"
                        : "和" + name(mode) + "聊聊"}
                  </h1>
                  <p>
                    {incomplete
                      ? native
                        ? team
                          ? "分别指定起草和审查通道，或从左侧开始单聊。"
                          : "从模型池中选择一个通道。"
                        : "从本机服务实际提供的模型中选择通道。"
                      : team
                        ? name(lead) +
                          " 起草，" +
                          name(reviewer) +
                          (extra.length
                            ? "等 " + (extra.length + 1) + " 位成员"
                            : "") +
                          " 独立审查，再由 " +
                          name(lead) +
                          " 修订。"
                        : "当前对话只发送给 " + name(mode)}
                  </p>
                  {incomplete ? (
                    <>
                    {projectOptions.length > 0 && (
                      <div className="role-setup" aria-label="选择协作角色通道">
                        <div className="role-setup-heading">
                          <strong>选择本轮通道</strong>
                          <small>从已配置通道中分别指定角色，连接状态会同步显示</small>
                        </div>
                        <input
                          aria-label="搜索已配置通道"
                          placeholder="搜索已配置通道或模型"
                          value={channelSearch}
                          onChange={(event) => setChannelSearch(event.target.value)}
                        />
                        {required.map((seat) => {
                          const selected = slots[seat];
                          const filtered = orchestratorOptions(projectOptions, selected).filter((route) => {
                            const query = channelSearch.trim().toLowerCase();
                            return route.id === selected?.id || !query || `${title(route)} ${route.provider} ${labels[route.engine]} ${route.model}`.toLowerCase().includes(query);
                          });
                          return (
                            <label className="role-slot" key={seat}>
                              <span><b>{team ? (seat === lead ? "起草与定稿" : "独立审查") : "当前对话"}</b><small>{selected && !emptySeat(seat) ? (routeReady(selected) ? "已连接" : reason(selected)) : "未选择"}</small></span>
                              <select
                                aria-label={team ? (seat === lead ? "起草与定稿通道" : "独立审查通道") : "单聊通道"}
                                value={inPool(selected) ? selected!.id : ""}
                                onChange={(event) => {
                                  const route = projectOptions.find((item) => item.id === event.target.value);
                                  if (route) change((t) => ({ ...t, slots: { ...t.slots, [seat]: route } }));
                                }}
                              >
                                <option value="">请选择已配置通道</option>
                                {filtered.map((route) => <option key={route.id} value={route.id}>{labels[route.engine]} · {title(route)} · {route.auth === "client" ? "本机" : route.provider}{routeReady(route) ? "" : `（${reason(route)}）`}</option>)}
                              </select>
                            </label>
                          );
                        })}
                        <small className="role-setup-summary">选择后将显示 {team ? "起草、审查、定稿" : "单聊"} 角色和本轮调用次数。成员可以在模型面板继续添加或交换。</small>
                      </div>
                    )}
                    <div className="setup-actions">
                      {native && (
                        <button
                          onClick={() => show("direct")}
                          className="strong"
                        >
                          <Plus size={16} />
                          配置/添加供应商
                        </button>
                      )}
                      {projectOptions.length > 0 && (
                        <button
                          onClick={() => {
                            setPool(true);
                            requestAnimationFrame(() => {
                              const target = emptySelect.current;
                              target?.focus();
                              try {
                                target?.showPicker?.();
                              } catch {
                                // Embedded views may allow focus only.
                              }
                            });
                          }}
                        >
                          <UsersThree size={16} />
                          选择通道
                        </button>
                      )}
                      {!native && !projectOptions.length && (
                        <button onClick={rescan} disabled={checking}>
                          <ArrowsClockwise size={16} />
                          重新检测模型
                        </button>
                      )}
                    </div>
                    </>
                  ) : (
                    <button
                      disabled={!pictures.canRestore}
                      title={pictures.canRestore ? undefined : pictures.value || pictures.ids.length
                        ? "已有草稿，请先处理当前文字或图片再使用示例。"
                        : "正在准备图片，请稍候。"}
                      onClick={() =>
                        soloDraft.syncNow(
                          team
                            ? "为一个待办清单应用设计三个验收用例，包含边界情况。"
                            : "请用一句话介绍你可以帮我做什么。",
                        )
                      }
                    >
                      <Flask />
                      试试示例任务
                    </button>
                  )}
                  {native && team && (
                    <div className="start-project">
                      <span>
                        <Sparkle weight="fill" /> 在项目目录中协作
                        <SortWorkflows open={() => sortFlows(true)} />
                      </span>
                      <WorkflowChoices
                        flows={workflows}
                        choose={(f) => pick(f.id)}
                      />
                    </div>
                  )}
                </div>
              )}
              {shownRows.map((r, i) => {
                const rowIndex = rows.length - shownRows.length + i;
                const expandKey = r.id || `${thread.id}:${rowIndex}`;
                return (
                  <SoloChatRow
                    key={rowIndex}
                    row={r}
                    rowIndex={rowIndex}
                    totalRows={rows.length}
                    allRows={rows}
                    threadId={thread.id}
                    team={team}
                    busy={busy}
                    slots={slots}
                    copied={copied}
                    expanded={expandedReplies[thread.id]?.[expandKey] ?? true}
                    canSwitchModel={projectOptions.length > 1}
                    titleOf={title}
                    withPref={withPref}
                    onToggleExpand={(key, open) => {
                      setExpandedReplies((current) => ({
                        ...current,
                        [thread.id]: { ...(current[thread.id] || {}), [key]: open },
                      }));
                    }}
                    onCopy={async (text, idx) => {
                      try {
                        await navigator.clipboard.writeText(text);
                        setCopied(idx);
                      } catch {
                        setError("请选中文本手动复制");
                      }
                    }}
                    onRegenerate={(text) => void run(false, text)}
                    onSwitchModel={(speaker) => {
                      const nextRoute = projectOptions.find((o) => o.id !== speaker.id && !reason(o));
                      if (!nextRoute) return;
                      const cloned: Thread = {
                        ...fresh(firstSeat, lead),
                        slots: { [firstSeat]: nextRoute },
                        rows: rows.filter((item) => item.kind !== "runtime").slice(-16),
                        title: (thread.title || rows[0]?.text?.slice(0, 20) || "对话") + " · 续聊",
                      };
                      setThreads((prev) => [cloned, ...prev]);
                      visit(cloned.id);
                    }}
                    onEditResend={(text) => soloDraft.syncNow(text)}
                  />
                );
              })}
              {status &&
                (native ? (
                  <ChatMonitor key={requestId} id={requestId} status={status} />
                ) : (
                  <p className="wait">{status}…</p>
                ))}
              {(error || runtime.error || unsaved) && (
                <p role="alert">
                  {error || runtime.error} {unsaved && "本地存储已满，当前内容尚未保存。"}
                  {runtime.retryText && (
                    <button
                      type="button"
                      className="soft compact-copy"
                      onClick={() => void run(false, runtime.retryText)}
                    >
                      重试上一条{runtime.retryImageIds?.length ? `（含 ${runtime.retryImageIds.length} 张图）` : ""}
                    </button>
                  )}
                </p>
              )}
              <div ref={bottom} hidden={!rows.length && !status && !error} />
            </section>
            <div className="input" {...pictures.handlers}>
              {pictures.tray}
              <textarea
                aria-label="输入消息"
                placeholder="输入消息，Enter 发送，Shift / Ctrl + Enter 换行"
                aria-keyshortcuts="Enter Shift+Enter Control+Enter"
                maxLength={8000}
                value={pictures.value}
                onChange={(e) => pictures.update(e.target.value)}
                onKeyDown={(e) => composerKey(e, pictures.update, () => void run())}
              />
              <div>
                {native && pictures.button}
                <small className="photo-compose-note">
                  {incomplete
                    ? team
                      ? "请先选择起草和审查模型"
                      : "请先选择模型"
                    : checking && !ready
                      ? "正在检查模型"
                      : identical
                        ? "请为每名成员选择不同通道"
                        : !ready
                          ? "请检查所需模型和客户端"
                          : team
                            ? "本轮最多 " + (3 + extra.length) + " 次调用"
                            : "本轮 1 次调用"}{" "}
                  {native && !imageIssue(slots[team ? lead : mode]) ? (team ? "· 原图仅随起草发送" : "") : "· 仅文本"}
                </small>
                {status ? (
                  <button
                    onClick={() => {
                      abortByThread.current.get(thread.id)?.abort();
                      updateRuntime(thread.id, { status: "正在停止当前请求" });
                    }}
                  >
                    <Stop />
                    {team ? "停止接力" : "停止生成"}
                  </button>
                ) : (
                  <button
                    aria-label="发送"
                    className="send"
                    disabled={busy || pictures.disabled || !ready}
                    onClick={() => void run()}
                  >
                    <ArrowUp weight="bold" size={21} />
                  </button>
                )}
              </div>
            </div>
            <footer>
              {incomplete
                ? "选择通道后可发送消息"
                : team
                  ? describe(lead) +
                    " ↔ " +
                    describe(reviewer) +
                    (extra.length ? " 等" : "")
                  : describe(mode)}{" "}
              {!incomplete && "· 可能消耗额度"}
            </footer>
          </main>
          {pool && (
            <aside>
              <header>
                <strong>
                  模型池 · {participating.filter(routeReady).length}/{total}
                </strong>
                <button
                  className="recheck"
                  disabled={checking || busy}
                  onClick={rescan}
                  title="重新检测客户端、代理、账号与凭据"
                  aria-label="重新检测"
                >
                  <ArrowsClockwise
                    size={16}
                    className={checking ? "turn" : ""}
                  />
                  {checking ? "检测中" : "重新检测"}
                </button>
                <button className="close" onClick={() => setPool(false)}>
                  关闭
                </button>
              </header>
              <SidebarResize
                side="right"
                width={poolWidth}
                min={260}
                max={520}
                onResize={setPoolWidth}
              />
              {native && (
                <button
                  className="pool-clients"
                  onClick={() => show("codex")}
                  disabled={busy}
                >
                  <div>
                    <b>
                      本机 Agent · {detected}/{clientIds.length}
                    </b>
                    <small>{inventory.gatewayText}</small>
                  </div>
                  <span>
                    <Plus size={14} /> 管理
                  </span>
                </button>
              )}
              <div className="source">
                <b>成员与执行通道</b>
                <small>
                  {rows.length
                    ? team ? "本会话已锁定，新建后可切换" : "通道已锁定，空闲时可调整支持的思考等级"
                    : "选择供应商、模型和执行方式"}
                </small>
              </div>
              {(team ? seats : [mode]).map((m) => (
                <div
                  key={m}
                  className="card"
                  data-seat={m}
                  style={emptySeat(m) ? {} : mark(slots[m])}
                >
                  <div>
                    {emptySeat(m) ? (
                      <img
                        className="empty-art"
                        src={appIcon}
                        width={42}
                        height={42}
                        alt=""
                      />
                    ) : (
                      <Portrait route={slots[m]!} />
                    )}
                    <b>{name(m)}</b>
                    <em>
                      {team
                        ? m === lead
                          ? "起草 · 定稿"
                          : "审查"
                        : m === mode
                          ? "当前对话"
                          : "待命"}
                    </em>
                  </div>
                  <small>{describe(m)}</small>
                  <select
                    ref={
                      m === required.find(emptySeat) ? emptySelect : undefined
                    }
                    aria-label={
                      team ? (m === lead ? "起草通道" : "审查通道") : "单聊通道"
                    }
                    value={inPool(slots[m]) ? slots[m]!.id : ""}
                    disabled={busy || !!rows.length}
                    onChange={(e) => {
                      if (e.target.value === "add-model") return show("direct");
                      const r = projectOptions.find(
                        (o) => o.id === e.target.value,
                      );
                      if (!r) return;
                      change((t) => ({
                        ...t,
                        soloOnly: undefined,
                        slots: { ...t.slots, [m]: r },
                      }));
                    }}
                  >
                    {!inPool(slots[m]) && (
                      <option value="" disabled>
                        {emptySeat(m)
                          ? "选择模型"
                          : title(slots[m]!) +
                            (routeReady(slots[m]!)
                              ? " · 会话通道"
                              : " · 暂不可用")}
                      </option>
                    )}
                    {native && <option value="add-model">＋ 添加模型…</option>}
                    {orchestratorOptions(projectOptions, slots[m]).map((o) => (
                      <option key={o.id} value={o.id}>
                        {labels[o.engine]} ·{" "}
                        {o.model === "@default" ? "默认" : title(o)}
                        {o.auth === "client" ? " · 本机" : " · " + o.provider}
                        {routeReady(o) ? "" : "（" + reason(o) + "）"}
                      </option>
                    ))}
                  </select>
                  {!team && !emptySeat(m) && (() => {
                    const route = slots[m]!;
                    if (isAntigravityOrchestrator(route))
                      return <small className="solo-reasoning">{reasoningHint(undefined, route)}</small>;
                    const meta = reasoningMetaFor(route, soloReasoningMeta[route.id]);
                    const choices = reasoningChoices(meta);
                    const value = reasoningValue(meta, route.reasoning, route);
                    const visibleChoices = value && !choices.some((choice) => choice.value === value)
                      ? [{ value, label: reasoningLabel(value) }, ...choices]
                      : choices;
                    return (
                      <label className="solo-reasoning">
                        思考等级
                        <select
                          aria-label="单聊思考等级"
                          value={value}
                          disabled={busy || soloReasoningMeta[route.id]?.locked === true || (!meta && !!reasoningRuntime(route))}
                          title={soloReasoningMeta[route.id]?.locked
                            ? "当前模型来源已公布思考等级，无法手动调整"
                            : meta?.source === "unavailable"
                              ? "未读取到思考等级，使用模型默认值"
                              : "思考等级按当前单聊通道保存"}
                          onChange={(event) => {
                            const reasoning = event.target.value || undefined;
                            change((current) => {
                              const selected = current.slots[m];
                              return selected
                                ? { ...current, slots: { ...current.slots, [m]: { ...selected, reasoning } } }
                                : current;
                            });
                          }}
                        >
                          {visibleChoices.map((choice) => (
                            <option key={choice.value || "default"} value={choice.value}>{choice.label}</option>
                          ))}
                        </select>
                        <small>{reasoningHint(meta, route)}</small>
                      </label>
                    );
                  })()}
                  {!emptySeat(m) && testButton(slots[m]!)}
                </div>
              ))}
              {team &&
                extra.map((r, i) => (
                  <div className="card" style={mark(withPref(r))} key={r.id}>
                    <div>
                      <Portrait route={withPref(r)} />
                      <b>{title(r)}</b>
                      <em>审查 {i + 2}</em>
                    </div>
                    <p>
                          {labels[r.engine]} · {displayRouteModel(r)}
                    </p>
                    <small>{lenses[i + 1]}</small>
                    {testButton(r)}
                    {!rows.length && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          change((t) => ({
                            ...t,
                            extra: extra.filter((e) => e.id !== r.id),
                          }))
                        }
                      >
                        移除
                      </button>
                    )}
                  </div>
                ))}
              {team &&
                native &&
                !incomplete &&
                !rows.length &&
                extra.length < 4 && (
                  <select
                    aria-label="增加审查成员"
                    value=""
                    disabled={busy}
                    onChange={(e) => {
                      const r = options.find((o) => o.id === e.target.value);
                      if (r) change((t) => ({ ...t, extra: [...extra, r] }));
                    }}
                  >
                    <option value="" disabled>
                      ＋ 增加审查成员
                    </option>
                    {orchestratorOptions(options, participating.find(isAntigravityOrchestrator))
                      .filter((o) => !participating.some((r) => r.id === o.id))
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {labels[o.engine]} ·{" "}
                          {o.model === "@default" ? "默认" : title(o)}
                          {o.auth === "client" ? " · 本机" : " · " + o.provider}
                          {routeReady(o) ? "" : "（" + reason(o) + "）"}
                        </option>
                      ))}
                  </select>
                )}
              {team && !incomplete && (
                <button
                  className="swap"
                  disabled={busy}
                  onClick={() => change((t) => ({ ...t, lead: reviewer }))}
                >
                  <ArrowsLeftRight />
                  交换分工
                </button>
              )}
              <hr />
              {native && team && (
                <button className="open-workflow" onClick={() => pick("")}>
                  <FolderOpen size={18} />
                  项目工作流与并行开发
                </button>
              )}
              <p>{team ? "普通对话规则" : "单聊通道"}</p>
              <small>
                {team
                  ? "起草 → 独立审查 → 定稿。串行执行，不自动更换来源。"
                  : "只会发给当前模型。发送后通道锁定，可在左栏选择其他模型新建单聊。"}
              </small>
              {native && (
                <small>
                  已安装只表示客户端可以启动。请先测试所选模型的实际回复。
                </small>
              )}
            </aside>
          )}
        </>
      )}
      {colors && (
        <ThemePicker
          current={theme}
          update={setTheme}
          userAvatar={userAvatar}
          userName={userName}
          updateUserAvatar={(avatar) => {
            setUserAvatar(avatar);
            try {
              if (avatar) localStorage.setItem("agentschat.user-avatar.1", avatar);
              else localStorage.removeItem("agentschat.user-avatar.1");
            } catch {
              setError("用户头像无法保存，本机存储空间可能已满");
            }
          }}
          updateUserName={(name) => {
            const normalized = normalizeUserName(name);
            setUserName(normalized);
            try {
              localStorage.setItem(AGENT_USER_NAME_KEY, normalized);
            } catch {
              setError("用户名称无法保存，本机存储空间可能已满");
            }
          }}
          close={() => paint(false)}
        />
      )}
      {sortingFlows && (
        <WorkflowOrder
          flows={workflows}
          defaults={workflowCatalog(templates)}
          save={setFlowOrder}
          close={() => sortFlows(false)}
        />
      )}
      {picker !== null && (
        <FolderPicker
          projects={projects}
          selected={workflows.find((f) => f.id === picker)?.title}
          choose={openFolder}
          close={() => pick(null)}
        />
      )}
      {projectConfig && (
        <ProjectConfigSheet
          project={projectConfig}
          workflows={workflows}
          close={() => setProjectConfig(null)}
          save={(next) => {
            updateProject(next);
            setProjectConfig(null);
          }}
        />
      )}
      {deleteConfirmation && (
        <Sheet
          title="删除会话"
          onClose={() => setDeleteConfirmation(null)}
          footer={
            <>
              <button onClick={() => setDeleteConfirmation(null)}>取消</button>
              <button
                className="strong"
                onClick={() => {
                  const id = deleteConfirmation.id;
                  setDeleteConfirmation(null);
                  void deleteRoom({ id });
                }}
              >
                确定删除
              </button>
            </>
          }
        >
          <p>删除这个会话？历史答复和任务记录会一并从本机列表移除。</p>
        </Sheet>
      )}
      {projectDeleteConfirmation && (
        <Sheet
          title="移除项目"
          onClose={() => setProjectDeleteConfirmation(null)}
          footer={
            <>
              <button onClick={() => setProjectDeleteConfirmation(null)}>取消</button>
              <button
                className="strong"
                onClick={() => {
                  const project = projectDeleteConfirmation;
                  setProjectDeleteConfirmation(null);
                  void forget(project);
                }}
              >
                确定移除
              </button>
            </>
          }
        >
          <p>移除「{projectDeleteConfirmation.name}」和它的本机会话记录？</p>
          <p className="caption">不会删除磁盘上的项目文件。项目设置和项目下的历史会话都会从本机列表移除。</p>
        </Sheet>
      )}
      {defaultClearConfirmation && (
        <Sheet
          title="清除默认项目会话"
          onClose={() => setDefaultClearConfirmation(null)}
          footer={
            <>
              <button onClick={() => setDefaultClearConfirmation(null)}>取消</button>
              <button
                className="strong"
                onClick={() => {
                  const ids = defaultClearConfirmation.ids;
                  setDefaultClearConfirmation(null);
                  clearDefaultRooms(ids);
                }}
              >
                确定清除
              </button>
            </>
          }
        >
          <p>
            将清除 {defaultClearConfirmation.ids.length} 个默认项目会话及其历史记录。
            固定项目会话不会受影响。
          </p>
          <p className="caption">应用会保留一个空白新会话，方便继续使用默认项目。</p>
        </Sheet>
      )}
      {projectClearConfirmation && (
        <Sheet
          title="清除项目会话"
          onClose={() => setProjectClearConfirmation(null)}
          footer={
            <>
              <button onClick={() => setProjectClearConfirmation(null)}>取消</button>
              <button
                className="strong"
                onClick={() => {
                  const confirmation = projectClearConfirmation;
                  setProjectClearConfirmation(null);
                  void clearProjectRooms(confirmation.projectId, confirmation.ids);
                }}
              >
                确定清除
              </button>
            </>
          }
        >
          <p>
            将清除项目「{projectClearConfirmation.projectName}」中的 {projectClearConfirmation.ids.length} 个会话及其历史记录。
          </p>
          <p className="caption">项目设置和项目目录不会受到影响。</p>
        </Sheet>
      )}
      {dialog && (
        <Routes
          key={dialog}
          initialEngine={dialog}
          inventory={inventory}
          options={options}
          onUse={(r, preview) => create(firstSeat, r, preview)}
          onTest={testRoute}
          stopTest={() => probe.current?.abort()}
          testing={testing}
          trials={trials}
          prefs={prefs}
          savePrefs={(val) => {
            localStorage.setItem("agentschat.names", JSON.stringify(val));
            save(val);
          }}
          custom={custom}
          update={updatePool}
          onDelete={deleteRoute}
          discovered={catalog.filter((r) => r.auth === "client")}
          close={() => show(null)}
        />
      )}
      {paletteOpen && (
        <CommandPalette items={commandItems} onClose={() => setPaletteOpen(false)} />
      )}
      {confirmModal}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <MonitorProvider>
    <App />
  </MonitorProvider>,
);
