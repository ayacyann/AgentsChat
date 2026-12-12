import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState } from "react";
import { keepIfUnchanged, pollWhileVisible } from "../stablePollState";
import { Check, Clock, GitPullRequest, Play, Plus } from "@phosphor-icons/react";
import { botsClient, type BotRoutineTrigger as Trigger, type BotScope, type GithubAction, type GithubWatch, type GithubWatchOptions, type GithubWrite } from "../botsClient";
import {
  prepareRoutineMissDecision,
  ROUTINE_STATUS_LABELS,
  routineMissConfirmation,
  routineReceiptStatus,
  routineRecoveryClient,
  type RoutineMissAction,
  type RoutineMissBatch,
  type RoutineMissDecision,
  type RoutineMissList,
  type RoutineReceipt,
} from "../botRoutineRecovery";
import "../styles/bot-reports.css";

type Routine = {
  id?: string;
  scope: BotScope;
  name: string;
  prompt: string;
  trigger: Trigger;
  enabled: boolean;
  github: boolean;
  quiet: boolean;
  notifyOnly?: boolean;
  recipient?: string;
  feishuBinding?: string;
  feishuDelivery?: "pending" | "sent" | "failed" | "cancelled";
  nextRunAt?: number | null;
  lastRunAt?: number | null;
  lastError?: string | null;
  recent?: RoutineReceipt[];
  missedCount?: number;
};

function formatTime(value?: number | null) {
  return value ? new Date(value).toLocaleString() : "—";
}

function fresh(scope: BotScope): Routine {
  return { scope, name: "", prompt: "", trigger: { kind: "interval", minutes: 60 }, enabled: true, github: false, quiet: false };
}

const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

export function formatTrigger(trigger: Trigger) {
  if (trigger.kind === "interval") return `每 ${trigger.minutes} 分钟`;
  if (trigger.kind === "once") return `只运行一次 · ${formatTime(trigger.at)}`;
  const days = trigger.kind === "daily" ? "每天" : trigger.weekdays.map(day => WEEKDAYS[day - 1]).join("、");
  return `${days} ${String(trigger.hour).padStart(2, "0")}:${String(trigger.minute).padStart(2, "0")}`;
}

function routineWriteInput(routine: Routine) {
  const { id, scope, name, prompt, trigger, enabled, github, quiet, notifyOnly, recipient } = routine;
  return { id, scope, name, prompt, trigger, enabled, github, quiet, notifyOnly, recipient };
}

function RoutineHistory({ routine, onMessage, initiallyOpen = false }: {
  routine: Routine;
  onMessage?: (id: string) => void;
  initiallyOpen?: boolean;
}) {
  if (!routine.recent?.length) return null;
  return (
    <details className="bot-suggest-details" open={initiallyOpen || undefined}>
      <summary>运行记录 ({routine.recent.length})</summary>
      <div className="bot-routine-history">
        {routine.recent.map((entry, index) => {
          const state = routineReceiptStatus(entry, index === 0 && routine.feishuBinding ? routine.feishuDelivery : undefined);
          const label = entry.manual ? (entry.scheduledAt == null ? "手动" : "补跑") : "定时";
          return (
            <p key={`${entry.at}-${index}`}>
              <span>
                {formatTime(entry.at)} · {label} · {ROUTINE_STATUS_LABELS[state]}
                {entry.scheduledAt != null && <> · 计划 {formatTime(entry.scheduledAt)}</>}
                {entry.error && <> · {entry.error}</>}
              </span>
              {entry.messageId && onMessage && (
                <button type="button" className="btn ghost" onClick={() => onMessage(entry.messageId!)}>查看会话</button>
              )}
            </p>
          );
        })}
      </div>
    </details>
  );
}

