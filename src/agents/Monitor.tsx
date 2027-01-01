import {
  createContext,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Heartbeat,
  ArrowDown,
  Clock,
  Pulse,
  CaretDown,
  CheckCircle,
  WarningCircle,
} from "@phosphor-icons/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Sheet } from "./projects/Theme";
import { taskDisplay } from "./projects/taskOutputs";
import { MarkdownBody as Markdown } from "../components/MarkdownBody";
import {
  buildRecoveryGuidance,
  defaults,
  loadMonitor,
  monitorKey,
  progressText,
  pulse,
  validMonitor,
  projectPreview,
  type Frame,
  type MonitorOptions,
} from "./monitorState";
import "./monitor.css";

const MarkdownBody = memo(Markdown);
const MonitorContext = createContext({
  options: defaults,
  configure: () => {},
  close: () => {},
  editing: false,
  apply: async (_v: MonitorOptions) => {},
});
const sendOptions = async ({ interval, stream, report }: MonitorOptions) => {
  if (isTauri())
    await invoke("monitor_config", { interval, stream, report: report ?? 180 });
};
const sourcePathLine = /^\s*(?:#{1,6}\s*)?(?:[\w.@~-]+[\\/])+[\w.@~-]+\.(?:html?|css|js|jsx|ts|tsx|json|py|rs|md|mjs|cjs)\s*$/i;
function publicFramePreview(value: string) {
  const structured = projectPreview(value);
  if (structured !== value) return structured;
  const lines = value
    .replace(/```[\s\S]*?```/g, "")
    .split("\n")
    .filter((line) => !sourcePathLine.test(line))
    .map((line) => line.trim())
    .filter(Boolean);
  const withoutCode = [...new Set(lines)].join("\n");
  return withoutCode || "执行成员正在整理公开摘要…";
}
function cleanPublicProgress(value: string) {
  const normalized = value
    .replace(/\r/g, "")
    .replace(/\*{3,}|_{3,}/g, "\n")
    .replace(/\*{2}|_{2}/g, "")
    .trim();
  const parts = normalized
    .split(/\n+|(?<=[。！？.!?])\s+(?=[A-Z\u4e00-\u9fff])/u)
    .map((part) => part.trim())
    .filter(Boolean);
  return [...new Set(parts)].join("\n\n");
}
export function MonitorProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState(loadMonitor);
  const [editing, edit] = useState(false);
  const [issue, warn] = useState("");
  useEffect(() => {
    if (
      options.interval !== defaults.interval ||
      options.stream !== defaults.stream ||
      (options.report ?? 180) !== (defaults.report ?? 180)
    )
      void sendOptions(options).catch(() =>
        warn("心跳设置同步失败，请重新保存"),
      );
  }, []);
  async function apply(next: MonitorOptions) {
    if (!validMonitor(next)) throw Error("请按范围填写整数秒数");
    await sendOptions(next);
    setOptions(next);
    warn("");
    try {
      localStorage.setItem(monitorKey, JSON.stringify(next));
    } catch {
      throw Error("本次已生效，本机存储已满，无法记住设置。");
    }
    edit(false);
  }
  return (
    <MonitorContext.Provider
      value={{
        options,
        apply,
        editing,
        configure: () => edit(true),
        close: () => edit(false),
      }}
    >
      {children}
      {issue && (
        <button className="monitor-alert" onClick={() => edit(true)}>
          {issue}
        </button>
      )}
    </MonitorContext.Provider>
  );
}
export function useMonitorSettings() {
  const { configure, options } = useContext(MonitorContext);
  return { configure, options };
}
export function MonitorButton({ compact = false }: { compact?: boolean }) {
  const { options, configure } = useContext(MonitorContext);
  return (
    <button
      className={"monitor-trigger" + (compact ? " compact" : "")}
      onClick={configure}
      title="心跳与输出设置"
    >
      <Heartbeat size={compact ? 16 : 18} />
      {compact ? (
        "心跳 " + options.interval + " 秒"
      ) : (
        <>
          心跳与输出 <span>{options.interval} 秒</span>
        </>
      )}
    </button>
  );
}
export function MonitorSettings() {
  const { editing, options } = useContext(MonitorContext);
  return editing ? <Settings initial={options} /> : null;
}
function Settings({ initial }: { initial: MonitorOptions }) {
  const { apply, close } = useContext(MonitorContext);
  const [interval, check] = useState(String(initial.interval));
  const [remind, setRemind] = useState(String(initial.remind));
  const [stream, setStream] = useState(initial.stream);
  const [reportInterval, setReportInterval] = useState(
    String(initial.report ?? 180),
  );
  const [error, report] = useState("");
  const [saving, save] = useState(false);
  const next = {
    interval: Number(interval),
    remind: Number(remind),
    stream,
    report: Number(reportInterval),
  };
  const valid =
    interval !== "" && remind !== "" && reportInterval !== "" && validMonitor(next);
  function reset() {
    check(String(defaults.interval));
    setRemind(String(defaults.remind));
    setStream(defaults.stream);
    setReportInterval(String(defaults.report ?? 180));
    report("");
  }
  return (
    <Sheet
      title="心跳与输出"
      hint="适用于这台设备上的所有会话和项目。"
      onClose={close}
      footer={
        <>
          <button className="monitor-reset" onClick={reset}>
            恢复默认
          </button>
          <button className="soft" onClick={close}>
            取消
          </button>
          <button
            className="strong"
            disabled={!valid || saving}
            onClick={async () => {
              save(true);
              try {
                await apply(next);
              } catch (e) {
                report(String(e));
              } finally {
                save(false);
              }
            }}
          >
            保存设置
          </button>
        </>
      }
    >
      <div className="monitor-options">
        <div className="monitor-advice">
          <Heartbeat size={21} />
          <div>
            <strong>持续等待，直到完成或手动停止</strong>
            <p>
              心跳检查本机进程或请求状态。即使没有新输出，也不会按时间结束任务或重新发送消息。
            </p>
          </div>
        </div>
        <label>
          <div>
            <strong>心跳检查间隔</strong>
            <p>1–300 秒，保存后对运行中的任务生效。</p>
          </div>
          <span>
            <input
              aria-label="心跳检查间隔"
              type="number"
              step={1}
              min={1}
              max={300}
              value={interval}
              onChange={(e) => check(e.target.value)}
            />{" "}
            秒
          </span>
        </label>
        <label>
          <div>
            <strong>成员主动汇报间隔</strong>
            <p>
              默认 180 秒检查待复核事件。只有明确阻塞才会请求主控，阶段空闲时可提前处理。填 0 关闭主动复核，保留本机心跳和正式审查。
            </p>
          </div>
          <span>
            <input
              aria-label="成员主动汇报间隔"
              type="number"
              step={1}
              min={0}
              max={1800}
              value={reportInterval}
              onChange={(e) => setReportInterval(e.target.value)}
            />{" "}
            秒
          </span>
        </label>
        <label>
          <div>
            <strong>无新输出提醒</strong>
            <p>0–86400 秒。填 0 可关闭提醒，心跳仍会运行。</p>
          </div>
          <span>
            <input
              aria-label="无新输出提醒"
              type="number"
              step={1}
              min={0}
              max={86400}
              value={remind}
              onChange={(e) => setRemind(e.target.value)}
            />{" "}
            秒
          </span>
        </label>
        <label>
          <div>
            <strong>直连 API 请求流式输出</strong>
            <p>
              下次直连请求生效。若网关只支持整段答复，请关闭此项。CLI
              按客户端能力显示输出。
            </p>
          </div>
          <input
            aria-label="直连 API 请求流式输出"
            type="checkbox"
            checked={stream}
            onChange={(e) => setStream(e.target.checked)}
          />
        </label>
        <p>
          展开任务可查看公开摘要、执行步骤与正文。生成中正常退出时，已收到的公开片段会保存在本机，重启后可查看。最终结果以任务校验为准。
        </p>
        {(!valid || error) && (
          <p role="alert">{!valid ? "请按范围填写整数秒数。" : error}</p>
        )}
      </div>
    </Sheet>
  );
}

