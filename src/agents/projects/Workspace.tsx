import { useRef, useState } from "react";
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
import { type Route, describeRoute, labels, sameConnection } from "../engines";
import { Portrait } from "../Portrait";
import { Sheet, mark } from "./Theme";
import { FlowEditor, Settings, Level } from "./Editors";
import { MemberGrip } from "./OrderGrip";
import { SidebarResize } from "../SidebarResize";
import { WorkflowChoices, SortWorkflows } from "./Workflows";
import { RunPanel } from "./RunPanel";
import { MarkdownBody } from "../../components/MarkdownBody";
import { composerKey } from "../composer";
import { RecoverySheet } from "./RecoverySheet";
import { recoverAssignments, recoveryMode } from "./recovery";
import {
  type Task,
  type Config,
  type Project,
  type Flow,
  type Access,
  type Job,
  type View,
  type ConversationTurn,
  ended,
  levels,
  checks,
  projectDefault,
  getSpec,
  checkSettings,
  owner,
  limitedAccess,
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
type Props = {
  project: Project;
  job?: Job;
  history?: Job[];
  seed?: string;
  setGoal: (s: string) => void;
  options: Route[];
  custom: Flow[];
  workflows: Flow[];
  flow: Flow;
  onWorkflow: (f: Flow) => void;
  onSort: () => void;
  change: (p: Project) => void;
  onJob: (j: Job, separate?: boolean) => void;
  onView: (view: View) => void;
  onCustom: (flows: Flow[]) => void;
  again: (s: string, chosen?: Flow) => void;
  continueConversation: (message: string, sentAt?: number) => Promise<void>;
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
};
export function Workspace({
  project,
  job,
  history = [],
  seed,
  setGoal,
  options,
  custom,
  workflows,
  flow,
  onWorkflow,
  onSort,
  change,
  onJob,
  onView,
  onCustom,
  again,
  continueConversation,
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
}: Props) {
  const goal = seed || "";
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  const [dialog, show] = useState<
    | "members"
    | "add"
    | "routing"
    | "access"
    | "editor"
    | "confirm"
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
  const current = getSpec(
    { ...project, config: cfg },
    flow,
    goal,
    inheritedAgentContext,
  );
  // A completed run is an archived result, not a frozen project settings
  // screen. Keep its task output in RunPanel, while the pool sidebar follows
  // the current project configuration so members and permissions remain
  // editable before the next same-thread follow-up.
  const inUse = !!job && !ended(job.view);
  const spec = inUse && job ? job.spec : current;
  const lead = spec.members[spec.main - 1];
  // A pre-0.5.4 job can have a lead other than #1. Reorder only the
  // sidebar indices to keep task assignment, authors and history intact.
  const seatOrder = moveInList(
    spec.members.map((_, i) => i),
    spec.main - 1,
    0,
  );
  const old = !!job;
  const canEditPool = !inUse;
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
  const why = checkSettings(cfg, flow, reason);
  const mode = job && recoveryMode(job.view);
  const recovery = mode && job ? recoverAssignments(project, flow, job) : null;
  async function restore(tasks?: Task[]) {
    if (!job || !recovery || busy) return;
    report("");
    if (
      !tasks &&
      (mode === "restart" || recovery.problem || recovery.changed)
    ) {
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
      const view = await invoke<View>(
        mode === "restart" ? "flow_resume" : "flow_restore_plan",
        mode === "restart"
          ? { spec: recovery.spec, tasks: restoredTasks, previous: job.view }
          : { spec: recovery.spec, tasks: restoredTasks },
      );
      onJob(
        { spec: recovery.spec, view, restoredFrom: job.view.id },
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
    if (busy || !current.goal || why || job) return;
    wait(true);
    lock(true);
    report("");
    show(null);
    try {
      const view = await invoke<View>("flow_plan", { spec: current });
      onJob({ spec: current, view });
    } catch (e) {
      report(String(e));
    } finally {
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
  const live = job?.view.cells.filter((c) => c.state === "busy") || [];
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
              disabled={busy || inUse}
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
        {job ? (
          <RunPanel
            key={job.view.id}
            job={job}
            onUpdate={onView}
            onDraft={(draft) => onJob({ ...job, draft })}
            onRestore={() => void restore()}
            restoring={busy}
            unsaved={unsaved}
            routeProblem={(id) => {
              const m = spec.members[id - 1];
              if (!m) return "请重新选择执行模型";
              const issue = reason(m.route);
              return issue ? m.label + " · " + issue : "";
            }}
            again={again}
            report={report}
            continueConversation={continueConversation}
            userAvatar={userAvatar}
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
                              <em>{ended(item.view) ? "已完成" : "未完成"}</em>
                            </summary>
                            <MarkdownBody className="rendered-markdown">
                              {visibleProjectText(item.view.summary || item.spec.goal)}
                            </MarkdownBody>
                            <div className="project-history-actions">
                              <button
                                className="soft"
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
                      {lead ? "主控 · " + lead.label : "选择项目成员"}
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
                    {flow.stages.map((s, i) => (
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
              {why && (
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
              <div className="input">
                <textarea
                  maxLength={4000}
                  aria-label="项目目标"
                  value={goal}
                  placeholder="描述目标、涉及的文件和验收标准。Enter 生成计划，Shift / Ctrl + Enter 换行"
                  aria-keyshortcuts="Enter Shift+Enter Control+Enter"
                  onChange={(e) => setGoal(e.target.value)}
                  onKeyDown={(e) =>
                    composerKey(e, setGoal, () => {
                      if (goal.trim() && !why && !busy) show("confirm");
                    })
                  }
                />
                <div>
                  <div className="inline quick-tools">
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
                        setGoal(samples[flow.id] || samples.general)
                      }
                    >
                      <Flask />
                      示例
                    </button>
                  </div>
                  <button
                    className="strong"
                    disabled={!goal.trim() || !!why || busy}
                    onClick={() => show("confirm")}
                  >
                    {busy ? "准备中" : "生成计划"}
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
                ) : cfg.permission === "read" &&
                  flow.stages.some(
                    (s) => s.kind === "build" || s.kind === "slides",
                  ) ? (
                  <button
                    className="read-reminder"
                    onClick={() => show("access")}
                  >
                    当前只读 · 需要生成文件时请选择读写或完全权限 <ArrowRight />
                  </button>
                ) : (
                  "先核对分工，再执行任务。原目录只在最终验收时写入。"
                )}
              </footer>
            </div>
          </>
        )}
        {((error && dialog !== "recover") || unsaved) && (
          <p role="alert" className="project-error">
            {error} {unsaved ? "本机存储不足，记录未保存" : ""}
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
              onClick={refresh}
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
              {inUse ? "本轮使用的授权快照" : "主控固定首位 · 成员可拖动排序"}
            </small>
          </div>
          <div className="seat-stack" data-order-list>
            {seatOrder.map((i) => {
              const m = spec.members[i];
              const effective = limitedAccess(spec.permission, m.access);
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
                      <b>{m.label}</b>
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
                  <div className="inline spaced">
                    <small className="seat-note">
                      {active ? (
                        <>
                          <span className="activity-dot" />
                          {active.title}
                        </>
                      ) : (
                        <>
                          {(spec.orderMode ?? "specialty") === "specialty" &&
                            m.group?.trim() && (
                              <span className="group-tag">
                                {m.group.trim()}
                              </span>
                            )}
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
                          levels[m.access] +
                          "，当前项目内最高可用" +
                          levels[effective]
                        }
                      >
                        <Level
                          label={"快速权限 " + m.label}
                          value={m.access}
                          change={(access: Access) =>
                            save({
                              members: cfg.members.map((other, n) =>
                                n === i ? { ...other, access } : other,
                              ),
                            })
                          }
                        />
                        {effective !== m.access && (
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
                ? checks[spec.test]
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
            <small>
              {orderModes[spec.orderMode ?? "specialty"]}
              。同一文件的读写冲突会排队。
              {spec.reportOnFailure
                ? "测试未通过时仍汇总缺陷，不改文件。"
                : spec.repair
                  ? `未通过时最多回退 ${spec.maxRollback ?? 2} 次，超出后由主控继续。`
                  : "子 Agent 运行失败时会先返还主控复核，普通验收失败仍按当前设置处理。"}
            </small>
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
          separate={false}
          error={error}
          close={() => {
            report("");
            close();
          }}
          settings={() => {
            report("");
            show("members");
          }}
          confirm={(tasks) => void restore(tasks)}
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
      {dialog === "confirm" && (
        <Sheet
          title="确认本轮模型与资料范围"
          onClose={close}
          footer={
            <>
              <button onClick={close}>取消</button>
              <button
                className="strong"
                disabled={busy || !!why}
                onClick={begin}
              >
                授权并规划
              </button>
            </>
          }
        >
          <b>
            {flow.title} · {levels[spec.permission]}
          </b>
          <small className="mono-path">{spec.root}</small>
          {spec.members.map((m, i) => (
            <div className="permission-row" key={m.route.id}>
              <Portrait route={m.route} size={34} />
              <div className="flex-text">
                <b>
                  {m.label} · {labels[m.route.engine]}
                </b>
                <small>
                  {m.route.provider} · {m.route.model}
                </small>
                <small>{m.route.base || "当前客户端账号与配置"}</small>
              </div>
              <em>{i === spec.main - 1 ? "主控" : "成员"}</em>
            </div>
          ))}
          <p className="caption">
            规划阶段只发送目标、成员、阶段、相对路径和选取的文件名。核准计划后，将按分工提供文件正文、任务成果、测试摘要与差异。只读允许读取和发送内容。请勿授权包含敏感资料的路径。
          </p>
          <p className="caption">
            本轮可能消耗供应商额度，每次请求使用已选通道，不自动切换账号。最多
            16 个任务、64 次请求。
            {spec.repair
              ? `允许回退 ${spec.maxRollback ?? 2} 次，之后由主控接管。`
              : ""}
          </p>
          {why && <p role="alert">{why}</p>}
        </Sheet>
      )}
    </>
  );
}