function RoutineBatch({ batch, disabled, selection, onPrepare, onCancel, onConfirm, onMessage }: {
  batch: RoutineMissBatch;
  disabled: boolean;
  selection?: RoutineMissDecision;
  onPrepare: (decision: RoutineMissDecision) => void;
  onCancel: () => void;
  onConfirm: () => void;
  onMessage?: (id: string) => void;
}) {
  const [selectedAt, setSelectedAt] = useState<number>();
  const confirmLabel = useId();
  const at = selectedAt !== undefined && batch.pendingAts.includes(selectedAt) ? selectedAt : batch.pendingAts[0];
  const action = (kind: RoutineMissAction) => {
    const decision = prepareRoutineMissDecision(batch, kind, at);
    if (decision) onPrepare(decision);
  };
  return (
    <article className="bot-routine-miss" aria-label={`${formatTime(batch.firstScheduledAt)} 漏跑批次`}>
      <div className="bot-routine-review-title">
        <strong>{batch.status === "pending" ? `${batch.pendingCount} 次待核对` : "已核对"}</strong>
        <span className="bot-muted">共 {batch.count} 次漏跑</span>
      </div>
      <p className="bot-muted">{formatTime(batch.firstScheduledAt)}{batch.lastScheduledAt !== batch.firstScheduledAt && ` 至 ${formatTime(batch.lastScheduledAt)}`}</p>
      {batch.pendingCount > 0 && (
        <>
          {!batch.canReplay && <p className="bot-muted">当前只能忽略本批漏跑。任务设置、绑定或会话状态可能已变更。</p>}
          {batch.canReplay && batch.pendingAts.length > 0 && <label className="bot-miss-timestamp">待补跑计划
            <select disabled={disabled || !!selection} value={at} onChange={event => setSelectedAt(Number(event.target.value))}>
              {batch.pendingAts.map(time => <option key={time} value={time}>{formatTime(time)}</option>)}
            </select>
          </label>}
          {batch.hasMorePending && <p className="bot-muted">仅列出最近 {batch.pendingAts.length} 次待处理计划。处理后会补列更早的计划。</p>}
          {!selection ? <div className="bot-routine-miss-actions">
            {batch.canReplay && <button type="button" className="btn primary" disabled={disabled || at === undefined} onClick={() => action("run")}>补跑所选</button>}
            {batch.canReplay && batch.pendingCount > 1 && <button type="button" className="btn secondary" disabled={disabled || !batch.pendingAts.length} onClick={() => action("runLatest")}>仅补跑最近一次</button>}
            <button type="button" className="btn secondary" disabled={disabled} onClick={() => action("ignore")}>忽略剩余</button>
          </div> : <div className="bot-routine-miss-confirm" role="group" aria-labelledby={confirmLabel} onKeyDown={event => {
            if (event.key === "Escape" && !disabled) { event.stopPropagation(); onCancel(); }
          }}>
            <strong id={confirmLabel}>{routineMissConfirmation(batch, selection, formatTime)}</strong>
            <div className="bot-routine-miss-actions">
              <button type="button" className="btn secondary" disabled={disabled} onClick={onCancel}>取消</button>
              <button type="button" className="btn primary" disabled={disabled} onClick={onConfirm}>
                {disabled ? "处理中…" : selection.action === "ignore" ? "确认忽略" : "确认补跑"}
              </button>
            </div>
          </div>}
        </>
      )}
      {(batch.actions.length > 0 || batch.ignoredAt != null) && <ul className="bot-routine-miss-log">
        {batch.actions.map(receipt => <li key={receipt.scheduledAt}>
          <span>{receipt.status === "dispatched" ? "补跑已派发" : "补跑派发失败"}</span>
          <p className="bot-muted">计划 {formatTime(receipt.scheduledAt)} · 处理 {formatTime(receipt.resolvedAt)}{receipt.error && ` · ${receipt.error}`}</p>
          {receipt.messageId && onMessage && <button type="button" className="btn ghost" onClick={() => onMessage(receipt.messageId!)}>查看会话</button>}
        </li>)}
        {batch.ignoredAt != null && <li>其余漏跑已忽略 <span className="bot-muted">{formatTime(batch.ignoredAt)}</span></li>}
      </ul>}
      {batch.hasMoreActions && <p className="bot-muted">这里显示近期补跑结果。</p>}
    </article>
  );
}