// One poll per open run, one subscription per visible consumer. Keep the
// latest bounded frame for every slot even while its card is folded.
function createSlot() {
  let frame: Frame | undefined;
  const listeners = new Set<() => void>();
  return {
    get: () => frame,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    publish(next: Frame) {
      if (frame && frame.revision === next.revision && frame.started === next.started) return;
      frame = { ...next };
      listeners.forEach(notify => notify());
    },
  };
}
export type FrameSlot = ReturnType<typeof createSlot>;

export function useFrame(slot: FrameSlot) {
  return useSyncExternalStore(slot.subscribe, slot.get);
}

export function useFrameSource(id: string, running: boolean, chat = false) {
  const slot = useMemo(() => {
    const slots = new Map<number, FrameSlot>();
    return (index: number) => {
      let entry = slots.get(index);
      if (!entry) {
        entry = createSlot();
        slots.set(index, entry);
      }
      return entry;
    };
  }, [id, chat]);
  useEffect(() => {
    if (!id || !isTauri()) return;
    let stopped = false,
      timer = 0,
      receivedPush = false,
      unlisten: (() => void) | undefined;
    const known: number[] = [];
    const applyFrame = (frame: Frame | null | undefined) => {
      if (!frame) return;
      while (known.length <= frame.slot) known.push(0);
      known[frame.slot] = Math.max(known[frame.slot], frame.revision);
      slot(frame.slot).publish(frame);
    };
    const poll = async () => {
      try {
        const changes = chat
          ? [
              await invoke<Frame | null>("route_live", {
                id,
                known: known[0] || 0,
              }),
            ]
          : await invoke<Frame[]>("flow_live", { id, known });
        if (stopped) return;
        for (const frame of changes ?? []) applyFrame(frame);
      } catch {
        /* Preview availability is independent of workflow authorization. */
      }
      if (!stopped && running)
        timer = window.setTimeout(poll, receivedPush ? 2500 : 350);
    };
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ id: string; chat: boolean; frame: Frame }>("agentschat:live", (event) => {
          if (stopped || event.payload?.id !== id || Boolean(event.payload.chat) !== chat) return;
          receivedPush = true;
          applyFrame(event.payload.frame);
        }),
      )
      .then((fn) => {
        if (stopped) fn();
        else unlisten = fn;
      })
      .catch(() => {
        /* Mocked environments may omit Tauri event internals. */
      });
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      unlisten?.();
    };
  }, [id, running, chat, slot]);
  return slot;
}

