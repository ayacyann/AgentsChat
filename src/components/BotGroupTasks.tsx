import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowClockwise, CaretRight, Check, Circle, Clock, ListChecks, PencilSimple, Plus, X } from "@phosphor-icons/react";
import { botsClient, type BotGroup, type BotProfile } from "../botsClient";
import { keepIfUnchanged, pollWhileVisible } from "../stablePollState";
import {
  BOT_TASK_STATUS_LABEL, botGroupTasksClient, botGroupTaskStartBlocker, createBotGroupTaskDraft,
  formatBotTaskElapsed, formatBotTaskTokens, validateBotGroupTask,
  type BotGroupMessageExecution, type BotGroupTaskInput, type BotGroupTaskView, type BotTaskRun, type BotTaskStatus,
} from "../botGroupTasks";
import { BotAvatar } from "./BotConfiguration";
import "../styles/bot-group-tasks.css";

interface Props {
  group: BotGroup;
  members: BotProfile[];
  active: boolean;
  target?: { taskId?: string; messageId?: string; serial: number };
  onJump: (messageId: string) => void;
  onChanged: () => void;
  onClose: () => void;
  footer?: ReactNode;
}

type Selection = { kind: "task" | "message"; id: string };

const timeFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const liveStatuses = new Set<BotTaskStatus>(["queued", "running", "waiting_approval", "waiting_answer", "waiting_action"]);

export function BotGroupTasks(props: Props) {
  return <GroupBoard key={props.group.id} {...props} />;
}

