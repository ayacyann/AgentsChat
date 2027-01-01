import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  FolderOpen,
  CaretDown,
  Gear,
  Plus,
  ArrowsClockwise,
  SidebarSimple,
  ArrowRight,
  SlidersHorizontal,
  Crown,
  ShieldCheck,
  GitBranch,
  PencilSimple,
  Trash,
  Flask,
  Lightning,
  UsersThree,
} from "@phosphor-icons/react";
import { type Route, describeRoute, isAntigravityOrchestrator, sameConnection } from "../engines";
import { Portrait } from "../Portrait";
import { mark } from "./Theme";
import { FlowEditor, Settings, Level } from "./Editors";
import { MemberGrip } from "./OrderGrip";
import { SidebarResize } from "../SidebarResize";
import { WorkflowChoices, SortWorkflows } from "./Workflows";
import { RunPanel } from "./RunPanel";
import { DeliverySelect } from "./DeliveryControls";
import { canConvert, prepareDelivery, reportFor, withReport, type DeliveryMode } from "./deliveryMode";
import { MarkdownBody } from "../../components/MarkdownBody";
import { composerKey } from "../composer";
import { usePictureComposer, type PictureProps } from "../PictureComposer";
import { imageArgs, withImagePrompt } from "../pictures";
import { RecoverySheet } from "./RecoverySheet";
import { BriefSheet } from "./BriefSheet";
import {
  clearReasoningMetaCache,
  loadReasoningMeta,
  reasoningChoices,
  reasoningHint,
  reasoningLabel,
  reasoningMetaFor,
  reasoningRuntime,
  reasoningValue,
  type ReasoningMeta,
} from "./reasoning";
import type { Selection } from "./brief";
import { continuationIds, recoverAssignments, recoveryMode, runningCells } from "./recovery";
import { writtenRecheck } from "./writtenRecheck";
import {
  type Task,
  type Config,
  memberTitle,
  type Project,
  type Flow,
  type Access,
  type Job,
  type View,
  type ConversationTurn,
  ended,
  phases,
  reasoningInProgress,
  levels,
  checks,
  projectDefault,
  getSpec,
  checkSettings,
  owner,
  limitedAccess,
  needsFullAccess,
  moveInList,
  promoteMember,
  reorderMembers,
  orderModes,
  mergeAgentContexts,
} from "./schema";
const samples: Record<string, string> = {
  develop:
    "查看现有文件，在 src/math.mjs 实现 add(a,b) 与 multiply(a,b)，在 math.test.mjs 编写独立的 Node 内置测试。约定使用命名导出和 node:test。并行开发两个文件，然后测试、审查和汇总。",
  "program-test":
    "核对本项目主要接口和已有测试，重点检查空输入、错误处理与重复提交。按本机检查证据给出缺陷复现步骤和回归清单，不修改源码。",
  "game-test":
    "检查游戏的开始、暂停、恢复、碰撞计分、结算和重开。列出重复输入、边界碰撞与状态残留问题，区分已验证结果和待试玩场景。",
  "html-page":
    "用一个可离线打开的 index.html 制作「海风书屋」活动页。展示本周活动、时间和地点，可按活动类型筛选，支持展开详情和键盘操作。适配手机和桌面，使用示例数据，不接入外部服务。",
  "html-game":
    "用一个可离线打开的 index.html 制作原创的星轨接力小游戏。支持键盘和触屏，包含 60 秒倒计时、计分、暂停与重玩。",
  "html-video":
    "制作一个 20 秒、16:9 的无声网页短片，用三幕演示从需求到测试的协作过程。交付离线 index.html，包含字幕、播放暂停、进度拖动和重播。",
  paper:
    "拟定一份小型算法对照研究方案，编写可复现实验，输出含研究限制和待验证数据的 Markdown 论文。不要虚构引用。",
  game: "为桌面浏览器制作一个原创接星星小游戏，逻辑、渲染和测试分文件。支持键盘和触屏，含计分、倒计时和重玩。",
  slides:
    "为新成员制作一份 5 页的项目入门演示文稿，讲清目标、典型操作、协作角色和检查清单，保存为 onboarding.pptx。",
  general: "整理一份可交付的工作计划，按独立事项并行分析，再交叉审查。",
};
const visibleProjectText = (text: string) =>
  text.replace(/\r?\n主控模型建议：[\s\S]*$/u, "").trim();
