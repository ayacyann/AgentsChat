import { invoke } from "@tauri-apps/api/core";
import { useEffect, useId, useRef, useState } from "react";
import { Clock } from "@phosphor-icons/react";
import type { BotRoutineTrigger as Trigger, BotScope } from "../botsClient";
import { formatTrigger } from "./BotRoutines";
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