// Time is a display concern. Only active timers and heartbeat labels subscribe.
const clocks = new Set<() => void>();
let tick = Date.now();
let interval: number;
function notifyClocks() {
  tick = Date.now();
  clocks.forEach(notify => notify());
}
function subscribeClock(notify: () => void) {
  if (!clocks.size) {
    tick = Date.now();
    interval = window.setInterval(notifyClocks, 1000);
  }
  clocks.add(notify);
  return () => {
    clocks.delete(notify);
    if (!clocks.size) clearInterval(interval);
  };
}
const getTime = () => tick;
const paused = () => 0;
const unsubscribeOnly = () => () => {};
export function useDisplayTime(active: boolean) {
  return useSyncExternalStore(active ? subscribeClock : unsubscribeOnly, active ? getTime : paused) || Date.now();
}
const time = (at: number) =>
  new Date(at).toLocaleTimeString("zh-CN", { hour12: false });
export function OutputHint({ frame, now }: { frame?: Frame; now: number }) {
  const { options } = useContext(MonitorContext);
  if (!frame || frame.mode === "finished") return null;
  const status = pulse(frame, now, options);
  return (
    <span
      className={
        "output-hint" + (status.remind || status.lagging ? " quiet" : "")
      }
    >
      {" · "}
      {status.lagging
        ? "心跳待确认"
        : frame.progress
          ? status.remind
            ? progressText(frame) + " · " + status.quiet + " 秒无新活动"
            : progressText(frame)
          : status.remind
            ? status.quiet + " 秒无新输出"
            : frame.chars
              ? frame.chars + " 字"
              : "等待正文"}
    </span>
  );
}

export function splitMarkdownBlocks(body: string): string[] {
  if (!body || body.length < 600) return [body];
  const lines = body.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;
  let fenceChar = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence[1][0];
      } else if (fence[1][0] === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
    }
    if (!inFence && line.trim() === "" && current.length > 0) {
      current.push(line);
      blocks.push(current.join("\n"));
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) blocks.push(current.join("\n"));
  return blocks.length ? blocks : [body];
}