type Props = PictureProps & {
  project: Project;
  deliveryMode: DeliveryMode;
  onDeliveryMode: (mode: DeliveryMode) => void;
  reportSourceId?: string;
  onConvert: (source: Job) => void;
  onDetach: () => void;
  job?: Job;
  history?: Job[];
  seed?: string;
  followupDraft: string;
  setFollowupDraft: (text: string) => void;
  draftError?: string;
  setGoal: (s: string) => void;
  options: Route[];
  custom: Flow[];
  workflows: Flow[];
  flow: Flow;
  onWorkflow: (f: Flow) => void;
  onSort: () => void;
  change: (p: Project) => void;
  onReasoning: (route: Route, value?: string) => void;
  onJob: (j: Job, separate?: boolean) => void;
  onSubmit?: (goal: string) => void;
  onDraftError?: (error: string) => void;
  onView: (view: View) => void;
  onCustom: (flows: Flow[]) => void;
  again: (s: string, chosen?: Flow) => void;
  outbox?: import("./useDeliveryQueue").Outbox;
  queueKey?: string;
  brief?: Selection;
  onBrief: (v?: Selection) => void;
  remove: () => void;
  issue: (r: Route) => string;
  refresh: () => void;
  checking: boolean;
  pool: boolean;
  toggle: () => void;
  poolWidth: number;
  onResizePool: (width: number) => void;
  onProvider: () => void;
  lock: (v: boolean) => void;
  unsaved: boolean;
  agentContext?: Record<string, ConversationTurn[]>;
  userAvatar?: string;
  userName?: string;
};
export function Workspace({
  project,
  deliveryMode,
  onDeliveryMode,
  reportSourceId,
  onConvert,
  onDetach,
  job,
  history = [],
  seed,
  followupDraft,
  setFollowupDraft,
  pictureDraft,
  onPictures,
  preparation,
  draftError,
  setGoal,
  options,
  custom,
  workflows,
  flow,
  onWorkflow,
  onSort,
  change,
  onReasoning,
  onJob,
  onSubmit,
  onDraftError,
  onView,
  onCustom,
  again,
  outbox,
  queueKey,
  brief,
  onBrief,
  remove,
  issue,
  refresh,
  checking,
  pool,
  toggle,
  poolWidth,
  onResizePool,
  onProvider,
  lock,
  unsaved,
  agentContext = {},
  userAvatar = "",
  userName = "用户",
}: Props) {
  const goal = seed || "";
  const goalDraft = {
    value: goal,
    update: setGoal,
    flush: () => goal,
    syncNow: setGoal,
  };
  const [busy, wait] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [savingReasoning, setSavingReasoning] = useState(false);
  const [error, report] = useState(draftError || "");
  const starting = useRef(false);
  const [reasoningMeta, setReasoningMeta] = useState<Record<string, ReasoningMeta>>({});
  const reasoningRequested = useRef(new Set<string>());
  const [dialog, show] = useState<
    | "members"
    | "add"
    | "routing"
    | "access"
    | "editor"
    | "brief"
    | "recover"
    | null
  >(null);
  // The editor and the panel preview the same draft. Only a save (or a
  // direct panel action) changes the project shared with other sessions.
  const [pendingSettings, editSettings] = useState<Config | null>(null);
  const panel = useRef<HTMLElement>(null);
  const cfg = pendingSettings ?? project.config;
  const archived = !workflows.some((f) => f.id === flow.id);
  const choices = archived ? [...workflows, flow] : workflows;
  const inheritedAgentContext = mergeAgentContexts([
    ...history.map((item) => item.view.agentContext),
    agentContext,
    job?.view.agentContext,
  ]);
  const base = getSpec(
    { ...project, config: cfg },
    flow,
    withImagePrompt(goal, !job ? pictureDraft?.ids : undefined),
    inheritedAgentContext,
    queueKey,
    brief,
  );
  const [checkEntry, setCheckEntry] = useState(true);
  const delivery = prepareDelivery(base.detectEntry && !checkEntry ? { ...base, detectEntry: false } : base, deliveryMode, reportSourceId);
  const current = delivery.spec;
  const source = reportFor(current, history);
  useEffect(() => {
    if (draftError) report(draftError);
  }, [draftError]);
  // A completed run is an archived result, not a frozen project settings
  // screen. Keep its task output in RunPanel, while the pool sidebar follows
  // the current project configuration so members and permissions remain
  // editable before the next same-thread follow-up.
  const inUse = !!job && !ended(job.view);
  const spec = inUse && job ? job.spec : current;
  const lead = spec.members[spec.main - 1];
  const pictures = usePictureComposer({
    pictureDraft: job ? undefined : pictureDraft, onPictures, preparation,
    route: lead?.route, text: goal, setText: setGoal, room: queueKey || project.id,
    initial: true, locked: busy,
  });
  // A pre-0.5.4 job can have a lead other than #1. Reorder only the
  // sidebar indices to keep task assignment, authors and history intact.
  const seatOrder = moveInList(
    spec.members.map((_, i) => i),
    spec.main - 1,
    0,
  );
  const old = !!job;
  const canEditPool = !inUse;
  const reasoningBusy = busy || runBusy || savingReasoning || reasoningInProgress(job?.view);
  async function changeReasoning(index: number, value: string) {
    if (reasoningBusy) return;
    const route = spec.members[index].route;
    const reasoning = value || undefined;
    report("");
    if (inUse && job) {
      setSavingReasoning(true);
      try {
        const view = await invoke<View>("flow_reasoning", {
          id: job.view.id, version: job.view.version, member: index + 1,
          routeId: route.id, reasoning: reasoning ?? null,
        });
        onView(view);
      } catch (e) {
        report(String(e));
        return;
      } finally {
        setSavingReasoning(false);
      }
    }
    onReasoning(route, reasoning);
  }
  function save(patch: Partial<Config>) {
    change({ ...project, config: { ...cfg, ...patch } });
    report("");
  }
  function promote(index: number) {
    const next = promoteMember(cfg, index);
    if (dialog) editSettings(next);
    else save(next);
    panel.current?.scrollTo({ top: 0 });
  }
  function switchFlow(f: Flow) {
    if (job) {
      // A completed task remains the current conversation. Changing its
      // workflow only updates the room preference and keeps the archived
      // task, replies and follow-up composer visible. The explicit "新任务"
      // action is still responsible for starting a new run.
      if (ended(job.view)) {
        onWorkflow(f);
        report("");
        show(null);
      }
      return;
    }
    onWorkflow(f);
    report("");
    show(null);
  }
  function updateFlow(next: Flow) {
    onCustom(
      custom.some((f) => f.id === next.id)
        ? custom.map((f) => (f.id === next.id ? next : f))
        : [...custom, next],
    );
    switchFlow(next);
  }
  function reason(r: Route) {
    if (!options.find((it) => it.id === r.id && sameConnection(it, r)))
      return "原通道已改变，请移除后重新选择";
    return issue(r);
  }
  function loadSeatReasoning(route: Route) {
    if (!reasoningRuntime(route) || reasoningRequested.current.has(route.id)) return;
    reasoningRequested.current.add(route.id);
    void loadReasoningMeta(route).then((meta) => {
      setReasoningMeta((current) => ({ ...current, [route.id]: meta }));
    });
  }
  useEffect(() => {
    for (const member of spec.members) loadSeatReasoning(member.route);
  }, [spec.members]);
  const deliveryProblem = reportSourceId && !source ? "来源报告无法核对，请取消引用并重新选择。" : delivery.problem;
  const why = deliveryProblem || checkSettings({ ...cfg, test: current.test }, {
      ...flow, stages: current.deliveryMode === "analysis" ? current.stages : flow.stages,
    }, reason);
  const [intent, setIntent] = useState<"continue" | "restart" | undefined>();
  const mode = job && recoveryMode(job.view);
  const recovery = mode && job ? recoverAssignments(project, flow, job, queueKey, brief) : null;
  async function recheckWritten() {
    if (!job || busy || starting.current) return;
    starting.current = true;
    report("");
    wait(true);
    lock(true);
    try {
      const { spec, tasks } = writtenRecheck(job, base);
      const view = await invoke<View>("flow_restore_plan", { spec, tasks });
      onJob({ spec, view, restoredFrom: job.view.id }, false);
    } catch (error) {
      report(String(error));
    } finally {
      starting.current = false;
      wait(false);
      lock(false);
    }
  }
  async function restore(tasks?: Task[], choice?: "continue" | "restart") {
    if (!job || !recovery || busy) return;
    report("");
    if (
      !tasks &&
      (choice || mode === "restart" || recovery.problem || recovery.changed)
    ) {
      setIntent(choice);
      show("recover");
      return;
    }
    if (recovery.problem) return;
    wait(true);
    lock(true);
    try {
      const restoredTasks =
        tasks ??
        recovery.entries.map(({ task, previous }) => ({
          ...task,
          model: previous,
        }));
      const boundSpec = { ...recovery.spec, projectId: project.id, roomId: queueKey,
        agentContext: recovery.spec.reportSourceId ? job.view.agentContext ?? {} :
          recovery.spec.brief?.compact ? {} : inheritedAgentContext };
      const runtimeSpec = withReport(boundSpec, history);
      // Changed assignments, permissions and decision versions require a new
      // approval. A previous run never grants access to the new recipients.
      const resume = !choice && mode === "restart" && !recovery.changed &&
        !restoredTasks.some(t => t.enabled !== false && needsFullAccess(t)) &&
        !job.view.cells.some(c => c.externalReads?.length || c.commandResults?.length) &&
        restoredTasks.every((t,i) => t.model === recovery.entries[i].previous);
      // A saved continuation plan has no proof of its own until approval.
      const source = choice !== "continue" ? null : job.view.snapshotId ? job.view :
        history.find(item => item.view.id === job.view.sourceRunId)?.view;
      if (choice === "continue" && !source) throw Error("找不到原轮核验记录，请选择重新开始。");
      const view = await invoke<View>(
        resume ? "flow_resume" : "flow_restore_plan",
        resume
          ? { spec: runtimeSpec, tasks: restoredTasks, previous: job.view }
          : { spec: runtimeSpec, tasks: restoredTasks, previous: source,
            reuseTaskIds: source ? continuationIds(job, history) : undefined },
      );
      onJob(
        { spec: boundSpec, view, restoredFrom: job.view.id },
        false,
      );
      close();
    } catch (e) {
      report(String(e));
    } finally {
      wait(false);
      lock(false);
    }
  }
  async function begin() {
    const flushedGoal = goalDraft.flush();
    const effectiveGoal = withImagePrompt(flushedGoal, !job ? pictureDraft?.ids : undefined);
    const effectiveCurrent = effectiveGoal === current.goal ? current : { ...current, goal: effectiveGoal };
    if (busy || starting.current || !effectiveCurrent.goal || pictures.disabled || why || job) return;
    starting.current = true;
    wait(true);
    lock(true);
    report("");
    show(null);
    try {
      const uploads = await imageArgs(pictures.ids, lead?.route, pictures.allowPlanner());
      const runtimeSpec = withReport(effectiveCurrent, history);
      onSubmit?.(effectiveCurrent.goal);
      const view = await invoke<View>("flow_plan", { spec: runtimeSpec, ...uploads });
      onJob({ spec: effectiveCurrent, view });
      onDraftError?.("");
    } catch (e) {
      const message = String(e);
      report(
        /已有任务|父子目录/.test(message)
          ? `${message} 当前草稿已保留，请切回原会话完成、停止或放弃原任务后重试。`
          : message,
      );
      onDraftError?.(message);
    } finally {
      starting.current = false;
      wait(false);
      lock(false);
    }
  }
  const isCustom = custom.some((f) => f.id === flow.id);
  function close() {
    editSettings(null);
    show(null);
  }
  const owners = new Set(spec.members.map((m) => owner(m.route)));
  const live = runningCells(job?.view);
  return (
    <>
      <main className="project-main">
        <header>
          <div className="project-caption">
            <b>
              <FolderOpen weight="duotone" size={19} />
              {project.name}
            </b>
            <small className="mono-path" title={project.path}>
              {project.path}
            </small>
          </div>
          <button title="在系统文件管理器中打开项目目录" aria-label="打开项目目录" onClick={() => void invoke("open_local_project_directory", { path: project.path }).catch((e) => report(String(e)))}>
            <FolderOpen size={18} />
          </button>
          <button title="决定与交接" aria-label="决定与交接" disabled={busy}
            className="brief-open" onClick={() => show("brief")}>
            交接{(spec.brief?.refs.length || 0) > 0 && " · " + spec.brief?.refs.length}
          </button>
          {(!inUse || mode) && (
            <button
              title="项目设置"
              aria-label="项目设置"
              disabled={busy}
              onClick={() => show("members")}
            >
              <Gear size={19} />
            </button>
          )}
          {old && (
            <button
              title="新任务"
              aria-label="新建项目任务"
              disabled={busy || inUse || runBusy || outbox?.busy}
              onClick={() => again("")}
            >
              <Plus size={18} />
            </button>
          )}
          <button
            title="删除会话"
            aria-label="删除会话"
            disabled={busy || inUse}
            onClick={remove}
          >
            <Trash size={18} />
          </button>
          <button
            className={pool ? "on" : ""}
            aria-label="切换模型池"
            onClick={toggle}
          >
            <SidebarSimple size={20} />
          </button>
        </header>
        {!!spec.brief?.refs.length && <button className="brief-banner" onClick={() => show("brief")}>
          {inUse ? "本轮已选 " : "下一轮带入 "}{spec.brief.refs.length} 条决定与交接 · {spec.brief.compact ? "短交接" : "完整历史"} · 查看版本
        </button>}
        {dialog === "brief" && <BriefSheet spec={spec} locked={inUse}
          source={job?.view.id ?? history[history.length - 1]?.view.id} selection={spec.brief}
          update={onBrief} close={() => show(null)} />}
        {job ? (
          <RunPanel
            job={job}
            conversationInput={followupDraft}
            setConversationInput={setFollowupDraft}
              deliveryMode={deliveryMode}
              onDeliveryMode={onDeliveryMode}
              nextBase={base}
              onConvert={onConvert}
            pictureDraft={pictureDraft}
            onPictures={onPictures}
            preparation={preparation}
            pictureRoute={lead?.route}
            queueKey={queueKey}
            onUpdate={onView}
            onDraft={(draft) => onJob({ ...job, draft })}
            onRestore={choice => {
              if (choice === "recheck") {
                void recheckWritten();
              } else if (choice === "restart" && job.view.status === "needsAction") {
                setIntent("restart");
                show("recover");
              } else void restore(undefined, choice);
            }}
            restoring={busy}
            savingReasoning={savingReasoning}
            onActivity={setRunBusy}
            unsaved={unsaved}
            routeProblem={(id) => {
              const m = spec.members[id - 1];
              if (!m) return "请重新选择执行模型";
              const issue = reason(m.route);
              return issue ? m.label + " · " + issue : "";
            }}
            again={again}
            report={report}
            outbox={outbox!}
            userAvatar={userAvatar}
            userName={userName}
            history={history}
          />
        ) : (
          <>
            <div className="project-scroll start-page">
              <div className="start-inner">
                {!!history.length && (
                  <section className="project-history" aria-label="历史项目任务">
                    <div className="inline spaced">
                      <h3>历史任务</h3>
                      <small>验收后保留，可继续修改当前项目</small>
                    </div>
                    <div className="project-history-list">
                      {history
                        .slice()
                        .reverse()
                        .map((item) => (
                          <details key={item.view.id} className="project-history-item">
                            <summary>
                              <span title={item.spec.title || item.spec.goal}>{item.spec.title || item.spec.goal}</span>
                              <em>{phases[item.view.status] || "未完成"}</em>
                            </summary>
                            <MarkdownBody className="rendered-markdown">
                              {visibleProjectText(item.view.summary || item.spec.goal)}
                            </MarkdownBody>
                            <div className="project-history-actions">
                              {canConvert(item, project.id, queueKey, project.path) && (
                                <button className="soft" disabled={busy || !!goal.trim() || !!pictureDraft?.ids.length}
                                  title={goal.trim() ? "请先处理当前草稿" : "引用报告创建实施草稿，不会调用模型"}
                                  onClick={() => onConvert(item)}>转为实施计划</button>
                              )}
                              <button
                                className="soft"
                                disabled={busy || !!goal || !!pictureDraft?.ids.length}
                                title={goal || pictureDraft?.ids.length ? "请先处理当前草稿" : undefined}
                                onClick={(event) => {
                                  event.preventDefault();
                                  onJob(item, false);
                                }}
                              >
                                打开历史任务
                              </button>
                            </div>
                            {!!item.view.conversation?.length && (
                              <div className="project-history-conversation">
                                {item.view.conversation.slice(-4).map((turn, index) => (
                                  <div key={`${item.view.id}-${index}`}>
                                    <b>{turn.role === "user" ? "你" : turn.agent || "主控"}</b>
                                    <MarkdownBody className="rendered-markdown">
                                      {turn.text}
                                    </MarkdownBody>
                                  </div>
                                ))}
                              </div>
                            )}
                          </details>
                        ))}
                    </div>
                  </section>
                )}
                <div className="project-lead">
                  <div className="lead-stack">
                    {spec.members.slice(0, 4).map((m) => (
                      <Portrait key={m.route.id} route={m.route} size={43} />
                    ))}
                    {spec.members.length === 0 && <UsersThree size={38} />}
                  </div>
                  <div>
                    <small className="eyebrow">
                      {lead ? "主控 · " + memberTitle(lead) : "选择项目成员"}
                    </small>
                    <h1>这个项目要完成什么？</h1>
                  </div>
                </div>
                <div className="inline spaced">
                  <h3>选择工作流</h3>
                  <div className="inline">
                    <SortWorkflows open={onSort} />
                    <button
                      className="text-action"
                      onClick={() => show("editor")}
                    >
                      <Plus /> {isCustom ? "编辑或另存" : "自定义"}
                    </button>
                  </div>
                </div>
                <WorkflowChoices
                  flows={choices}
                  selected={flow.id}
                  choose={switchFlow}
                />
                <div className="sequence">
                  <div className="inline spaced">
                    <span>
                      {archived ? "本会话保存的版本 · " : ""}
                      {flow.description}
                    </span>
                    <button
                      title="编辑工作流"
                      aria-label="编辑工作流"
                      onClick={() => show("editor")}
                    >
                      <PencilSimple size={16} />
                    </button>
                  </div>
                  <div className="flow-path">
                    <span>主控规划</span>
                    {(current.deliveryStageMap || deliveryMode === "analysis" ? current.stages : flow.stages).map((s, i) => (
                      <span key={i}>
                        <ArrowRight size={13} />
                        {s.title}
                        {s.parallel && <GitBranch size={14} weight="bold" />}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <div className="compose-project">
              {reportSourceId && (
                <section className="delivery-reference" aria-label="引用分析报告">
                  <div>
                    <strong>已引用分析报告{source && <em>{source.view.summary.length.toLocaleString()} 字符</em>}</strong>
                    <span title={source?.spec.goal}>{source ? [source.spec.title, source.spec.goal].filter(Boolean).join(" · ") : "未找到原始报告"}</span>
                    <small>可编辑实施范围。生成时将报告交给当前主控，不重跑原任务。</small>
                  </div>
                  <button className="soft" disabled={busy} onClick={() => { onDetach(); report(""); }}>取消引用</button>
                </section>
              )}
              {deliveryProblem && !deliveryProblem.includes("权限") ? (
                <p className="caption delivery-problem" role="alert">{why}</p>
              ) : why && (
                <button
                  className="attention"
                  onClick={() =>
                    show(why.includes("权限") ? "access" : "members")
                  }
                >
                  {why}
                  <ArrowRight />
                </button>
              )}
              {base.detectEntry && (
                <label className="caption entry-detection">
                  <input type="checkbox" checked={checkEntry} disabled={busy}
                    onChange={e => setCheckEntry(e.target.checked)} />
                  <span>规划前在本机读取界面入口和静态导入，向主控仅提供路径</span>
                </label>
              )}
              <div className="input" {...pictures.handlers}>
                {pictures.tray}
                <textarea
                  maxLength={4000}
                  disabled={busy}
                  aria-label="项目目标"
                  value={goalDraft.value}
                  placeholder="描述目标、涉及的文件和验收标准。Enter 生成计划，Shift / Ctrl + Enter 换行"
                  aria-keyshortcuts="Enter Shift+Enter Control+Enter"
                  onChange={(e) => goalDraft.update(e.target.value)}
                  onKeyDown={(e) =>
                    composerKey(e, goalDraft.update, () => {
                      if (!pictures.disabled && !why) void begin();
                    })
                  }
                />
                <div className="delivery-tools">
                  <div className="inline quick-tools">
                    {pictures.button}
                    <DeliverySelect mode={deliveryMode} onChange={onDeliveryMode} disabled={busy || !!reportSourceId} />
                    <button title="权限与测试" onClick={() => show("access")}>
                      <ShieldCheck />
                      {levels[cfg.permission]}
                      <CaretDown size={11} />
                    </button>
                    <button title="阶段与调度" onClick={() => show("routing")}>
                      <Lightning />
                      {cfg.parallel} 并发
                    </button>
                    <button
                      title="填入示例任务"
                      onClick={() =>
                        goalDraft.syncNow(samples[flow.id] || samples.general)
                      }
                    >
                      <Flask />
                      示例
                    </button>
                  </div>
                  <button
                    className="strong"
                    disabled={pictures.disabled || !!why}
                    onClick={() => void begin()}
                  >
                    {busy ? "准备中" : reportSourceId ? "生成实施计划" : "生成计划"}
                    <ArrowRight weight="bold" />
                  </button>
                </div>
              </div>
              <footer>
                {spec.reportOnFailure ? (
                  <button
                    className="read-reminder"
                    onClick={() => show("access")}
                  >
                    {cfg.test === "static"
                      ? "当前为静态检查 · 运行已有测试请配置权限与测试方式"
                      : checks[cfg.test] + " · 授权后在副本运行，保留失败报告"}
                    <ArrowRight />
                  </button>
                ) : cfg.permission === "read" && deliveryMode !== "analysis" &&
                  flow.stages.some(
                    (s) => s.kind === "build" || s.kind === "slides",
                  ) ? (
                  <button
                    className="read-reminder"
                    onClick={() => show("access")}
                  >
                    当前只读 · 本轮仅分析，实施前请选择读写或完全权限 <ArrowRight />
                  </button>
              ) : (
                  <span role="status">{delivery.hint}
                    {cfg.permission === "full" && " 完全权限可按需补读外部文件。"}
                  </span>
                )}
              </footer>
            </div>
          </>
        )}
        {((error && dialog !== "recover") || unsaved) && (
          <p role="alert" className="project-error">
            {error} {unsaved ? "本机存储不足，记录未保存" : ""}
            {error && !job && (
              <button type="button" className="soft compact-copy" onClick={() => void begin()}>
                重试规划
              </button>
            )}
          </p>
        )}
      </main>
      {pool && (
        <aside ref={panel} className="project-aside">
          <header>
            <strong>项目模型池 · {spec.members.length}</strong>
            <button
              className="recheck"
              disabled={checking || busy}
              onClick={() => {
                clearReasoningMetaCache();
                reasoningRequested.current.clear();
                setReasoningMeta({});
                refresh();
              }}
            >
              <ArrowsClockwise size={15} className={checking ? "turn" : ""} />
              {checking ? "检测中" : "重新检测"}
            </button>
            <button className="close" onClick={toggle}>
              关闭
            </button>
          </header>
          <SidebarResize
            side="right"
            width={poolWidth}
            min={260}
            max={520}
            onResize={onResizePool}
          />
          <div className="aside-workflow">
            <label>
              <b>{inUse ? "本轮工作流" : "当前工作流"}</b>
              {inUse && <span>{spec.title}</span>}
              {!inUse && (
                <select
                  aria-label="当前任务工作流"
                  value={flow.id}
                  disabled={busy}
                  onChange={(e) => {
                    const f = choices.find(
                      (item) => item.id === e.target.value,
                    );
                    if (f) switchFlow(f);
                  }}
                >
                  {choices.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                      {f.id.startsWith("saved-") ? " · 会话版本" : ""}
                    </option>
                  ))}
                </select>
              )}
            </label>
            {!old && (
              <small>
                仅本次任务 · 项目默认「
                {projectDefault(project, workflows).title}」
              </small>
            )}
          </div>
          <div className="aside-controls">
            <div className="inline spaced">
              <b>成员与执行通道</b>
              {canEditPool && (
                <button className="text-action" onClick={() => show("members")}>
                  <SlidersHorizontal />
                  管理
                </button>
              )}
            </div>
            <small>
              {!inUse ? "主控固定首位 · 成员可拖动排序"
                : savingReasoning ? "正在核对并保存思考等级…"
                : reasoningBusy ? "本轮授权已固定 · 任务进行中，思考等级已锁定"
                : "本轮授权已固定 · 调整思考等级对后续请求生效"}
            </small>
          </div>
          <div className="seat-stack" data-order-list>
            {seatOrder.map((i) => {
              const m = spec.members[i];
              const configuredAccess = canEditPool ? (cfg.members[i]?.access ?? m.access) : m.access;
              const effective = limitedAccess(spec.permission, configuredAccess);
              const active = live.find((c) => c.model === i + 1);
              const main = i + 1 === spec.main;
              return (
                <div
                  key={m.route.id}
                  data-order-item={m.route.id}
                  className={"project-seat" + (active ? " active" : "")}
                  style={mark(m.route)}
                >
                  <div className="inline">
                    {canEditPool && !busy && (
                      <MemberGrip
                        index={i}
                        total={spec.members.length}
                        label={m.label}
                        move={(from, to) => save(reorderMembers(cfg, from, to))}
                      />
                    )}
                    <Portrait route={m.route} size={36} />
                    <div className="flex-text">
                      <b>{memberTitle(m)}</b>
                      <small>{describeRoute(m.route)}</small>
                    </div>
                    {canEditPool && !busy && !main ? (
                      <button
                        className="seat-tag"
                        aria-label={"将 " + m.label + " 设为主控并置顶"}
                        title="设为主控并移到首位"
                        onClick={() => promote(i)}
                      >
                        设主控
                      </button>
                    ) : (
                      <span className="seat-tag">
                        {main ? (
                          <>
                            <Crown weight="fill" />
                            主控
                          </>
                        ) : (
                          "成员"
                        )}
                      </span>
                    )}
                  </div>
                  {(() => {
                    if (isAntigravityOrchestrator(m.route))
                      return <small className="seat-reasoning">{reasoningHint(undefined, m.route)}</small>;
                    const meta = reasoningMetaFor(m.route, reasoningMeta[m.route.id]);
                    const choices = reasoningChoices(meta);
                    const overrides = inUse && job?.view.reasoningOverrides;
                    const effort = overrides && Object.prototype.hasOwnProperty.call(overrides, m.route.id)
                      ? overrides[m.route.id] ?? undefined : m.reasoning;
                    const value = reasoningValue(meta, effort, m.route);
                    const selected = value && !choices.some((choice) => choice.value === value)
                      ? [{ value, label: reasoningLabel(value) }, ...choices]
                      : choices;
                    return (
                      <label className="seat-reasoning">
                        思考等级
                        <select
                          aria-label={`思考等级 ${m.label}`}
                          value={value}
                          disabled={reasoningBusy || meta?.locked === true || (!meta && !!reasoningRuntime(m.route))}
                          onFocus={() => loadSeatReasoning(m.route)}
                          title={reasoningMeta[m.route.id]?.locked
                            ? "当前模型来源已公布思考等级，无法手动调整"
                            : meta?.source === "unavailable"
                              ? "未读取到思考等级，使用模型默认值"
                              : "思考等级按项目成员单独保存"}
                          onChange={(e) => void changeReasoning(i, e.target.value)}
                        >
                          {selected.map((choice) => (
                            <option key={choice.value || "default"} value={choice.value}>{choice.label}</option>
                          ))}
                        </select>
                        <small>{reasoningHint(meta, m.route)}</small>
                      </label>
                    );
                  })()}
                  <div className="inline spaced">
                    <small className="seat-note">
                      {active ? (
                        <>
                          <span className="activity-dot" />
                          {active.title}
                        </>
                      ) : (
                        <>
                          {(canEditPool && reason(m.route)) || m.skill}
                        </>
                      )}
                    </small>
                    {!canEditPool || busy ? (
                      <small className="seat-limit">{levels[effective]}</small>
                    ) : (
                      <div
                        className="seat-access"
                        title={
                          "成员权限上限 · " +
                          levels[configuredAccess] +
                          "，当前项目内最高可用" +
                          levels[effective]
                        }
                      >
                        <Level
                          label={"快速权限 " + m.label}
                          value={configuredAccess}
                        ceiling={cfg.permission}
                          change={(access: Access) =>
                            save({
                              members: cfg.members.map((other, n) =>
                                n === i ? { ...other, access } : other,
                              ),
                            })
                          }
                        />
                        {effective !== configuredAccess && (
                          <small>当前{levels[effective]}</small>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {canEditPool && (
            <>
              <button className="dash-button" onClick={() => show("add")}>
                <Plus />
                添加成员
              </button>
              <button className="text-action" onClick={onProvider}>
                配置供应商与客户端
              </button>
            </>
          )}
          <div className="policy-block">
            <div className="inline spaced">
              <b>权限与测试</b>
              {canEditPool && (
                <button className="text-action" onClick={() => show("access")}>
                  设置
                </button>
              )}
            </div>
            {canEditPool ? (
              <Level
                value={cfg.permission}
                label="项目权限"
                change={(p: Access) =>
                  save({
                    permission: p,
                    ...(p === "full" ? {} : { test: "static" as const }),
                  })
                }
              />
            ) : (
              <small>项目 · {levels[spec.permission]}</small>
            )}
            <small>
              {spec.stages.some((s) => s.kind === "test")
                ? inUse && job?.view.caseTest ? "本轮 · " + checks[job.view.caseTest] : checks[spec.test]
                : "无测试阶段"}{" "}
              · {spec.rules.length} 条模块规则
            </small>
            {spec.rules.map((r, i) => (
              <small className="inline spaced" key={i}>
                <span className="flex-text">{r.path}</span>
                {r.access === "deny" ? "禁用" : levels[r.access]}
              </small>
            ))}
          </div>
          <div className="policy-block">
            <div className="inline spaced">
              <b>调度规则</b>
              {canEditPool && (
                <button className="text-action" onClick={() => show("routing")}>
                  配置
                </button>
              )}
            </div>
            <div className="capacity">
              <div>
                <strong>{spec.parallel}</strong>项目并发
              </div>
              <div>
                <strong>{spec.accountLimit}</strong>单账号
              </div>
              <div>
                <strong>{owners.size}</strong>账号组
              </div>
            </div>
            <small>输入上下文 · {spec.contextTokenLimit
              ? "每次最多约 " + spec.contextTokenLimit.toLocaleString() + " Token"
              : "不设 Token 上限"} · 超出通道或所设上限时分段</small>
            <details className="policy-details">
              <summary>{orderModes[spec.orderMode ?? "parallel"]} · {spec.reportOnFailure ? "失败保留报告" : spec.repair ? `返工 ≤${spec.maxRollback ?? 2} 次` : "自动返工已关闭"}</summary>
              <small>
                同一文件的读写冲突会排队。
                {spec.reportOnFailure
                  ? "测试未通过时仍汇总缺陷，不改文件。"
                  : spec.repair
                    ? `可修复问题最多自动返工 ${spec.maxRollback ?? 2} 次。达到上限后，主控接管授权范围内的剩余任务。返工和接管可能增加费用。`
                    : "自动返工与接管已关闭。遇到问题将保留阶段报告，等待你处理。"}
              </small>
            </details>
          </div>
          {inUse && (
            <small>运行中可随时停止。更换模型和权限请使用新任务。</small>
          )}
        </aside>
      )}
      {dialog === "editor" && (
        <FlowEditor
          flow={flow}
          custom={isCustom}
          save={updateFlow}
          close={close}
          remove={() => {
            onCustom(custom.filter((f) => f.id !== flow.id));
            close();
          }}
        />
      )}
      {dialog === "recover" && recovery && (
        <RecoverySheet
          plan={recovery}
          busy={busy}
          reviewFirst={!!intent || mode !== "restart" || recovery.changed}
          reuse={intent === "continue" && job ? continuationIds(job, history) : undefined}
          error={error}
          close={() => {
            report("");
            close();
          }}
          settings={() => {
            report("");
            show("members");
          }}
          confirm={(tasks) => void restore(tasks, intent)}
        />
      )}
      {(dialog === "members" ||
        dialog === "add" ||
        dialog === "routing" ||
        dialog === "access") && (
        <Settings
          draft={cfg}
          edit={editSettings}
          promote={promote}
          flow={flow}
          tab={dialog}
          options={options}
          issue={reason}
          checking={checking}
          refresh={refresh}
          close={close}
          save={(config) => {
            save(config);
            close();
          }}
        />
      )}
    </>
  );
}