function GroupBoard({ group, members, active, target, onJump, onChanged, onClose, footer }: Props) {
  const heading = useId();
  const { id: groupId } = group;
  const [list, setList] = useState<BotGroupTaskView[]>();
  const [loadError, setLoadError] = useState("");
  const [execution, setExecution] = useState<BotGroupMessageExecution>();
  const [executionError, setExecutionError] = useState("");
  const [selected, setSelected] = useState<Selection>();
  const [draft, setDraft] = useState<BotGroupTaskInput>();
  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [generation, setGeneration] = useState(0);
  const [queuedRetries, setQueuedRetries] = useState<ReadonlySet<string>>(new Set());
  const pendingRequest = useRef(false);
  const selectionEpoch = useRef(0);
  const writeAllowed = active && Boolean(groupId) && !group.archived;
  const messageId = selected?.kind === "message" ? selected.id : undefined;
  const selectedTask = selected?.kind === "task" ? list?.find(task => task.id === selected.id) : undefined;
  const openExecution = execution?.messageId === messageId ? execution : undefined;
  const membersById = new Map(members.map(member => [member.id, member]));
  const currentMembers = group.members.flatMap(id => {
    const member = membersById.get(id);
    return member ? [member] : [];
  });

  useEffect(() => {
    if (!target) return;
    selectionEpoch.current++;
    setSelected(target.taskId ? { kind: "task", id: target.taskId }
      : target.messageId ? { kind: "message", id: target.messageId } : undefined);
    setEditingState();
  }, [target?.serial, target?.taskId, target?.messageId]);

  useEffect(() => {
    if (!active || !groupId) return;
    let live = true;
    const stop = pollWhileVisible(async () => {
      try {
        const next = await botGroupTasksClient.list(groupId);
        if (live) {
          setList(previous => keepIfUnchanged(previous, next));
          setLoadError("");
        }
      } catch (reason) {
        if (live) setLoadError(String(reason));
      }
    }, 3500);
    return () => { live = false; stop(); };
  }, [active, groupId, generation]);

  useEffect(() => {
    setExecutionError("");
    if (!active || !groupId || !messageId) return;
    let live = true;
    const stop = pollWhileVisible(async () => {
      try {
        const next = await botGroupTasksClient.execution(groupId, messageId);
        if (live) {
          setExecution(previous => keepIfUnchanged(previous, next));
          setExecutionError("");
        }
      } catch (reason) {
        if (live) setExecutionError(String(reason));
      }
    }, 2200);
    return () => { live = false; stop(); };
  }, [active, groupId, messageId, generation]);

  function setEditingState() {
    setDraft(undefined);
    setDeleting(false);
    setActionError("");
    setNotice("");
  }

  function choose(next?: Selection) {
    selectionEpoch.current++;
    setSelected(next);
    setEditingState();
  }

  function enterDraft(task?: BotGroupTaskView, source?: BotGroupMessageExecution) {
    if (!writeAllowed || pendingRequest.current) return;
    setActionError("");
    setNotice("");
    setDeleting(false);
    const next = createBotGroupTaskDraft(crypto.randomUUID(), task);
    if (source) {
      next.messageId = source.messageId;
      const assignee = source.runs.length === 1 ? source.runs[0].botId : undefined;
      if (assignee && group.members.includes(assignee)) next.assigneeId = assignee;
    }
    setDraft(next);
  }

  async function mutate<T>(
    request: (id: string) => Promise<T>,
    succeed: (result: T) => void,
    message: string,
  ) {
    if (!writeAllowed || !groupId || pendingRequest.current) return;
    pendingRequest.current = true;
    const epoch = selectionEpoch.current;
    setActionError("");
    setNotice("");
    setPending(true);
    try {
      const result = await request(groupId);
      if (epoch === selectionEpoch.current) {
        succeed(result);
        setNotice(message);
      }
      setGeneration(previous => previous + 1);
      onChanged();
    } catch (reason) {
      if (epoch === selectionEpoch.current) setActionError(String(reason));
    } finally {
      pendingRequest.current = false;
      setPending(false);
    }
  }

  function submitDraft(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const error = validateBotGroupTask(draft, list ?? [], group.members);
    if (error) { setActionError(error); return; }
    void mutate(id => botGroupTasksClient.save(id, draft), task => {
      setDraft(undefined);
      setSelected({ kind: "task", id: task.id });
    }, draft.expectedRevision ? "已保存任务" : "已添加到共享任务");
  }

  function retry(run: BotTaskRun, assigneeId: string) {
    if (!run.retryable || run.submissionUncertain || queuedRetries.has(run.id) || !group.members.includes(assigneeId)) return;
    void mutate(id => botsClient.changeRun({ kind: "group", id }, run.id, true, assigneeId),
      () => setQueuedRetries(current => new Set(current).add(run.id)),
      assigneeId === run.botId ? "已安排重试" : "已改派并安排重试");
  }

  const detailProps = {
    currentMembers, membersById, pending, writeAllowed, queuedRetries, onRetry: retry,
  };
  const linked = messageId ? list?.find(task => task.messageId === messageId) : undefined;
  const detailRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selectedTask && !draft) detailRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedTask?.id, !!draft]);

  function renderTaskDetail(task: BotGroupTaskView, list: BotGroupTaskView[]) {
    const owner = task.assigneeId ? membersById.get(task.assigneeId) : undefined;
    const compact = task.runs.length === 1 && task.runs[0].botId === task.assigneeId;
    return (
      <section className="bot-task-details" ref={detailRef} id={`${heading}-${task.id}`} aria-label="共享任务详情">
        <div className="bot-task-detail-title">
          <h4>{task.messageId ? "执行明细" : "任务详情"}</h4>
          <StatusText status={task.status} />
        </div>
        {task.description && !task.messageId && <p className="bot-task-content">{task.description}</p>}
        <dl className="bot-task-dl">
          <dt>负责人</dt><dd>{owner ? <><BotAvatar name={owner.avatar} size={20} /> {owner.name}</> : task.assigneeId ? "已离群" : "未分配"}</dd>
          {task.dependsOn.length > 0 && !compact && <>
            <dt>前置</dt>
            <dd className="bot-task-dependencies">
              {task.dependsOn.map(id => (
                <button type="button" key={id} className="bot-task-dependency" data-blocked={task.blockedBy.includes(id)}
                  onClick={() => choose({ kind: "task", id })}>{list.find(item => item.id === id)?.title ?? "任务不可用"}</button>
              ))}
            </dd>
          </>}
        </dl>
        {task.result && <div className="bot-task-result">
          <strong>结果</strong>
          <p className="bot-task-content">{task.result.text}</p>
          <small>{membersById.get(task.result.botId)?.name ?? "群成员"} · {dateFormat.format(task.result.updatedAt)}</small>
        </div>}
        {task.messageId && <RunDetails key={task.messageId} runs={task.runs} {...detailProps}
          compact={compact} writeAllowed={writeAllowed && !task.blockedBy.length}
          original={compact ? () => onJump(task.messageId!) : undefined} />}
        {task.messageId && <details className="bot-task-extra">
          <summary>任务说明与依赖</summary>
          <p className="bot-task-content">{task.description || task.title}</p>
          {compact && task.dependsOn.map(id => <button key={id} type="button" className="bot-task-dependency"
            onClick={() => choose({ kind: "task", id })}>{list.find(item => item.id === id)?.title ?? "任务不可用"}</button>)}
        </details>}
        <div className="bot-task-actions">
          {task.messageId
            ? !compact && <button type="button" className="bot-task-button" onClick={() => onJump(task.messageId!)}>原消息</button>
            : writeAllowed && <button type="button" className="bot-task-button bot-task-primary"
              disabled={pending || Boolean(botGroupTaskStartBlocker(task, group.members, group.archived))}
              title={botGroupTaskStartBlocker(task, group.members, group.archived) ?? undefined}
              onClick={() => void mutate(id => botGroupTasksClient.start(id, task.id, task.revision), () => {}, "已派发给负责人")}>派发给负责人</button>}
          {writeAllowed && <>
            <button type="button" className="bot-task-button" disabled={pending} onClick={() => enterDraft(task)}><PencilSimple size={14} aria-hidden="true" /> 编辑</button>
            <button type="button" className="bot-task-button bot-task-danger" disabled={pending || list.some(item => item.dependsOn.includes(task.id))}
              title={list.some(item => item.dependsOn.includes(task.id)) ? "请先解除其他任务的依赖" : undefined}
              onClick={() => setDeleting(true)}>删除</button>
          </>}
        </div>
        {deleting && writeAllowed && <div className="bot-task-confirm" role="group" aria-label="确认删除共享任务">
          <p>删除此清单项？{task.messageId ? "原消息会保留。" : ""}</p>
          <div className="bot-task-actions">
            <button type="button" className="bot-task-button" disabled={pending} onClick={() => setDeleting(false)}>取消</button>
            <button type="button" className="bot-task-button bot-task-danger" disabled={pending}
              onClick={() => void mutate(id => botGroupTasksClient.remove(id, task.id, task.revision), () => {
                setDeleting(false);
                setSelected(undefined);
              }, "已删除清单项")}>确认删除</button>
          </div>
        </div>}
      </section>
    );
  }


  return (
    <aside className="bot-group-tasks" aria-labelledby={heading}>
      <header className="bot-group-tasks-head">
        <h2 id={heading}>共享任务</h2>
        <div className="bot-group-tasks-head-actions">
          <button type="button" className="bot-task-icon" title="添加共享任务" aria-label="添加共享任务"
            disabled={!writeAllowed || pending || !list} onClick={() => enterDraft()}><Plus size={17} aria-hidden="true" /></button>
          <button type="button" className="bot-task-icon bot-task-close" title="关闭共享任务" aria-label="关闭共享任务"
            onClick={onClose}><X size={16} aria-hidden="true" /></button>
        </div>
      </header>
      <div className="bot-group-tasks-scroll">
        <div className="bot-group-tasks-caption">
          <strong title={group.name}>{group.name}清单</strong>
          <span>{list ? `${list.length} 项` : ""}</span>
        </div>
        {group.archived && <p className="bot-task-note">群聊已归档</p>}
        {loadError && <TaskLoadError text={loadError} reload={() => setGeneration(value => value + 1)} />}
        {actionError && <p className="bot-task-error" role="alert">{actionError}</p>}
        {notice && <p className="bot-task-notice" role="status">{notice}</p>}
        {draft && (
          <TaskEditor
            draft={draft} tasks={list ?? []} currentMembers={currentMembers} pending={pending || !writeAllowed}
            onChange={setDraft} onSubmit={submitDraft} onCancel={() => { setDraft(undefined); setActionError(""); }}
          />
        )}
        {messageId && !draft && (
          <section className="bot-task-details bot-task-message" aria-label="群消息执行明细">
            <button type="button" className="bot-task-back" onClick={() => choose()}>
              <ArrowLeft size={13} aria-hidden="true" /> 返回清单
            </button>
            <div className="bot-task-detail-title">
              <h4>执行明细</h4>
              {openExecution && <StatusText status={openExecution.status} />}
            </div>
            {executionError && <TaskLoadError text={executionError} reload={() => setGeneration(value => value + 1)} />}
            {!openExecution && !executionError && <p className="bot-task-note" role="status">正在读取执行明细…</p>}
            {openExecution && <>
              <RunDetails key={messageId} runs={openExecution.runs} {...detailProps} writeAllowed={writeAllowed && !openExecution.archived} />
              <div className="bot-task-actions">
                <button type="button" className="bot-task-button" onClick={() => onJump(messageId)}>原消息</button>
                {linked ? <button type="button" className="bot-task-button" onClick={() => choose({ kind: "task", id: linked.id })}>查看共享任务</button>
                  : <button type="button" className="bot-task-button bot-task-primary" disabled={!writeAllowed || pending || !list}
                    onClick={() => enterDraft(undefined, openExecution)}>加入共享清单</button>}
              </div>
            </>}
          </section>
        )}
        {!draft && !list && !loadError && <p className="bot-task-note" role="status">正在读取共享任务…</p>}
        {!draft && list?.length === 0 && !messageId && (
          <div className="bot-task-empty">
            <ListChecks size={24} aria-hidden="true" />
            <strong>暂无共享任务</strong>
            {writeAllowed && <button type="button" className="bot-task-button" onClick={() => enterDraft()}>
              <Plus size={14} aria-hidden="true" /> 添加任务
            </button>}
          </div>
        )}
        {!draft && list?.length ? (
          <ul className="bot-task-list" aria-label="共享任务清单">
            {list.map(task => {
              const expanded = selectedTask?.id === task.id;
              const owner = task.assigneeId ? membersById.get(task.assigneeId) : undefined;
              const blocked = task.blockedBy.length > 0;
              const meta = blocked ? "等待前置"
                : liveStatuses.has(task.status) ? BOT_TASK_STATUS_LABEL[task.status]
                : timeFormat.format(Math.max(task.updatedAt, ...task.runs.map(run => run.finishedAt ?? 0)));
              return (
                <li key={task.id}>
                  <button type="button" className="bot-task-row" aria-expanded={expanded}
                    aria-controls={expanded ? `${heading}-${task.id}` : undefined}
                    onClick={() => choose(expanded ? undefined : { kind: "task", id: task.id })}>
                    <TaskMark status={task.status} />
                    <span className="bot-task-row-title" title={task.title}>{task.title}</span>
                    <span className="bot-task-row-member" title={owner?.name ?? (task.assigneeId ? "已离群" : "未分配")}>
                      {owner && <BotAvatar name={owner.avatar} size={21} />}
                      <span>{owner?.name ?? (task.assigneeId ? "已离群" : "未分配")}</span>
                    </span>
                    <span className="bot-task-row-meta" title={BOT_TASK_STATUS_LABEL[task.status]}>{meta}</span>
                    <CaretRight size={13} className="bot-task-chevron" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {!draft && selectedTask && list && renderTaskDetail(selectedTask, list)}
        {!draft && selected?.kind === "task" && list && !selectedTask && !pending && <div className="bot-task-missing">
          <p className="bot-task-note">该清单项已不可用。</p>
          {target?.taskId === selected.id && target.messageId &&
            <button type="button" className="bot-task-button" onClick={() => onJump(target.messageId!)}>原消息</button>}
        </div>}
        {footer && <footer className="bot-group-tasks-footer">{footer}</footer>}
      </div>
    </aside>
  );
}

function TaskLoadError({ text, reload }: { text: string; reload: () => void }) {
  return <div className="bot-task-error bot-task-load-error" role="alert">
    <span>{text}</span>
    <button type="button" className="bot-task-button" onClick={reload}><ArrowClockwise size={14} aria-hidden="true" /> 重新读取</button>
  </div>;
}

function TaskMark({ status }: { status: BotTaskStatus }) {
  const icon = status === "completed" ? <Check size={13} weight="bold" />
    : status === "failed" || status === "cancelled" || status === "interrupted" ? <X size={13} weight="bold" />
      : liveStatuses.has(status) || status === "in_progress" ? <Clock size={20} /> : <Circle size={20} />;
  return <span className="bot-task-mark" data-status={status} role="img" aria-label={BOT_TASK_STATUS_LABEL[status]}>{icon}</span>;
}

function StatusText({ status }: { status: BotTaskStatus }) {
  return <span className="bot-task-status" data-status={status}>{BOT_TASK_STATUS_LABEL[status]}</span>;
}

interface RunDetailsProps {
  compact?: boolean;
  original?: () => void;
  runs: BotTaskRun[];
  currentMembers: BotProfile[];
  membersById: ReadonlyMap<string | null | undefined, BotProfile>;
  pending: boolean;
  writeAllowed: boolean;
  queuedRetries: ReadonlySet<string>;
  onRetry: (run: BotTaskRun, assigneeId: string) => void;
}

function RunDetails({ runs, currentMembers, membersById, pending, writeAllowed, queuedRetries, onRetry, compact, original }: RunDetailsProps) {
  const [reassign, setReassign] = useState<{ runId: string; memberId: string }>();
  if (!runs.length) return <p className="bot-task-note">暂无可确认的运行回执</p>;
  return (
    <ul className="bot-task-runs" aria-label="成员运行记录">
      {runs.map(run => {
        const member = membersById.get(run.botId);
        const sameMember = currentMembers.some(profile => profile.id === run.botId);
        const retryQueued = queuedRetries.has(run.id);
        const canRetry = writeAllowed && run.retryable && !run.submissionUncertain && !retryQueued;
        const alternativeMembers = currentMembers.filter(profile => profile.id && profile.id !== run.botId);
        const target = reassign?.runId === run.id ? reassign.memberId : undefined;
        return (
          <li className="bot-task-run" key={run.id}>
            {!compact && <div className="bot-task-run-person">
              <span>{member && <BotAvatar name={member.avatar} size={23} />}<strong>{member?.name ?? run.botName}</strong></span>
              <StatusText status={run.status} />
            </div>}
            <dl className="bot-task-dl">
              <dt>耗时</dt><dd>{formatBotTaskElapsed(run.elapsedMs)}</dd>
              {run.startedAt != null && <><dt>开始</dt><dd>{dateFormat.format(run.startedAt)}</dd></>}
              {run.finishedAt != null && <><dt>结束</dt><dd>{dateFormat.format(run.finishedAt)}</dd></>}
              <dt>Token</dt>
              <dd>{run.usage ? `输入 ${formatBotTaskTokens(run.usage.inputTokens)} · 输出 ${formatBotTaskTokens(run.usage.outputTokens)}` : formatBotTaskTokens(null)}</dd>
              {run.error && <><dt>结果</dt><dd className="bot-task-run-error">{run.error}</dd></>}
              {run.artifacts.length > 0 && <><dt>产物</dt><dd>
                <ul className="bot-task-artifacts">{run.artifacts.map((path, index) => <li key={`${path}-${index}`}>{path}</li>)}</ul>
              </dd></>}
            </dl>
            {run.submissionUncertain && <p className="bot-task-note">提交状态待核实，暂不能重试。</p>}
            {retryQueued && <p className="bot-task-note">重试已进入队列。</p>}
            {(canRetry || original) && <div className="bot-task-actions bot-task-run-buttons">
              {canRetry && sameMember && <button type="button" className="bot-task-button bot-task-primary" disabled={pending}
                onClick={() => onRetry(run, run.botId)}>重试</button>}
              {original && <button type="button" className="bot-task-button" onClick={original}>原消息</button>}
              {canRetry && alternativeMembers.length > 0 && <button type="button" className="bot-task-button" disabled={pending}
                onClick={() => setReassign(target ? undefined : { runId: run.id, memberId: alternativeMembers[0].id! })}>{target ? "取消改派" : "改派"}</button>}
            </div>}
            {canRetry && target && <div className="bot-task-reassign">
              <label>接手成员<select value={target} disabled={pending} onChange={event => setReassign({ runId: run.id, memberId: event.target.value })}>
                {alternativeMembers.map(profile => <option value={profile.id!} key={profile.id}>{profile.name}</option>)}
              </select></label>
              <button type="button" className="bot-task-button" disabled={pending || !alternativeMembers.some(member => member.id === target)}
                onClick={() => onRetry(run, target)}>改派并重试</button>
            </div>}
          </li>
        );
      })}
    </ul>
  );
}

function TaskEditor({ draft, tasks, currentMembers, pending, onChange, onSubmit, onCancel }: {
  draft: BotGroupTaskInput;
  tasks: BotGroupTaskView[];
  currentMembers: BotProfile[];
  pending: boolean;
  onChange: (draft: BotGroupTaskInput) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
}) {
  const eligible = tasks.filter(task => task.id !== draft.id);
  const retiredOwner = draft.assigneeId && !currentMembers.some(member => member.id === draft.assigneeId);
  return (
    <form className="bot-task-editor" onSubmit={onSubmit}>
      <h4>{draft.expectedRevision ? "编辑任务" : draft.messageId ? "加入共享清单" : "添加共享任务"}</h4>
      <fieldset disabled={pending}>
        <label>标题<input value={draft.title} onChange={event => onChange({ ...draft, title: event.target.value })}
          required autoFocus placeholder="例如 核对发布版本" /></label>
        <label>说明<textarea value={draft.description} onChange={event => onChange({ ...draft, description: event.target.value })}
          rows={3} placeholder="待办内容或验收条件" /></label>
        <label>负责人<select value={draft.assigneeId ?? ""} onChange={event => onChange({ ...draft, assigneeId: event.target.value || null })}>
          <option value="">未分配</option>
          {retiredOwner && <option value={draft.assigneeId!}>已离群</option>}
          {currentMembers.map(member => <option value={member.id!} key={member.id}>{member.name}</option>)}
        </select></label>
        {draft.messageId ? <p className="bot-task-note">进度随原消息的执行回执更新。</p> : (
          <label>状态<select value={draft.manualStatus} onChange={event => onChange({ ...draft, manualStatus: event.target.value as BotGroupTaskInput["manualStatus"] })}>
            <option value="open">待开始</option><option value="in_progress">进行中</option><option value="completed">已完成</option>
          </select></label>
        )}
        {eligible.length > 0 && <fieldset className="bot-task-prereqs">
          <legend>前置任务</legend>
          <div className="bot-task-prereq-list">{eligible.map(task => (
            <label key={task.id}><input type="checkbox" checked={draft.dependsOn.includes(task.id)}
              onChange={event => onChange({ ...draft, dependsOn: event.target.checked
                ? [...draft.dependsOn, task.id] : draft.dependsOn.filter(id => id !== task.id) })} />
              <span>{task.title}</span><StatusText status={task.status} />
            </label>
          ))}</div>
        </fieldset>}
        <div className="bot-task-actions">
          <button type="submit" className="bot-task-button bot-task-primary">{pending ? "正在保存…" : "保存任务"}</button>
          <button type="button" className="bot-task-button" onClick={onCancel}>取消</button>
        </div>
      </fieldset>
    </form>
  );
}
