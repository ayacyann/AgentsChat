import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CaretRight,
  Clock,
  CheckCircle,
  Timer,
  GitBranch,
  Files,
  ShieldCheck,
  Stop,
  Pause,
  Play,
  ArrowsClockwise,
  Warning,
  ArrowRight,
  Check,
  Lightning,
  Flask,
} from "@phosphor-icons/react";
import { Portrait } from "../Portrait";
import { labels, describeRoute } from "../engines";
import { Sheet, mark } from "./Theme";
import {
  commands,
  phases,
  ended,
  levels,
  type Cell,
  type Task,
  type Job,
  type View,
  type Diff,
} from "./schema";
const cellStatus: Record<string, string> = {
  pending: "待执行",
  queued: "排队",
  busy: "执行中",
  done: "已完成",
  failed: "失败",
  cancelled: "已停止",
  rejected: "已退回",
};
export const seconds = (n: number) =>
  n >= 60000
    ? Math.floor(n / 60000) + " 分 " + Math.round((n % 60000) / 1000) + " 秒"
    : (n / 1000).toFixed(1) + " 秒";
const time = (stamp: number) =>
  new Date(stamp).toLocaleTimeString("zh-CN", { hour12: false });
function plain(c: Cell): Task {
  const { stage, model, title, goal, why, accept, reads, writes, after } = c;
  return { stage, model, title, goal, why, accept, reads, writes, after };
}
function DiffPanel({ data, close }: { data: Diff; close: () => void }) {
  const a = data.before.split("\n"),
    b = data.after.split("\n");
  let start = 0,
    last = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (
    last < a.length - start &&
    last < b.length - start &&
    a[a.length - last - 1] === b[b.length - last - 1]
  )
    last++;
  const [whole, all] = useState(false);
  const full = whole || !data.before;
  return (
    <Sheet
      wide
      title={data.path}
      hint={
        data.binary
          ? "幻灯片 • 页面内容预览"
          : data.before
            ? "原始内容和候选版本 · 红色删除，绿色新增"
            : "新增文件 · 候选内容"
      }
      onClose={close}
      footer={
        <>
          {!!data.before && (
            <button className="soft" onClick={() => all(!whole)}>
              {whole ? "只看变更范围" : "显示完整文件"}
            </button>
          )}
          <button className="strong" onClick={close}>
            返回
          </button>
        </>
      }
    >
      <div className="diff-view">
        {start > 0 && (
          <pre>
            {a.slice(full ? 0 : Math.max(0, start - 3), start).join("\n")}
          </pre>
        )}
        {data.before && a.length - last > start && (
          <pre className="deleted">
            {a
              .slice(start, a.length - last)
              .map((l) => "− " + l)
              .join("\n")}
          </pre>
        )}
        {b.length - last > start && (
          <pre className="added">
            {b
              .slice(start, b.length - last)
              .map((l) => (data.binary ? l : "+ " + l))
              .join("\n")}
          </pre>
        )}
        {last > 0 && (
          <pre>
            {b
              .slice(b.length - last, full ? undefined : b.length - last + 3)
              .join("\n")}
          </pre>
        )}
      </div>
    </Sheet>
  );
}
export function RunPanel({
  job,
  onUpdate,
  again,
  report,
}: {
  job: Job;
  onUpdate: (v: View) => void;
  again: (goal: string) => void;
  report: (error: string) => void;
}) {
  const { spec, view: v } = job;
  const [draft, edit] = useState<Task[] | null>(null);
  const [tab, pick] = useState<"tasks" | "files" | "events">("tasks");
  const [loading, set] = useState(false);
  const [decision, confirmAction] = useState<string | null>(null);
  const [diff, show] = useState<Diff | null>(null);
  const [now, clock] = useState(Date.now());
  const [fail, error] = useState("");
  const finished = ended(v);
  const plan = v.status === "plan",
    testing = v.status === "testApproval",
    preview = v.status === "preview",
    working = v.status === "working";
  useEffect(() => {
    confirmAction(null);
    if (plan && !draft) edit(v.cells.map(plain));
    if (testing || preview) pick("files");
    if (finished || v.status === "failed") pick("tasks");
  }, [v.status]);
  useEffect(() => {
    if (finished || loading) return;
    let stop = false;
    let seen = JSON.stringify(v);
    let timer = 0;
    async function poll() {
      try {
        const next = await invoke<View>("flow_status", { id: v.id });
        if (stop) return;
        clock(Date.now());
        const fingerprint = JSON.stringify(next);
        if (fingerprint !== seen) {
          seen = fingerprint;
          onUpdate(next);
        }
        if (ended(next)) return;
      } catch (e) {
        if (stop) return;
        if (String(e).includes("离线")) {
          onUpdate({
            ...v,
            status: "interrupted",
            ended: Date.now(),
            message: String(e),
          });
          return;
        }
        error("无法刷新进度 · " + String(e));
      }
      if (!stop)
        timer = window.setTimeout(
          poll,
          plan || testing || preview ? 2000 : 650,
        );
    }
    timer = window.setTimeout(poll, 400);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [v.id, finished, loading, v.version]);
  async function act(action: string) {
    if (loading) return;
    if (["cancel", "test", "apply"].includes(action) && action !== decision) {
      confirmAction(action);
      return;
    }
    confirmAction(null);
    set(true);
    error("");
    report("");
    try {
      const updated = await invoke<View>("flow_action", {
        id: v.id,
        version: v.version,
        action,
        tasks: action === "approve" ? draft : null,
      });
      onUpdate(updated);
    } catch (e) {
      error(String(e));
    } finally {
      set(false);
    }
  }
  async function inspect(path: string) {
    try {
      show(await invoke<Diff>("flow_diff", { id: v.id, path }));
    } catch (e) {
      error(String(e));
    }
  }
  const done = v.cells.filter((c) => c.state === "done").length;
  const running = v.cells.filter((c) => c.state === "busy").length;
  const last = v.tests[v.tests.length - 1];
  const progress = v.cells.length ? (100 * done) / v.cells.length : 0;
  const data = plan ? draft || v.cells : v.cells;
  function change(i: number, patch: Partial<Task>) {
    edit(data.map((t, n) => (i === n ? { ...t, ...patch } : t)));
  }
  return (
    <>
      <div className="project-scroll board" data-phase={v.status}>
        <div className="run-top">
          <div className="inline spaced">
            <small className="eyebrow">
              {spec.title} · {time(v.started)}
            </small>
            <span className={"state " + v.status}>
              {!finished && !testing && !preview && !plan && (
                <span className="activity-dot" />
              )}
              {phases[v.status]}
            </span>
          </div>
          <h2>{spec.goal}</h2>
          <div className="run-metrics">
            <span>
              <GitBranch />
              {done} / {v.cells.length} 项
            </span>
            <span>
              <Lightning />
              {running ? running + " 项运行中" : "并发峰值 " + v.peak}
            </span>
            <span>
              <ArrowsClockwise />
              {v.calls} 次请求
            </span>
            <span>
              <Timer />
              {seconds(Math.max(0, (v.ended || now) - v.started))}
            </span>
          </div>
          <div
            className={
              "progress-line " + (v.status === "planning" ? "shimmer" : "")
            }
          >
            <i style={{ width: progress + "%" }} />
          </div>
          <div className="phase-msg">{v.message}</div>
        </div>
        <div className="run-tabs">
          {(
            [
              ["tasks", "任务", GitBranch, v.cells.length],
              ["files", "改动与测试", Files, v.changes.length],
              ["events", "调度记录", Clock, v.events.length],
            ] as const
          ).map(([key, label, Icon, n]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => pick(key)}
            >
              <Icon />
              {label} <span>{n}</span>
            </button>
          ))}
        </div>
        {tab === "tasks" && (
          <>
            {v.status === "planning" && (
              <div className="planning-box">
                <Portrait route={spec.members[spec.main - 1].route} size={50} />
                <div>
                  <strong>{spec.members[spec.main - 1].label} 正在规划</strong>
                  <small>
                    共 {v.fileCount} 个可见文件 · 已授权 {spec.members.length}{" "}
                    个模型
                  </small>
                  <small>本阶段提供文件名清单，批准计划后读取正文。</small>
                </div>
              </div>
            )}
            {plan && (
              <p className="callout">
                <ShieldCheck />
                批准后按计划提供文件正文、上游摘要及变更。可改派模型或收窄读写范围。所有修改均须最后验收。
              </p>
            )}
            {finished && v.summary && (
              <div className="deliverable">
                <div className="inline">
                  <CheckCircle size={19} />
                  交付摘要
                </div>
                <p>{v.summary}</p>
              </div>
            )}
            {spec.stages.map((phase, n) => {
              const group = data
                .map((t, i) => ({ t, i }))
                .filter(({ t }) => t.stage === n + 1);
              if (!group.length) return null;
              return (
                <section className="task-group" key={n}>
                  <div className="task-heading">
                    <span className="stage-n">{n + 1}</span>
                    <strong>{phase.title}</strong>
                    <small>
                      {phase.parallel ? "可并行" : "顺序执行"} ·{" "}
                      {levels[phase.access]}上限
                    </small>
                  </div>
                  {group.map(({ t, i }) => {
                    const cell = v.cells[i];
                    const m = spec.members[t.model - 1];
                    const pinned = phase.pinned > 0 || phase.kind === "summary";
                    const dur = cell.started
                      ? seconds(
                          Math.max(
                            0,
                            (cell.ended || v.ended || now) - cell.started,
                          ),
                        )
                      : "";
                    return (
                      <details
                        key={i}
                        className="task-card"
                        style={mark(m?.route)}
                        data-state={cell.state}
                        open={
                          plan ||
                          cell.state === "failed" ||
                          cell.state === "rejected"
                            ? true
                            : undefined
                        }
                      >
                        <summary>
                          <Portrait route={m.route} size={34} />
                          <div className="flex-text">
                            <strong>
                              #{i + 1}　{t.title}
                            </strong>
                            <small>
                              {m.label} · {labels[m.route.engine]}{" "}
                              {cell.attempt > 1
                                ? "· 修订 " + (cell.attempt - 1)
                                : ""}{" "}
                              {dur ? "· " + dur : ""}
                            </small>
                          </div>
                          {!plan && (
                            <span className={"state " + cell.state}>
                              {cellStatus[cell.state]}
                            </span>
                          )}
                          <CaretRight className="chevron" />
                        </summary>
                        {!!cell.note && <p className="waiting">{cell.note}</p>}
                        <div className="task-body">
                          {plan && (
                            <label>
                              执行模型
                              <select
                                aria-label={"任务模型 " + (i + 1)}
                                disabled={pinned}
                                value={t.model}
                                onChange={(e) =>
                                  change(i, {
                                    model: Number(e.target.value),
                                    why: "用户手动指定",
                                  })
                                }
                              >
                                {spec.members.map((member, j) => (
                                  <option key={member.route.id} value={j + 1}>
                                    {member.label} ·{" "}
                                    {describeRoute(member.route)} ·{" "}
                                    {levels[member.access]}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          <p>{t.goal}</p>
                          <dl>
                            <dt>选择依据</dt>
                            <dd>{t.why}</dd>
                            <dt>验收标准</dt>
                            <dd>{t.accept}</dd>
                            {t.after.length > 0 && (
                              <>
                                <dt>依赖</dt>
                                <dd>
                                  {t.after.map((x) => "#" + x).join("、")}
                                </dd>
                              </>
                            )}
                            <dt>读取</dt>
                            <dd>{t.reads.join("、") || "未指定"}</dd>
                            <dt>写入</dt>
                            <dd className={t.writes.length ? "changes" : ""}>
                              {t.writes.join("、") || "无"}
                            </dd>
                          </dl>
                          {plan && (
                            <details className="scope-editor">
                              <summary>调整任务说明与路径</summary>
                              <label>
                                执行要求
                                <textarea
                                  rows={3}
                                  aria-label={"执行要求 " + (i + 1)}
                                  maxLength={1100}
                                  value={t.goal}
                                  onChange={(e) =>
                                    change(i, { goal: e.target.value })
                                  }
                                />
                              </label>
                              {(["reads", "writes"] as const).map((k) => (
                                <label key={k}>
                                  {k === "reads" ? "读取" : "写入"}路径 ·
                                  每行一项
                                  <textarea
                                    key={v.id + i + k}
                                    rows={2}
                                    defaultValue={t[k].join("\n")}
                                    disabled={
                                      k === "writes" &&
                                      !["build", "slides"].includes(phase.kind)
                                    }
                                    onChange={(e) =>
                                      change(i, {
                                        [k]: e.target.value
                                          .split("\n")
                                          .map((l) => l.trim())
                                          .filter(Boolean),
                                      })
                                    }
                                  />
                                </label>
                              ))}
                            </details>
                          )}
                          {cell.output && (
                            <p className="task-output">{cell.output}</p>
                          )}
                        </div>
                      </details>
                    );
                  })}
                </section>
              );
            })}
          </>
        )}
        {tab === "files" && (
          <>
            {testing && (
              <div className="callout">
                <Flask />
                <div>
                  <b>等待你确认测试</b>
                  <code className="cmd">{commands[spec.test]}</code>
                  请核对下面的变更。只在信任项目代码时运行，临时副本不提供系统级沙箱。
                </div>
              </div>
            )}
            {preview && !last && (
              <div className="callout">
                <Warning />
                本轮工作流未运行测试，请先核对变更。
              </div>
            )}
            {preview && last && spec.test === "static" && (
              <div className="callout">
                <Flask />
                只做了静态检查，未执行项目代码。
              </div>
            )}
            {!!v.afterTest?.length && (
              <div className="callout">
                <Warning />
                <span>
                  上次检查后又改动了 {v.afterTest.join("、")}
                  。上次结果不涵盖这些修改。
                </span>
              </div>
            )}
            <h3>文件变更 · {v.changes.length}</h3>
            <small className="mono-path">{spec.root}</small>
            {v.changes.map((c) => (
              <button
                className="file-line"
                key={c.path}
                disabled={finished}
                onClick={() => inspect(c.path)}
              >
                <span className="status-icon">
                  {c.nature === "add" ? "+" : "M"}
                </span>
                <div className="flex-text">
                  <strong>{c.path}</strong>
                  <small>
                    {spec.members[c.author - 1].label} ·{" "}
                    {c.bytes.toLocaleString()} 字节 {c.binary ? "· 幻灯片" : ""}
                  </small>
                </div>
                {!finished && (
                  <>
                    <span>{c.binary ? "查看内容" : "查看差异"}</span>
                    <CaretRight />
                  </>
                )}
              </button>
            ))}
            {!v.changes.length && <p className="caption">当前没有候选修改。</p>}
            <h3>本机测试 · {v.tests.length}</h3>
            {v.tests.map((p, i) => (
              <details
                className="proof"
                key={i}
                open={i === v.tests.length - 1}
              >
                <summary>
                  <span className={"state " + (p.ok ? "done" : "failed")}>
                    {p.ok ? "通过" : "失败"}
                  </span>
                  <span>{p.command}</span>
                  <small>{seconds(p.elapsed)}</small>
                </summary>
                <pre>{p.text || "历史记录未保存终端正文"}</pre>
              </details>
            ))}
            {!v.tests.length && <p className="caption">还没有本机测试结果。</p>}
            {preview && v.summary && (
              <div className="deliverable">
                <b>主控验收</b>
                <p>{v.summary}</p>
              </div>
            )}
          </>
        )}
        {tab === "events" && (
          <div className="trace">
            {v.events.map((e, i) => (
              <div key={i}>
                <time>{time(e.time)}</time>
                <i />
                <span>{e.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="action-wrap">
        {fail && <p role="alert">{fail}</p>}
        <div className="run-actions">
          {!finished && v.status !== "applying" && (
            <button
              disabled={loading || v.status === "stopping"}
              className="danger"
              onClick={() => act("cancel")}
            >
              <Stop />
              {plan || preview ? "放弃" : "停止"}
            </button>
          )}
          {working && (
            <button
              disabled={loading}
              className="soft"
              onClick={() => act("pause")}
            >
              <Pause />
              暂停派发
            </button>
          )}
          {v.status === "paused" && (
            <button
              disabled={loading}
              className="strong"
              onClick={() => act("resume")}
            >
              <Play />
              继续执行
            </button>
          )}
          {plan && (
            <button
              disabled={loading}
              className="strong"
              onClick={() => act("approve")}
            >
              <Play weight="fill" />
              批准并执行 {v.cells.length} 项任务
            </button>
          )}
          {testing && (
            <button
              disabled={loading}
              className="strong"
              onClick={() => act("test")}
            >
              <Flask />
              授权本次测试
            </button>
          )}
          {preview && (
            <button
              disabled={loading}
              className="strong"
              onClick={() => act("apply")}
            >
              <Check />
              验收并应用 {v.changes.length} 个文件
            </button>
          )}
          {finished && (
            <>
              <button className="soft" onClick={() => again(spec.goal)}>
                <ArrowsClockwise />
                带入原目标
              </button>
              <button className="strong" onClick={() => again("")}>
                新项目任务
                <ArrowRight />
              </button>
            </>
          )}
        </div>
      </div>
      {decision && (
        <Sheet
          title={
            decision === "apply"
              ? "确认写入项目"
              : decision === "test"
                ? "确认运行本机测试"
                : "确认放弃本轮"
          }
          onClose={() => confirmAction(null)}
          footer={
            <>
              <button onClick={() => confirmAction(null)}>返回检查</button>
              <button
                className={decision === "cancel" ? "danger" : "strong"}
                disabled={loading}
                onClick={() => act(decision)}
              >
                {decision === "apply"
                  ? "确认写入"
                  : decision === "test"
                    ? "确认运行"
                    : "确认放弃"}
              </button>
            </>
          }
        >
          {decision === "test" ? (
            <>
              <p>将在临时项目副本中运行以下命令。请只执行你信任的代码。</p>
              <code className="cmd">{commands[spec.test]}</code>
              <p className="caption">
                副本无法阻止不可信程序访问系统或网络。脱敏后会将测试摘要提供给本轮获准的模型。
              </p>
            </>
          ) : decision === "apply" ? (
            <>
              <p>
                应用以下 {v.changes.length}{" "}
                个改动。若源文件已有变化，本次写入将停止。
              </p>
              <code className="cmd">{spec.root}</code>
              {!!v.afterTest?.length && (
                <p className="callout">
                  注意，{v.afterTest.join("、")} 在最近一次检查以后有变更。
                </p>
              )}
              {v.changes.map((c) => (
                <p className="mono-path" key={c.path}>
                  {c.nature === "add" ? "新增" : "修改"}　{c.path}
                </p>
              ))}
            </>
          ) : (
            <p>
              停止本轮并丢弃候选修改，保留原项目。已提交的模型请求可能产生费用。
            </p>
          )}
        </Sheet>
      )}
      {diff && <DiffPanel data={diff} close={() => show(null)} />}
    </>
  );
}
