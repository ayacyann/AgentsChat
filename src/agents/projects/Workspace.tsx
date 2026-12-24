import { useState } from "react";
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
  Code,
  GameController,
  PresentationChart,
  BookOpen,
  ClipboardText,
  MagicWand,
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
import { OrderGrip } from "./OrderGrip";
import { RunPanel } from "./RunPanel";
import {
  type Config,
  type Project,
  type Flow,
  type Access,
  type Job,
  type View,
  ended,
  levels,
  checks,
  presets,
  getSpec,
  checkSettings,
  owner,
  limitedAccess,
  reorderMembers,
  orderModes,
} from "./schema";
const icons = {
  develop: Code,
  paper: BookOpen,
  game: GameController,
  slides: PresentationChart,
  inspect: ClipboardText,
  general: GitBranch,
} as Record<string, typeof Code>;
export function FlowIcon({ id, size = 21 }: { id: string; size?: number }) {
  const Icon = icons[id] || MagicWand;
  return <Icon size={size} weight="duotone" />;
}
const samples: Record<string, string> = {
  develop:
    "查看现有文件，在 src/math.mjs 实现 add(a,b) 与 multiply(a,b)，在 math.test.mjs 编写独立的 Node 内置测试。约定使用命名导出和 node:test。并行开发两个文件，然后测试、审查和汇总。",
  paper:
    "拟定一份小型算法对照研究方案，编写可复现实验，输出含研究限制和待验证数据的 Markdown 论文。不要虚构引用。",
  game: "为桌面浏览器制作一个原创接星星小游戏，逻辑、渲染和测试分文件。支持键盘和触屏，含计分、倒计时和重玩。",
  slides:
    "为新成员制作一份 5 页的项目入门演示文稿，讲清目标、典型操作、协作角色和检查清单，保存为 onboarding.pptx。",
  inspect:
    "只读梳理主要入口和测试，定位三个最值得优先处理的风险，给出文件位置及验证建议。",
  general: "整理一份可交付的工作计划，按独立事项并行分析，再交叉审查。",
};
type Props = {
  project: Project;
  job?: Job;
  seed?: string;
  setGoal: (s: string) => void;
  options: Route[];
  custom: Flow[];
  change: (p: Project) => void;
  onJob: (j: Job) => void;
  onCustom: (flows: Flow[]) => void;
  again: (s: string) => void;
  remove: () => void;
  issue: (r: Route) => string;
  refresh: () => void;
  checking: boolean;
  pool: boolean;
  toggle: () => void;
  onProvider: () => void;
  lock: (v: boolean) => void;
  unsaved: boolean;
};
export function Workspace({
  project,
  job,
  seed,
  setGoal,
  options,
  custom,
  change,
  onJob,
  onCustom,
  again,
  remove,
  issue,
  refresh,
  checking,
  pool,
  toggle,
  onProvider,
  lock,
  unsaved,
}: Props) {
  const goal = seed || "";
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  const [dialog, show] = useState<
    "members" | "add" | "routing" | "access" | "editor" | "confirm" | null
  >(null);
  const cfg = project.config;
  const all = [...presets, ...custom];
  const flow = all.find((f) => f.id === cfg.flowId) || presets[0];
  const current = getSpec(project, flow, goal);
  const spec = job?.spec || current;
  const lead = spec.members[spec.main - 1];
  const inUse = job && !ended(job.view);
  const old = !!job;
  function save(patch: Partial<Config>) {
    change({ ...project, config: { ...cfg, ...patch } });
    report("");
  }
  function switchFlow(f: Flow) {
    save({ flowId: f.id });
    show(null);
  }
  function updateFlow(next: Flow) {
    const other = custom.filter((f) => f.id !== next.id);
    onCustom([...other, next]);
    save({
      flowId: next.id,
      bindings: Object.fromEntries(
        Object.entries(cfg.bindings).filter(
          ([k]) => !k.startsWith(next.id + "."),
        ),
      ),
    });
    show(null);
  }
  function reason(r: Route) {
    if (!options.find((it) => it.id === r.id && sameConnection(it, r)))
      return "原通道已改变，请移除后重新选择";
    return issue(r);
  }
  const why = checkSettings(cfg, flow, reason);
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
  const close = () => show(null);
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
          {!old && (
            <button
              title="项目设置"
              aria-label="项目设置"
              onClick={() => show("members")}
            >
              <Gear size={19} />
            </button>
          )}
          {old && (
            <button
              title="新任务"
              aria-label="新建项目任务"
              disabled={inUse}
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
            job={job}
            onUpdate={(v) => onJob({ ...job, view: v })}
            again={again}
            report={report}
          />
        ) : (
          <>
            <div className="project-scroll start-page">
              <div className="start-inner">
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
                  <button
                    className="text-action"
                    onClick={() => show("editor")}
                  >
                    <Plus /> {isCustom ? "编辑或另存" : "自定义"}
                  </button>
                </div>
                <div className="flow-grid">
                  {all.map((f) => (
                    <button
                      key={f.id}
                      aria-pressed={f.id === flow.id}
                      className={"flow-choice " + f.id}
                      onClick={() => switchFlow(f)}
                      title={f.description}
                    >
                      <span className="flow-symbol">
                        <FlowIcon id={f.id} />
                      </span>
                      <span>
                        <strong>{f.title}</strong>
                        <small>{f.stages.length} 个阶段</small>
                      </span>
                    </button>
                  ))}
                </div>
                <div className="sequence">
                  <div className="inline spaced">
                    <span>{flow.description}</span>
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
                  placeholder="描述目标、涉及的文件和验收标准，主控会先给出计划…"
                  onChange={(e) => setGoal(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      (e.ctrlKey || e.metaKey) &&
                      goal.trim() &&
                      !why &&
                      !busy
                    )
                      show("confirm");
                  }}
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
                {cfg.permission === "read" &&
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
        {(error || unsaved) && (
          <p role="alert" className="project-error">
            {error} {unsaved ? "本机存储不足，记录未保存" : ""}
          </p>
        )}
      </main>
      {pool && (
        <aside className="project-aside">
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
          <div className="aside-controls">
            <div className="inline spaced">
              <b>成员与执行通道</b>
              {!old && (
                <button className="text-action" onClick={() => show("members")}>
                  <SlidersHorizontal />
                  管理
                </button>
              )}
            </div>
            <small>
              {old ? "本轮使用的授权快照" : "拖动排序 · 点击权限可直接修改"}
            </small>
          </div>
          <div className="seat-stack" data-order-list>
            {spec.members.map((m, i) => {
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
                    {!old && !busy && (
                      <OrderGrip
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
                          {(!old && reason(m.route)) || m.skill}
                        </>
                      )}
                    </small>
                    {old || busy ? (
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
          {!old && (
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
              {!old && (
                <button className="text-action" onClick={() => show("access")}>
                  设置
                </button>
              )}
            </div>
            {!old ? (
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
              {!old && (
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
              {spec.repair ? "未通过时最多修订一次。" : "未通过时停止。"}
            </small>
          </div>
          {old && <small>运行中可随时停止。更换模型和权限请使用新任务。</small>}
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
      {(dialog === "members" ||
        dialog === "add" ||
        dialog === "routing" ||
        dialog === "access") && (
        <Settings
          config={cfg}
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
            16 个任务、64 次请求。{spec.repair ? "允许按原范围修订一次。" : ""}
          </p>
          {why && <p role="alert">{why}</p>}
        </Sheet>
      )}
    </>
  );
}