function RoutineMissDetails({ scope, id, onMessage, onRefresh }: {
  scope: BotScope;
  id: string;
  onMessage?: (id: string) => void;
  onRefresh: () => void;
}) {
  const [list, setList] = useState<RoutineMissList>();
  const [reading, setReading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState<{ batchId: string; decision: RoutineMissDecision }>();
  const offset = useRef(0);
  const request = useRef(0);
  const locked = useRef(false);
  const confirmationKey = confirmation?.batchId;

  const read = async (append: boolean) => {
    const current = ++request.current;
    setReading(true);
    setError("");
    try {
      const page = await routineRecoveryClient.list({ scope, id }, append ? offset.current : 0);
      if (current !== request.current) return;
      offset.current = (append ? offset.current : 0) + page.batches.length;
      setList(previous => append && previous ? {
        ...page,
        batches: [...new Map([...previous.batches, ...page.batches].map(batch => [batch.id, batch])).values()],
      } : page);
    } catch (reason) {
      if (current === request.current) setError(String(reason));
    } finally {
      if (current === request.current) setReading(false);
    }
  };

  useEffect(() => {
    void read(false);
    return () => { ++request.current; };
  }, [scope.kind, scope.id, id]);

  const resolve = async () => {
    if (!confirmation || locked.current) return;
    locked.current = true;
    const current = ++request.current;
    setUpdating(true);
    setError("");
    setNotice("");
    try {
      const { batchId, decision } = confirmation;
      const next = await routineRecoveryClient.resolve({ scope, id }, batchId, decision, true);
      if (current !== request.current) return;
      offset.current = next.batches.length;
      setList(next);
      setConfirmation(undefined);
      if (decision.action === "ignore") setNotice("本批剩余漏跑已忽略。");
      else {
        const receipt = next.batches.find(batch => batch.id === batchId)?.actions.find(item => item.scheduledAt === decision.scheduledAt);
        if (receipt?.status === "failed") setNotice(`补跑派发失败${receipt.error ? ` · ${receipt.error}` : ""}`);
        else setNotice(receipt?.status === "dispatched" ? "补跑已派发。" : "核对记录已更新。");
      }
      onRefresh();
    } catch (reason) {
      if (current === request.current) setError(String(reason));
    } finally {
      locked.current = false;
      setUpdating(false);
    }
  };

  return (
    <section className="bot-routine-review" aria-label="当前定时任务漏跑情况" aria-busy={reading || updating}>
      <div className="bot-routine-review-title">
        <h4>漏跑核对</h4>
        {list && <span className="bot-muted">{list.pendingCount} 次待核对</span>}
      </div>
      {reading && <p className="bot-muted" role="status">正在读取漏跑记录…</p>}
      {error && <div className="bot-report-feedback">
        <p className="bot-alert-inline" role="alert">{error}</p>
        <button type="button" className="btn secondary" disabled={reading || updating} onClick={() => {
          setConfirmation(undefined);
          void read(false);
        }}>重新读取漏跑记录</button>
      </div>}
      {notice && <p className="bot-muted" role="status">{notice}</p>}
      {list?.batches.length === 0 ? <p className="bot-muted">没有漏跑记录。</p> : list?.batches.map(batch => (
        <RoutineBatch key={batch.id} batch={batch} disabled={updating || reading || (!!confirmationKey && confirmationKey !== batch.id)}
          selection={confirmationKey === batch.id ? confirmation?.decision : undefined} onPrepare={decision => {
            setConfirmation({ batchId: batch.id, decision });
            setError("");
          }} onCancel={() => setConfirmation(undefined)} onConfirm={() => void resolve()} onMessage={onMessage} />
      ))}
      {list?.hasMore && <button type="button" className="btn secondary" disabled={reading || updating || !!confirmation}
        onClick={() => void read(true)}>加载更早的漏跑记录</button>}
    </section>
  );
}

export function BotRoutineReview({ scope, initialId, onMessage, onRefresh }: {
  scope: BotScope;
  initialId?: string;
  onMessage: (id: string) => void;
  onRefresh: () => void;
}) {
  return <RoutineReviewPane key={`${scope.kind}:${scope.id}:${initialId ?? ""}`} scope={scope} initialId={initialId} onMessage={onMessage} onRefresh={onRefresh} />;
}

function RoutineReviewPane({ scope, initialId, onMessage, onRefresh }: Parameters<typeof BotRoutineReview>[0]) {
  const [rows, setRows] = useState<Routine[]>();
  const [selected, setSelected] = useState(initialId);
  const [error, setError] = useState("");
  const request = useRef(0);
  const refresh = async () => {
    const current = ++request.current;
    setError("");
    try {
      const routines = await invoke<Routine[]>("list_bot_routines", { scope });
      if (current !== request.current) return;
      setRows(routines);
      setSelected(previous => previous ?? routines.find(routine => routine.missedCount)?.id ?? routines[0]?.id);
    } catch (reason) {
      if (current === request.current) setError(String(reason));
    }
  };
  useEffect(() => {
    void refresh();
    return () => { ++request.current; };
  }, [scope.kind, scope.id]);
  const routine = rows?.find(item => item.id === selected);
  return (
    <div className="bot-form bot-routine-review">
      {!rows && !error && <p className="bot-muted" role="status">正在读取定时任务…</p>}
      {error && <div className="bot-report-feedback"><p className="bot-alert-inline" role="alert">{error}</p>
        <button type="button" className="btn secondary" onClick={() => void refresh()}>重试读取定时任务</button></div>}
      {rows?.length === 0 && <p className="bot-muted">{initialId ? "原定时任务已不存在。" : "当前会话没有定时任务。"}</p>}
      {!!rows?.length && <label>定时任务
        <select value={routine?.id ?? ""} onChange={event => setSelected(event.target.value)}>
          {!routine && <option value="" disabled>原定时任务已不存在</option>}
          {rows.filter(item => item.id).map(item => <option key={item.id} value={item.id}>
            {item.name}{item.missedCount ? ` · ${item.missedCount} 次待核对` : ""}
          </option>)}
        </select>
      </label>}
      {routine?.id && (
        <>
          <div className="bot-routine-review-status">
            <p className="bot-muted">{formatTrigger(routine.trigger)} · {routine.enabled ? "已启用" : "已暂停"}</p>
            <p className="bot-muted">下次 {formatTime(routine.nextRunAt)} · 最近 {formatTime(routine.lastRunAt)}</p>
            <RoutineHistory key={routine.id} routine={routine} onMessage={onMessage} initiallyOpen={routine.trigger.kind === "once"} />
          </div>
          {routine.feishuBinding ? <p className="bot-muted">飞书一次性提醒的送达状态可在运行记录中查看。</p>
            : <RoutineMissDetails key={routine.id} scope={scope} id={routine.id} onMessage={onMessage} onRefresh={() => {
              void refresh();
              onRefresh();
            }} />}
        </>
      )}
    </div>
  );
}

export function BotRoutines(props: { scope: BotScope; onMessage?: (id: string) => void }) {
  return <RoutineSettingsPane key={`${props.scope.kind}:${props.scope.id}`} {...props} />;
}

function RoutineSettingsPane({ scope, onMessage }: Parameters<typeof BotRoutines>[0]) {
  const [rows, setRows] = useState<Routine[]>([]);
  const [draft, setDraft] = useState<Routine>();
  const [repo, setRepo] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [reviewId, setReviewId] = useState<string>();
  const request = useRef(0);
  const saving = useRef(false);
  const refresh = async () => {
    const current = ++request.current;
    try {
      const data = await invoke<Routine[]>("list_bot_routines", { scope });
      if (current === request.current) setRows(data);
    } catch (reason) { if (current === request.current) setError(String(reason)); }
  };

  useEffect(() => {
    let live = true;
    void refresh();
    void invoke<string | null>("get_bot_github", { scope }).then(value => { if (live) setRepo(value ?? ""); })
      .catch(reason => { if (live) setError(String(reason)); });
    return () => { live = false; request.current++; };
  }, [scope.kind, scope.id]);

  const execute = async (work: () => Promise<unknown>) => {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError("");
    try { await work(); await refresh(); } catch (reason) { setError(String(reason)); }
    finally { saving.current = false; setPending(false); }
  };

  const setTriggerKind = (kind: Trigger["kind"]) => {
    if (!draft) return;
    const trigger: Trigger = kind === "once"
      ? { kind, at: Date.now() + 3600_000 }
      : kind === "weekly" ? { kind, hour: 9, minute: 0, weekdays: [1, 2, 3, 4, 5] }
      : kind === "daily"
        ? { kind, hour: 9, minute: 0 }
        : { kind: "interval", minutes: 60 };
    setDraft({ ...draft, trigger });
  };

  const enabledCount = rows.filter(item => item.enabled).length;
  const weekly = draft?.trigger.kind === "weekly" ? draft.trigger : undefined;

  return (
    <div className="bot-form bot-rt-surface">
      <div className="bot-rt-head">
        <div>
          <div className="bot-gh-sec-title-group">
            <h4>定时任务</h4>
            <span className="bot-settings-count">{enabledCount} 运行中</span>
          </div>
          <p className="bot-muted">按周期自动唤醒当前 Bot 执行巡检、汇总或检查任务。</p>
        </div>
        <button
          type="button"
          className={draft ? "btn secondary" : "btn primary"}
          onClick={() => setDraft(current => (current ? undefined : fresh(scope)))}
        >
          {draft ? "收起表单" : <><Plus size={14} aria-hidden="true" /> 新建定时任务</>}
        </button>
      </div>

      {draft && (
        <form
          className="bot-form bot-studio-card bot-rt-form-card"
          onSubmit={event => {
            event.preventDefault();
            void execute(async () => {
              await invoke("save_bot_routine", { routine: routineWriteInput(draft) });
              setDraft(current => current === draft ? undefined : current);
            });
          }}
        >
          <div className="bot-studio-card-head">
            <h4 className="bot-studio-card-title">{draft.id ? "编辑定时任务" : "新建定时任务"}</h4>
            <span className="bot-studio-card-sub">配置任务指令、执行周期与通知策略</span>
          </div>

          <label>
            任务名称
            <input
              required
              maxLength={80}
              placeholder="例如：每日 PR 与 CI 巡检"
              value={draft.name}
              onChange={event => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
          <label>
            {draft.feishuBinding ? "提醒正文" : "任务要求"}
            <textarea
              required
              maxLength={draft.feishuBinding ? 1500 : 8000}
              rows={4}
              placeholder={draft.feishuBinding ? "到点发送到飞书群的内容" : "写明需要该 Bot 检查什么、按什么格式输出结果…"}
              value={draft.prompt}
              onChange={event => setDraft({ ...draft, prompt: event.target.value })}
            />
          </label>

          <div className="bot-form-row bot-rt-freq-row">
            <div className="bot-rt-freq-field">
              <span className="bot-dir-label">频率</span>
              <div className="bot-mode-seg" role="group" aria-label="频率">
                {!draft.feishuBinding && <><button type="button" className="bot-mode-seg-btn" aria-pressed={draft.trigger.kind === "interval"} onClick={() => setTriggerKind("interval")}>
                  按间隔
                </button>
                <button type="button" className="bot-mode-seg-btn" aria-pressed={draft.trigger.kind === "daily"} onClick={() => setTriggerKind("daily")}>
                  每天
                </button>
                <button type="button" className="bot-mode-seg-btn" aria-pressed={draft.trigger.kind === "weekly"} onClick={() => setTriggerKind("weekly")}>
                  每周
                </button></>}
                <button type="button" className="bot-mode-seg-btn" aria-pressed={draft.trigger.kind === "once"} onClick={() => setTriggerKind("once")}>
                  只运行一次
                </button>
              </div>
            </div>

            {draft.trigger.kind === "interval" && (
              <label>
                间隔（分钟）
                <input
                  type="number"
                  min={1}
                  max={10080}
                  required
                  value={draft.trigger.minutes}
                  onChange={event => setDraft({ ...draft, trigger: { kind: "interval", minutes: Number(event.target.value) } })}
                />
              </label>
            )}
            {(draft.trigger.kind === "daily" || draft.trigger.kind === "weekly") && (
              <label>
                运行时间
                <input
                  type="time"
                  required
                  value={`${String(draft.trigger.hour).padStart(2, "0")}:${String(draft.trigger.minute).padStart(2, "0")}`}
                  onChange={event => {
                    const [hour, minute] = event.target.value.split(":").map(Number);
                    setDraft({ ...draft, trigger: weekly ? { ...weekly, hour, minute } : { kind: "daily", hour, minute } });
                  }}
                />
              </label>
            )}
            {draft.trigger.kind === "once" && (
              <label>
                运行日期
                <input
                  type="datetime-local"
                  required
                  value={new Date(draft.trigger.at - new Date(draft.trigger.at).getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
                  onChange={event => {
                    const at = new Date(event.target.value).getTime();
                    if (Number.isFinite(at)) setDraft({ ...draft, trigger: { kind: "once", at } });
                  }}
                />
              </label>
            )}
          </div>
          {weekly && <div className="bot-form-row" role="group" aria-label="运行日期">
            {WEEKDAYS.map((label, index) => {
              const day = index + 1;
              const checked = weekly.weekdays.includes(day);
              return <label key={day}><input type="checkbox" checked={checked} onChange={() => setDraft({ ...draft,
                trigger: { ...weekly, weekdays: checked ? weekly.weekdays.filter(value => value !== day) : [...weekly.weekdays, day].sort() },
              })} />{label}</label>;
            })}
          </div>}

          {!draft.feishuBinding && <div className="bot-gh-toggle-list">
            <div className="bot-gh-toggle-row">
              <label className="bot-check bot-gh-switch-label">
                <span className="bot-gh-switch-title">附上 GitHub PR 与 CI 状态</span>
                <input
                  type="checkbox"
                  className="bot-switch-input"
                  checked={draft.github}
                  disabled={!repo}
                  onChange={event => setDraft({ ...draft, github: event.target.checked })}
                />
              </label>
              <p className="bot-gh-toggle-desc">
                {repo
                  ? "运行时自动注入绑定仓库的最新开放 PR 与近期工作流状态"
                  : "请先在「连接器」绑定 GitHub 仓库后开启此选项"}
              </p>
            </div>
            <div className="bot-gh-toggle-row">
              <label className="bot-check bot-gh-switch-label">
                <span className="bot-gh-switch-title">无变化时静默</span>
                <input
                  type="checkbox"
                  className="bot-switch-input"
                  checked={draft.quiet}
                  onChange={event => setDraft({ ...draft, quiet: event.target.checked })}
                />
              </label>
              <p className="bot-gh-toggle-desc">检测内容与上次一致时不发送打扰消息</p>
            </div>
          </div>}

          <div className="bot-form-actions">
            <button type="button" className="btn ghost" onClick={() => setDraft(undefined)}>取消</button>
            <button type="submit" className="btn primary" disabled={pending}>保存任务</button>
          </div>
        </form>
      )}

      {rows.length > 0 ? (
        <div className="bot-rt-list">
          {rows.map(routine => (
            <article className={`bot-rt-item${routine.enabled ? " is-enabled" : ""}`} key={routine.id}>
              <div className="bot-rt-item-head">
                <div className="bot-rt-item-title-group">
                  <strong>{routine.name}</strong>
                  <span className="bot-pill" data-tone={routine.enabled ? "done" : "neutral"}>
                    <i className="bot-pill-dot" aria-hidden="true" />
                    {routine.enabled ? "已启用" : "已暂停"}
                  </span>
                  <span className="bot-pill" data-tone="running">{formatTrigger(routine.trigger)}</span>
                </div>
                <div className="bot-rt-item-actions">
                  {!routine.feishuBinding && <button
                    type="button"
                    className="btn secondary"
                    disabled={pending}
                    onClick={() => void execute(async () => {
                      await invoke("run_bot_routine", { scope, id: routine.id });
                    })}
                  >
                    <Play size={12} aria-hidden="true" /> 试跑
                  </button>}
                  <button type="button" className="btn ghost" disabled={pending || !!draft} onClick={() => setDraft(routine)}>编辑</button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={pending}
                    onClick={() => void execute(() => invoke("save_bot_routine", {
                      routine: routineWriteInput({ ...routine, enabled: !routine.enabled }),
                    }))}
                  >
                    {routine.enabled ? "暂停" : "启用"}
                  </button>
                  <button
                    type="button"
                    className="btn ghost bot-btn-danger-text"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm("删除这条定时任务？")) void execute(() => invoke("delete_bot_routine", { scope, id: routine.id }));
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>

              {routine.prompt && <p className="bot-rt-item-prompt">{routine.prompt}</p>}

              <div className="bot-rt-item-meta">
                <span>下次 {formatTime(routine.nextRunAt)}</span>
                <span aria-hidden="true">·</span>
                <span>最近 {formatTime(routine.lastRunAt)}</span>
                {routine.github && <span className="bot-rt-tag">附 GitHub PR/CI</span>}
                {routine.notifyOnly && <span className="bot-rt-tag">只提醒</span>}
                {routine.feishuBinding && <span className="bot-rt-tag">发送到飞书群</span>}
                {routine.feishuDelivery && <span className="bot-rt-tag">{{
                  pending: "等待飞书送达", sent: "飞书已送达", failed: "飞书送达未确认", cancelled: "飞书发送已取消",
                }[routine.feishuDelivery]}</span>}
                {routine.quiet && <span className="bot-rt-tag">无变化静默</span>}
              </div>

              {routine.lastError && <p className="bot-management-err" role="status">{routine.lastError}</p>}

              <RoutineHistory routine={routine} onMessage={onMessage} />
              {routine.id && !routine.feishuBinding && (routine.trigger.kind !== "once" || !!routine.missedCount) && (
                <div className="bot-recovery-toolbar">
                  <button type="button" className="btn secondary" aria-expanded={reviewId === routine.id} onClick={() => {
                    setReviewId(current => current === routine.id ? undefined : routine.id);
                  }}>{reviewId === routine.id ? "收起核对" : routine.missedCount ? `核对 ${routine.missedCount} 次漏跑` : "查看漏跑记录"}</button>
                </div>
              )}
              {routine.id && reviewId === routine.id && <RoutineMissDetails key={routine.id} scope={scope} id={routine.id}
                onMessage={onMessage} onRefresh={() => void refresh()} />}
            </article>
          ))}
        </div>
      ) : !draft ? (
        <div className="bot-mem-empty">
          <span className="bot-mem-empty-ico" aria-hidden="true"><Clock size={19} /></span>
          <h4>暂无定时任务</h4>
          <p className="bot-muted">创建周期性巡检或汇总任务，让 Bot 在指定时间自动执行并反馈结果。</p>
        </div>
      ) : null}

      {error && <p className="bot-alert-inline" role="alert">{error}</p>}
    </div>
  );
}

const writePhaseLabels: Record<GithubWrite["phase"], string> = {
  pending: "待审批",
  denied: "已拒绝",
  sending: "发送中或结果待确认",
  sent: "已发送",
  unconfirmed: "结果待核实",
};

const writePhaseTones: Record<GithubWrite["phase"], string> = {
  pending: "waiting",
  denied: "neutral",
  sending: "running",
  sent: "done",
  unconfirmed: "failed",
};

function GithubMarkIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55v-1.93c-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.68 0-1.25.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.07.78 2.15v3.19c0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

export function BotGithub({ scope, initialComment, writeId, conversationActions = false, onManage }: {
  scope: BotScope; initialComment?: string; writeId?: string; conversationActions?: boolean; onManage?: () => void;
}) {
  const repoInputId = useId();
  const [bound, setBound] = useState<string>();
  const [repo, setRepo] = useState("");
  const [editingRepo, setEditingRepo] = useState(false);
  const [result, setResult] = useState<{ pullRequests: { number: number; title: string }[]; workflowRuns: { id: number; name: string; status: string; conclusion?: string }[] }>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [watch, setWatch] = useState<GithubWatch | null>(null);
  const [options, setOptions] = useState<GithubWatchOptions>({ pullRequest: false, ciFailure: false });
  const [writes, setWrites] = useState<GithubWrite[]>([]);
  const [action, setAction] = useState<GithubAction | undefined>(() => initialComment ? { kind: "comment", pull: 0, body: initialComment } : undefined);

  const request = useRef(0);
  const binding = useRef(0);
  const submitting = useRef(false);
  const loadOptions = useRef(true);
  const [readError, setReadError] = useState("");
  const refresh = async () => {
    const current = ++request.current;
    try {
      const [nextWatch, nextWrites] = await Promise.all([botsClient.githubWatch(scope), botsClient.githubWrites(scope)]);
      if (current !== request.current) return;
      setReadError("");
      setWatch(previous => keepIfUnchanged(previous, nextWatch));
      setWrites(previous => keepIfUnchanged(previous, nextWrites ?? []));
      if (loadOptions.current) {
        loadOptions.current = false;
        setOptions(nextWatch?.options ?? { pullRequest: false, ciFailure: false });
      }
    } catch (reason) {
      if (current === request.current) setReadError(String(reason));
    }
  };

  useEffect(() => {
    const current = ++binding.current;
    void invoke<string | null>("get_bot_github", { scope }).then(value => {
      if (current !== binding.current) return;
      setBound(value ?? "");
      setRepo(draft => draft || value || "");
    }).catch(reason => { if (current === binding.current) setError(String(reason)); });
    const stop = pollWhileVisible(async () => {
      if (!submitting.current) await refresh();
    }, 5000);
    return () => { stop(); binding.current++; request.current++; };
  }, [scope.kind, scope.id]);

  const execute = async (work: () => Promise<void>) => {
    if (submitting.current) return;
    submitting.current = true;
    request.current++;
    setPending(true);
    setError("");
    try { await work(); } catch (reason) { setError(String(reason)); }
    finally { submitting.current = false; setPending(false); }
  };

  const bind = (nextRepo: string | null) => execute(async () => {
    const saved = await invoke<string | null>("bind_bot_github", { scope, repo: nextRepo });
    binding.current++;
    setBound(saved ?? "");
    setRepo(saved ?? "");
    setEditingRepo(false);
    setResult(undefined);
    loadOptions.current = true;
    await refresh();
  });

  const visibleWrites = writeId ? writes.filter(write => write.id === writeId) : writes;
  const pendingWritesCount = visibleWrites.filter(item => item.phase === "pending").length;

  return (
    <div className="bot-form bot-gh-surface">
      {conversationActions && bound === "" && (
        <div className="bot-card">
          <p>当前会话还未绑定 GitHub 仓库。</p>
          {onManage && <button className="btn secondary" type="button" onClick={onManage}>前往连接器设置</button>}
        </div>
      )}

      {!conversationActions && (
        <>
          {/* 1. GitHub 仓库（二合一连接栏） */}
          <section className="bot-gh-section">
            <div className="bot-gh-sec-head">
              <h4>GitHub 仓库</h4>
              <p className="bot-muted">使用本机 GitHub CLI 的登录读取指定仓库的 PR 和 CI，绑定后可在定时任务中启用巡检。</p>
            </div>

            {bound ? (
              <div className="bot-gh-conn-box">
                <div className="bot-gh-conn-main">
                  <div className="bot-gh-conn-left">
                    <div className="bot-gh-icon-box"><GithubMarkIcon /></div>
                    <div className="bot-gh-conn-meta">
                      <strong className="bot-gh-repo-name">{bound}</strong>
                      <div className="bot-gh-repo-sub">
                        <span className="bot-pill" data-tone="done"><i className="bot-pill-dot" aria-hidden="true" />已绑定</span>
                        <span>支持定时巡检与事件触发</span>
                      </div>
                    </div>
                  </div>
                  <div className="bot-gh-conn-actions">
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={pending}
                      onClick={() => void execute(async () => {
                        setResult(await invoke("check_bot_github", { scope }));
                      })}
                    >
                      读取 PR 和 CI
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={pending}
                      onClick={() => setEditingRepo(open => !open)}
                    >
                      {editingRepo ? "取消更换" : "更换仓库"}
                    </button>
                    <button
                      type="button"
                      className="btn ghost bot-btn-danger-text"
                      disabled={pending}
                      onClick={() => void bind(null)}
                    >
                      解除绑定
                    </button>
                  </div>
                </div>

                {editingRepo && (
                  <form
                    className="bot-gh-edit-bar"
                    onSubmit={event => { event.preventDefault(); void bind(repo); }}
                  >
                    <label className="sr-only" htmlFor={repoInputId}>GitHub 仓库</label>
                    <input
                      id={repoInputId}
                      placeholder="owner/repo"
                      required
                      value={repo}
                      onChange={event => setRepo(event.target.value)}
                    />
                    <button type="submit" className="btn primary" disabled={pending}>验证并绑定</button>
                  </form>
                )}

                {result && (
                  <div className="bot-gh-snapshot">
                    <div className="bot-gh-snap-head">
                      <span className="bot-gh-snap-title">仓库实时快照</span>
                      <button type="button" className="btn ghost" onClick={() => setResult(undefined)}>收起</button>
                    </div>
                    <div className="bot-gh-snap-grid">
                      <div className="bot-gh-snap-col">
                        <h5>开放的 PR <span className="bot-settings-count">{result.pullRequests.length}</span></h5>
                        {result.pullRequests.length > 0 ? (
                          <div className="bot-gh-snap-list">
                            {result.pullRequests.map(pr => (
                              <p className="bot-gh-snap-row" key={pr.number}>
                                <span><code className="bot-gh-pr-num">#{pr.number}</code> {pr.title}</span>
                              </p>
                            ))}
                          </div>
                        ) : (
                          <p className="bot-muted">没有开放的 PR。</p>
                        )}
                      </div>
                      <div className="bot-gh-snap-col">
                        <h5>近期 CI <span className="bot-settings-count">{result.workflowRuns.length}</span></h5>
                        {result.workflowRuns.length > 0 ? (
                          <div className="bot-gh-snap-list">
                            {result.workflowRuns.map(run => (
                              <p className="bot-gh-snap-row bot-gh-ci-row" key={run.id}>
                                <span>{run.name} · {run.conclusion ?? run.status}</span>
                                <span
                                  className="bot-pill"
                                  data-tone={run.conclusion === "success" ? "done" : run.conclusion === "failure" ? "failed" : "running"}
                                >
                                  {run.conclusion ?? run.status}
                                </span>
                              </p>
                            ))}
                          </div>
                        ) : (
                          <p className="bot-muted">没有 CI 运行记录。</p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <form
                className="bot-gh-conn-box bot-gh-bind-inline"
                onSubmit={event => { event.preventDefault(); void bind(repo); }}
              >
                <div className="bot-gh-icon-box"><GithubMarkIcon /></div>
                <label className="bot-gh-bind-label">
                  <span className="sr-only">GitHub 仓库</span>
                  <input
                    placeholder="输入 GitHub 仓库，例如 owner/repo"
                    required
                    value={repo}
                    onChange={event => setRepo(event.target.value)}
                  />
                </label>
                <button type="submit" className="btn primary" disabled={pending}>验证并绑定</button>
              </form>
            )}
          </section>

          {/* 2. 事件触发（清爽 Toggle 开关行） */}
          {bound && (
            <section className="bot-gh-section" aria-label="GitHub 事件触发">
              <div className="bot-gh-sec-head">
                <div className="bot-gh-sec-title-group">
                  <h4>事件触发</h4>
                  <span className="bot-pill" data-tone="neutral">只读权限运行</span>
                </div>
                <p className="bot-muted">应用运行期间检查事件，触发的 Bot 任务以只读权限运行。</p>
              </div>

              <div className="bot-gh-toggle-list">
                <div className="bot-gh-toggle-row">
                  <label className="bot-check bot-gh-switch-label">
                    <span className="bot-gh-switch-title">PR 新增或提交更新</span>
                    <input
                      type="checkbox"
                      className="bot-switch-input"
                      checked={options.pullRequest}
                      onChange={event => { loadOptions.current = false; setOptions({ ...options, pullRequest: event.target.checked }); }}
                    />
                  </label>
                  <p className="bot-gh-toggle-desc">检测到新的 Pull Request 或分支有新推送时，自动触发审查</p>
                </div>

                <div className="bot-gh-toggle-row">
                  <label className="bot-check bot-gh-switch-label">
                    <span className="bot-gh-switch-title">CI 执行失败</span>
                    <input
                      type="checkbox"
                      className="bot-switch-input"
                      checked={options.ciFailure}
                      onChange={event => { loadOptions.current = false; setOptions({ ...options, ciFailure: event.target.checked }); }}
                    />
                  </label>
                  <p className="bot-gh-toggle-desc">GitHub Actions 工作流失败时，自动拉取日志并给出排查建议</p>
                </div>
              </div>

              <div className="bot-gh-watch-foot">
                <p className="bot-muted" role="status">
                  {watch
                    ? (watch.lastError ?? (watch.baseline ? `下次检查 ${formatTime(watch.nextCheck)}` : "等待首次检查建立基准"))
                    : "勾选后点击保存即可启用后台巡检"}
                </p>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={pending}
                  onClick={() => void execute(async () => setWatch(await botsClient.saveGithubWatch(scope, options)))}
                >
                  保存事件设置
                </button>
              </div>
            </section>
          )}
        </>
      )}

      {/* 3. 写入审批 */}
      {bound && (
        <section className="bot-gh-section" aria-label="GitHub 写入审批">
          <div className="bot-gh-sec-head">
            <div className="bot-gh-sec-title-group">
              <h4>写入审批</h4>
              <span className="bot-settings-count">{pendingWritesCount} 待审批</span>
            </div>
            {!action && (
              <div className="bot-gh-sec-actions">
                <button type="button" className="btn secondary" onClick={() => setAction({ kind: "comment", pull: 0, body: "" })}>
                  <GitPullRequest size={14} aria-hidden="true" /> 准备 PR 评论
                </button>
                <button type="button" className="btn secondary" onClick={() => setAction({ kind: "status", sha: "", state: "pending", description: "" })}>
                  <Check size={14} aria-hidden="true" /> 准备提交状态
                </button>
              </div>
            )}
          </div>

          {action && (
            <form
              className="bot-form bot-gh-subform-box"
              onSubmit={event => {
                event.preventDefault();
                void execute(async () => { await botsClient.requestGithubWrite(scope, action); setAction(undefined); await refresh(); });
              }}
            >
              {action.kind === "comment" ? (
                <>
                  <label>
                    PR 编号
                    <input type="number" min={1} required value={action.pull || ""} onChange={event => setAction({ ...action, pull: Number(event.target.value) })} />
                  </label>
                  <label>
                    评论正文
                    <textarea required maxLength={8000} rows={4} value={action.body} onChange={event => setAction({ ...action, body: event.target.value })} />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    提交 SHA
                    <input required pattern="[a-fA-F0-9]{40}" value={action.sha} onChange={event => setAction({ ...action, sha: event.target.value })} />
                  </label>
                  <div className="bot-form-row">
                    <label>
                      状态
                      <select value={action.state} onChange={event => setAction({ ...action, state: event.target.value as typeof action.state })}>
                        <option value="pending">等待</option>
                        <option value="success">成功</option>
                        <option value="failure">失败</option>
                        <option value="error">错误</option>
                      </select>
                    </label>
                    <label>
                      状态说明
                      <input required maxLength={140} value={action.description} onChange={event => setAction({ ...action, description: event.target.value })} />
                    </label>
                  </div>
                </>
              )}
              <div className="bot-form-actions">
                <button type="button" className="btn ghost" onClick={() => setAction(undefined)}>取消</button>
                <button type="submit" className="btn primary" disabled={pending}>提交审批</button>
              </div>
            </form>
          )}

          {writeId && !visibleWrites.length && bound !== undefined && !readError && (
            <p className="bot-muted" role="status">未找到日报中的审批记录，可能已被处理。</p>
          )}
          {visibleWrites.length > 0 ? (
            <div className="bot-gh-write-list">
              {visibleWrites.map(write => (
                <article className={`bot-gh-write-card${write.phase === "pending" ? " pending" : ""}`} key={write.id}>
                  <div className="bot-card-head">
                    <strong>
                      {write.repo} · {write.action.kind === "comment" ? `PR #${write.action.pull} 评论` : `提交 ${write.action.sha.slice(0, 12)} · ${write.action.state}`}
                    </strong>
                    <span className="bot-pill" role={write.phase !== "pending" ? "status" : undefined} data-tone={writePhaseTones[write.phase]}>
                      <i className="bot-pill-dot" aria-hidden="true" />
                      {writePhaseLabels[write.phase]}
                    </span>
                  </div>
                  <p className="bot-gh-write-body">{write.action.kind === "comment" ? write.action.body : write.action.description}</p>
                  {write.phase === "pending" ? (
                    <div className="bot-gh-write-foot">
                      <span className="bot-muted">需人工确认后执行 gh CLI 写入</span>
                      <div className="bot-form-actions">
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={pending}
                          onClick={() => void execute(async () => { await botsClient.decideGithubWrite(scope, write.id, false); await refresh(); })}
                        >
                          拒绝写入
                        </button>
                        <button
                          type="button"
                          className="btn primary"
                          disabled={pending || bound !== write.repo}
                          onClick={() => void execute(async () => { await botsClient.decideGithubWrite(scope, write.id, true); await refresh(); })}
                        >
                          批准并发送
                        </button>
                      </div>
                    </div>
                  ) : write.receipt ? (
                    <p className="bot-muted bot-mono-receipt">{write.receipt}</p>
                  ) : null}
                </article>
              ))}
            </div>
          ) : !action ? (
            <p className="bot-gh-empty-approval">当前没有待审批或历史写入记录，点击上方按钮可起草 PR 评论或提交状态。</p>
          ) : null}
        </section>
      )}

      {readError && <p className="bot-alert-inline" role="alert">{readError}</p>}
      {error && <p className="bot-alert-inline" role="alert">{error}</p>}
    </div>
  );
}