const STREAM_MD_COMPONENTS = {
  img: () => null,
};

const MemoMarkdownBlock = memo(function MemoMarkdownBlock({ text }: { text: string }) {
  return <MarkdownBody components={STREAM_MD_COMPONENTS}>{text}</MarkdownBody>;
});

export type ReadingPosition = { current: number | null };

export const OutputBody = memo(function OutputBody({ body, reading }: { body: string; reading?: ReadingPosition }) {
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(() => reading?.current == null);
  const blocks = useMemo(() => splitMarkdownBlocks(body), [body]);
  // A status update can briefly replace the live card with its saved result.
  // Restore only on handoff. Never force a position on each text update.
  useLayoutEffect(() => {
    if (!reading) return;
    setFollow(reading.current == null);
    if (reading.current != null && box.current) box.current.scrollTop = reading.current;
  }, [reading]);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || !follow) return;
    const end = () => {
      element.scrollTop = element.scrollHeight;
    };
    end();
    const parent = element.closest("details");
    parent?.addEventListener("toggle", end);
    return () => parent?.removeEventListener("toggle", end);
  }, [body, follow]);
  return (
    <div className="live-content">
      <div
        className="live-content-body rendered-markdown"
        ref={box}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (!el.clientHeight) return;
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          if (reading) reading.current = atEnd ? null : el.scrollTop;
          setFollow(atEnd);
        }}
      >
        {blocks.map((block, index) => (
          <MemoMarkdownBlock key={index} text={block} />
        ))}
      </div>
      {!follow && (
        <button className="follow" onClick={() => {
          if (reading) reading.current = null;
          setFollow(true);
        }}>
          <ArrowDown /> 回到最新
        </button>
      )}
    </div>
  );
});

type RecoveryInput = Parameters<typeof buildRecoveryGuidance>[0];
type RecoveryResult = ReturnType<typeof buildRecoveryGuidance>;
const recoveryStepHint = /超时|timeout|中断|取消|失败|限流|429|额度|回执|写盘/i;
const settledOutcomes = new Set(["done", "finished", "ok", "completed", "passed"]);

