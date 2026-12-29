import {
  createContext,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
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
import { MarkdownBody } from "../components/MarkdownBody";
import {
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
  const withoutCode = value
    .replace(/```[\s\S]*?```/g, "")
    .split("\n")
    .filter((line) => !sourcePathLine.test(line))
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line, index, all) => all.indexOf(line) === index)
    .join("\n");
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
  return parts.filter((part, index) => parts.indexOf(part) === index).join("\n\n");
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
          展开任务可查看公开摘要、执行步骤与正文。实时预览只在本次运行中保留，最终结果以任务校验为准。
        </p>
        {(!valid || error) && (
          <p role="alert">{!valid ? "请按范围填写整数秒数。" : error}</p>
        )}
      </div>
    </Sheet>
  );
}

// Poll only the active conversation. Reopening a card or switching rooms
// gets the latest bounded preview, including updates missed while away.
export function useFrames(id: string, running: boolean, chat = false) {
  const [data, update] = useState<{ id: string; frames: Frame[] }>({
    id: "",
    frames: [],
  });
  useEffect(() => {
    if (!id || !isTauri()) return;
    let stopped = false,
      timer = 0;
    const known: number[] = [];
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
        if (changes?.some(Boolean)) {
          for (const f of changes)
            if (f) {
              while (known.length <= f.slot) known.push(0);
              known[f.slot] = f.revision;
            }
          update((old) => {
            const frames = old.id === id ? old.frames.slice() : [];
            for (const f of changes) if (f) frames[f.slot] = f;
            return { id, frames };
          });
        }
      } catch {
        /* Preview availability is independent of workflow authorization. */
      }
      if (!stopped && running) timer = window.setTimeout(poll, 350);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, running, chat]);
  return data.id === id ? data.frames : [];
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
          ? progressText(frame)
          : status.remind
            ? status.quiet + " 秒无新输出"
            : frame.chars
              ? frame.chars + " 字"
              : "等待正文"}
    </span>
  );
}

export const OutputBody = memo(function OutputBody({ body }: { body: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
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
          if (el.clientHeight)
            setFollow(
              el.scrollHeight - el.scrollTop - el.clientHeight < 24,
            );
        }}
      >
        <MarkdownBody
          components={{
            img: () => null,
            a: ({ children }) => <span>{children}</span>,
          }}
        >
          {body}
        </MarkdownBody>
      </div>
      {!follow && (
        <button className="follow" onClick={() => setFollow(true)}>
          <ArrowDown /> 回到最新
        </button>
      )}
    </div>
  );
});

export function TaskOutput({
  frame,
  now,
  chat = false,
  outcome,
  publicOnly = false,
  result = "",
  records,
}: {
  frame: Frame;
  now: number;
  chat?: boolean;
  outcome?: string;
  publicOnly?: boolean;
  result?: string;
  records?: ReactNode;
}) {
  const { options, configure } = useContext(MonitorContext);
  const { active, lagging, quiet, remind, label } = pulse(frame, now, options);
  const incomplete =
    !active &&
    !!outcome &&
    ["failed", "cancelled", "rejected", "unverified"].includes(outcome);
  const findings = !active && outcome === "findings";
  const heading = active
    ? "实时输出"
    : incomplete
      ? "未采纳的输出"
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
      data-mode={frame.mode}
      data-quiet={remind || lagging || incomplete || findings}
    >
      <div className="live-head">
        <strong>
          {active ? (
            <Pulse size={17} />
          ) : incomplete || findings ? (
            <WarningCircle size={16} />
          ) : (
            <CheckCircle size={16} />
          )}{" "}
          {heading}
        </strong>
        {frame.round > 1 && <span>第 {frame.round} 次{frame.progress ? "处理" : "请求"}</span>}
        <span>{active ? label : frame.steps[frame.steps.length - 1]?.[1]}</span>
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
      {!!progress && (
        <div className="live-abstract">
          <b>公开摘要</b>
          <MarkdownBody className="rendered-markdown">
            {progress}
          </MarkdownBody>
        </div>
      )}
      {body ? (
        <OutputBody body={body} />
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
  const frames = useFrames(id, true, true);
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
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="chat-monitor" ref={wrapper}>
      <p className="wait">{status}…</p>
      {frames[0] && <TaskOutput frame={frames[0]} now={now} chat />}
    </div>
  );
}