export function TaskOutput({
  frame,
  now,
  chat = false,
  outcome,
  publicOnly = false,
  result = "",
  records,
  reading,
  recovery,
  onRecoveryAction,
}: {
  frame: Frame;
  now: number;
  chat?: boolean;
  outcome?: string;
  publicOnly?: boolean;
  result?: string;
  records?: ReactNode;
  reading?: ReadingPosition;
  recovery?: RecoveryInput;
  onRecoveryAction?: (guidance: RecoveryResult) => void;
}) {
  const { options, configure } = useContext(MonitorContext);
  // The last frame can outlive the host. Keep its text and log visible, but
  // never give an interrupted preview a heartbeat or treat it as a result.
  const interrupted = outcome === "interrupted" || (outcome === "cancelled" && frame.mode !== "finished");
  const { active, lagging, quiet, remind, label } = interrupted
    ? { active: false, lagging: false, quiet: 0, remind: false, label: "" }
    : pulse(frame, now, options);
  const incomplete =
    !active &&
    !!outcome &&
    ["failed", "cancelled", "interrupted", "rejected", "unverified"].includes(outcome);
  const findings = !active && outcome === "findings";
  const normalizedOutcome = outcome ? outcome.trim().toLowerCase() : "";
  const needsRecovery =
    !!recovery ||
    interrupted ||
    incomplete ||
    findings ||
    lagging ||
    remind ||
    (!active && !!normalizedOutcome && !settledOutcomes.has(normalizedOutcome));
  const guidance = useMemo(() => {
    if (!needsRecovery) return null;
    const baseChars = result ? result.length : frame.chars ?? 0;
    const lastStep = frame.steps?.[frame.steps.length - 1]?.[1] || "";
    const derivedStatus = interrupted
      ? outcome === "cancelled"
        ? "cancelled"
        : "interrupted"
      : active && (lagging || remind)
        ? "running"
        : outcome === "findings"
          ? "needsAction"
          : outcome === "unverified"
            ? "incomplete"
            : outcome === "rejected"
              ? "failed"
              : outcome;
    const derivedReason =
      outcome === "findings"
        ? "审查发现待处理问题"
        : outcome === "unverified"
          ? "输出尚未通过校验"
          : outcome === "rejected"
            ? "输出未通过验收，未被采纳"
            : recoveryStepHint.test(lastStep)
              ? lastStep
              : "";
    return buildRecoveryGuidance({
      ...(derivedStatus ? { status: derivedStatus } : {}),
      ...(derivedReason ? { reason: derivedReason } : {}),
      ...(interrupted ? { interruptedChars: frame.chars ?? 0 } : {}),
      ...(recovery?.chars == null && recovery?.interruptedChars == null
        ? { chars: baseChars }
        : {}),
      quietSeconds: quiet,
      lagging,
      remind,
      clipped: Boolean(frame.clipped),
      ...(frame.mode ? { mode: frame.mode } : {}),
      ...(recovery ?? {}),
    });
  }, [
    needsRecovery,
    result,
    frame.chars,
    frame.steps,
    frame.clipped,
    frame.mode,
    interrupted,
    outcome,
    active,
    lagging,
    remind,
    quiet,
    recovery,
  ]);
  const needsAttention =
    remind || lagging || incomplete || findings || (!!guidance && guidance.level !== "info");
  const heading = interrupted
    ? "停止前的输出 · 未确认"
    : active
      ? "实时输出"
      : incomplete
        ? "未采纳的输出"
        : findings
          ? "存在待处理问题"
          : "本次输出";
  const [log, showLog] = useState(false);
  const preview = useMemo(() => {
    if (publicOnly) {
      // The public summary is rendered above. Keep the body for actual model
      // text only, so an empty body does not repeat the final progress event.
      return frame.text ? publicFramePreview(frame.text) : "";
    }
    return !frame.text || chat ? frame.text : projectPreview(frame.text);
  }, [frame.text, chat, publicOnly]);
  const { body, alternate } = useMemo(() => taskDisplay(preview, result, frame.clipped),
    [preview, result, frame.clipped]);
  const progress = useMemo(() => {
    if (!frame.summary) return "";
    const summary = cleanPublicProgress(frame.summary);
    if (publicOnly && [result, body].some(text => text && text.trim() === frame.summary.trim())) return "";
    return summary;
  }, [frame.summary, publicOnly, result, body]);
  return (
    <section
      className="task-live"
      aria-label={heading}
      data-mode={interrupted ? "interrupted" : frame.mode}
      data-quiet={needsAttention}
    >
      <div className="live-head">
        <strong>
          {active ? (
            <Pulse size={17} />
          ) : incomplete || findings || (!!guidance && guidance.level !== "info") ? (
            <WarningCircle size={16} />
          ) : (
            <CheckCircle size={16} />
          )}{" "}
          {heading}
        </strong>
        {frame.round > 1 && <span>第 {frame.round} 次{frame.progress ? "处理" : "请求"}</span>}
        {!interrupted && <span>{active ? label : frame.steps[frame.steps.length - 1]?.[1]}</span>}
        {active && !frame.progress?.settled && (
          <button
            onClick={configure}
            title={
              "心跳间隔 " +
              options.interval +
              " 秒，已检查 " +
              frame.checks +
              " 次"
            }
          >
            <Heartbeat size={15} />{" "}
            {frame.checked ? "心跳 " + time(frame.checked) : "等待心跳"}
          </button>
        )}
        {!active && <span>{result ? result.length : frame.chars} 字</span>}
      </div>
      {(remind || lagging) && (
        <p className="live-warning" role="status">
          <WarningCircle size={16} />
          {lagging
            ? "尚未收到新的心跳，正在查询本机状态。"
            : quiet + (frame.progress ? " 秒没有新活动。" : " 秒没有新输出。") + "可继续等待或手动停止。"}
        </p>
      )}
      {guidance && (
        <div
          className="ux-recovery-card"
          data-level={guidance.level}
          role={guidance.level === "error" ? "alert" : "status"}
        >
          <div className="ux-recovery-head">
            <strong className="ux-recovery-headline">
              {guidance.level === "info" ? (
                <CheckCircle size={16} aria-hidden="true" />
              ) : (
                <WarningCircle size={16} aria-hidden="true" />
              )}
              <span>{guidance.headline}</span>
            </strong>
            <span className="ux-recovery-level">
              {guidance.level === "error"
                ? "异常"
                : guidance.level === "warning"
                  ? "注意"
                  : "提示"}
            </span>
          </div>
          {guidance.detail && (
            <p className="ux-recovery-detail">{guidance.detail}</p>
          )}
          <button
            type="button"
            className="ux-recovery-action"
            onClick={() => {
              if (onRecoveryAction) {
                onRecoveryAction(guidance);
                return;
              }
              showLog(true);
            }}
          >
            {guidance.actionLabel}
          </button>
        </div>
      )}
      {!!progress && (
        <div className="live-abstract">
          <b>公开摘要</b>
          <MarkdownBody className="rendered-markdown">
            {progress}
          </MarkdownBody>
        </div>
      )}
      {body ? (
        <OutputBody body={body} reading={reading} />
      ) : (
        active && frame.progress ? (
          <div className="live-segment" role="status" aria-atomic="true">
            <strong>{progressText(frame)}</strong>
            <span>{frame.progress.settled
              ? "本次请求已结束，派发下一次请求时继续检测心跳。"
              : "核对完成后显示答复。心跳仅反映本机状态。"}</span>
          </div>
        ) : active && (
          <p className="live-empty">
            {frame.mode === "cli"
              ? "等待客户端返回正文。部分 CLI 在整段生成后才提供文字。"
              : "等待模型返回正文。请求尚未结束，服务端进度暂时未知。"}
          </p>
        )
      )}
      <div className="live-foot">
        <button aria-expanded={log} onClick={() => showLog(!log)}>
          <Clock size={14} /> 执行记录 <CaretDown size={12} />
        </button>
        {active && (
          <span>
            {frame.progress ? (frame.progress.settled ? "本包已核对" : "分段处理中") : frame.chars + " 字"}
            {frame.outputAt
              ? " · 最近输出 " + time(frame.outputAt)
              : frame.activity
                ? " · 最近活动 " + time(frame.activity)
                : ""}
          </span>
        )}
        {frame.clipped && !result && <span>仅显示节选</span>}
        {result && <button type="button" className="copy-task-result"
          onClick={() => void navigator.clipboard?.writeText(result)}>复制原文</button>}
        {active && !!body && !chat && <span>待校验</span>}
      </div>
      {log && <div className="task-execution-log">
        <ol>
          {frame.steps.map(([t, step], index) => (
            <li key={index}>
              <time>{time(t)}</time>
              {step}
            </li>
          ))}
        </ol>
        {alternate && <details className="request-preview">
          <summary>查看本次请求输出{frame.clipped ? "（仅显示节选）" : ""}</summary>
          <OutputBody body={alternate} />
        </details>}
        {records}
      </div>}
    </section>
  );
}
export function ChatMonitor({ id, status }: { id: string; status: string }) {
  const slot = useFrameSource(id, true, true);
  const frame = useFrame(slot(0));
  const wrapper = useRef<HTMLDivElement>(null);
  // The live block grows after the chat's initial scroll. Follow only while
  // the reader stays at the latest message, so scrolling up still works.
  useLayoutEffect(() => {
    const el = wrapper.current;
    const feed = el?.parentElement;
    if (!el || !feed) return;
    let following = true;
    const onScroll = () => {
      following = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 32;
    };
    const observer = new ResizeObserver(() => {
      if (following) feed.scrollTop = feed.scrollHeight;
    });
    observer.observe(el);
    feed.addEventListener("scroll", onScroll);
    return () => {
      observer.disconnect();
      feed.removeEventListener("scroll", onScroll);
    };
  }, []);
  const now = useDisplayTime(!!frame && frame.mode !== "finished");
  return (
    <div className="chat-monitor" ref={wrapper}>
      <p className="wait">{status}…</p>
      {frame && <TaskOutput frame={frame} now={now} chat />}
    </div>
  );
}
