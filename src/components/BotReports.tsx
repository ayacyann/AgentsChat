import { useEffect, useRef, useState } from "react";
import { CalendarDots, FileText } from "@phosphor-icons/react";
import {
  applyBotReport,
  BOT_REPORT_KINDS,
  botReportSettingsDraft,
  botReportStateLabel,
  botReportTarget,
  botReportsClient,
  mergeBotReports,
  parseBotReportSettings,
  type BotReport,
  type BotReportCount,
  type BotReportEntry,
  type BotReportList,
  type BotReportSettings,
  type BotReportSettingsDraft,
  type BotReportTarget,
} from "../botReports";
import "../styles/bot-reports.css";

const EMPTY_HISTORY: BotReportList = { reports: [], unreadCount: 0, hasMore: false };
const localTime = (at: number) => new Date(at).toLocaleString();

function ReportEntry({ entry, onOpen }: { entry: BotReportEntry; onOpen: (target: BotReportTarget) => void }) {
  const target = botReportTarget(entry);
  return (
    <li className="bot-report-entry">
      <div>
        <strong>{entry.title}</strong>
        <div className="bot-report-meta">
          <span>{entry.scopeName}</span>
          <span>{botReportStateLabel(entry.state)}</span>
          {entry.count !== undefined && <span>{entry.count} 次{entry.inWindowCount !== undefined && ` · 本期 ${entry.inWindowCount} 次`}</span>}
          {entry.count === undefined && !entry.newInWindow && <span>当前状态 · 未计入本期</span>}
          {entry.at !== undefined && <time dateTime={new Date(entry.at).toISOString()}>{localTime(entry.at)}</time>}
        </div>
      </div>
      {target && <button type="button" className="btn secondary" onClick={() => onOpen(target)}>
        {{ message: "原消息", groupTask: "查看任务", routine: "核对计划", github: "查看审批" }[target.kind]}
      </button>}
    </li>
  );
}

function ReportSection({ count, entries, onOpen }: {
  count: BotReportCount;
  entries: BotReportEntry[];
  onOpen: (target: BotReportTarget) => void;
}) {
  const shown = entries.reduce((total, entry) => total + (entry.count ?? 1), 0);
  return (
    <section className="bot-report-section" aria-label={BOT_REPORT_KINDS[count.kind]}>
      <h4>{BOT_REPORT_KINDS[count.kind]} <span>{count.total}</span></h4>
      <ul>{entries.map(entry => <ReportEntry key={entry.id} entry={entry} onOpen={onOpen} />)}</ul>
      {count.total > shown && <p className="bot-muted">摘要含近期 {entries.length} 条来源记录。总数包括未显示的记录。</p>}
    </section>
  );
}

export function BotReports({ active, onOpen, onRefresh }: {
  active: boolean;
  onOpen: (target: BotReportTarget) => void;
  onRefresh: () => void;
}) {
  const [history, setHistory] = useState(EMPTY_HISTORY);
  const [selectedDate, setSelectedDate] = useState<string>();
  const [settings, setSettings] = useState<BotReportSettings>();
  const [draft, setDraft] = useState<BotReportSettingsDraft>();
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState<"save" | "generate" | "read">();
  const [historyError, setHistoryError] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const historyRequest = useRef(0);
  const settingsRequest = useRef(0);
  const activeVisit = useRef(0);
  const locked = useRef(false);
  const selected = history.reports.find(report => report.date === selectedDate) ?? history.reports[0];
  const form = draft ?? (settings ? botReportSettingsDraft(settings) : undefined);
  const parsed = form ? parseBotReportSettings(form) : undefined;
  const dirty = parsed && settings && (
    parsed.enabled !== settings.enabled || parsed.hour !== settings.hour || parsed.minute !== settings.minute
  );

  const readHistory = async (before?: string) => {
    const id = ++historyRequest.current;
    setReading(true);
    setHistoryError("");
    try {
      const result = await botReportsClient.list(before);
      if (id !== historyRequest.current) return;
      setHistory(current => {
        const reports = mergeBotReports(current.reports, result.reports);
        const preservesOlderPage = !before && current.reports.length > result.reports.length;
        return { ...result, reports, hasMore: preservesOlderPage ? current.hasMore : result.hasMore };
      });
    } catch (reason) {
      if (id === historyRequest.current) setHistoryError(String(reason));
    } finally {
      if (id === historyRequest.current) setReading(false);
    }
  };

  const readSettings = async () => {
    const id = ++settingsRequest.current;
    setSettingsError("");
    try {
      const result = await botReportsClient.settings();
      if (id === settingsRequest.current) setSettings(result);
    } catch (reason) {
      if (id === settingsRequest.current) setSettingsError(String(reason));
    }
  };

  useEffect(() => {
    if (!active) return;
    void readHistory();
    void readSettings();
    return () => {
      ++historyRequest.current;
      ++settingsRequest.current;
      ++activeVisit.current;
    };
  }, [active]);

  const execute = async (
    action: "save" | "generate" | "read",
    work: (isCurrent: () => boolean) => Promise<void>,
  ) => {
    if (!active || locked.current) return;
    locked.current = true;
    const visit = activeVisit.current;
    const isCurrent = () => visit === activeVisit.current;
    setBusy(action);
    setActionError("");
    setNotice("");
    if (action !== "save") {
      ++historyRequest.current;
      setReading(false);
    }
    try {
      await work(isCurrent);
      onRefresh();
    } catch (reason) {
      if (isCurrent()) setActionError(String(reason));
    } finally {
      locked.current = false;
      setBusy(undefined);
    }
  };

  return (
    <div className="bot-report-view bot-form" aria-label="Bot 日报内容" aria-busy={!!busy || reading}>
      <div className="bot-recovery-toolbar">
        <span className="bot-report-detail-label"><FileText size={16} aria-hidden="true" />{history.unreadCount ? `${history.unreadCount} 份未读` : "日报记录"}</span>
        <button type="button" className="btn primary" disabled={!!busy} onClick={() => void execute("generate", async current => {
          const report = await botReportsClient.generate();
          if (!current()) return;
          setHistory(previous => applyBotReport(previous, report));
          setSelectedDate(report.date);
          setNotice("日报已更新。");
        })}>{busy === "generate" ? "正在生成…" : "立即生成"}</button>
      </div>

      <details className="bot-report-fold">
        <summary><CalendarDots size={15} aria-hidden="true" /> 日报设置 {settings && <span>{settings.enabled ? `每天 ${botReportSettingsDraft(settings).time}` : "已关闭"}</span>}</summary>
        <div className="bot-report-fold-body">
          {settingsError && <p className="bot-alert-inline" role="alert">{settingsError}</p>}
          {!form && !settingsError && <p className="bot-muted" role="status">正在读取日报设置…</p>}
          {settingsError && <button type="button" className="btn secondary" onClick={() => void readSettings()}>重试读取设置</button>}
          {form && <form className="bot-report-settings" onSubmit={event => {
            event.preventDefault();
            if (!parsed || !dirty) return;
            void execute("save", async current => {
              const saved = await botReportsClient.save(parsed);
              if (!current()) return;
              ++settingsRequest.current;
              setSettings(saved);
              setDraft(undefined);
              setNotice("日报设置已保存。");
            });
          }}>
            <label className="bot-check">
              <input type="checkbox" checked={form.enabled} disabled={!!busy} onChange={event => setDraft({ ...form, enabled: event.target.checked })} /> 启用每日汇报
            </label>
            <label>每日生成时间
              <input type="time" required value={form.time} disabled={!!busy} onChange={event => setDraft({ ...form, time: event.target.value })} />
            </label>
            <p className="bot-muted">使用本机时间。离线错过多天时，只生成最近一期。</p>
            <div className="bot-recovery-toolbar">
              <button type="submit" className="btn primary" disabled={!dirty || !!busy}>{busy === "save" ? "正在保存…" : "保存日报设置"}</button>
            </div>
          </form>}
        </div>
      </details>

      <details className="bot-report-fold">
        <summary>日报历史 <span>{history.reports.length} 份{history.hasMore ? " · 还有更多" : ""}</span></summary>
        <div className="bot-report-fold-body">
          {history.reports.length > 0 ? <ul className="bot-report-history">
            {history.reports.map(report => (
              <li key={report.date}><button type="button" className="btn secondary" aria-pressed={selected?.date === report.date}
                onClick={() => setSelectedDate(report.date)}>{report.date}<span>{report.readAt == null ? "未读" : "已读"}</span></button></li>
            ))}
          </ul> : !reading && <p className="bot-muted">暂无历史日报。</p>}
          {history.hasMore && <button type="button" className="btn secondary" disabled={reading || !!busy}
            onClick={() => void readHistory(history.reports[history.reports.length - 1]?.date)}>加载更早的日报</button>}
        </div>
      </details>

      {actionError && <p className="bot-alert-inline" role="alert">{actionError}</p>}
      {notice && <p className="bot-muted" role="status">{notice}</p>}
      {historyError && (
        <div className="bot-report-feedback">
          <p className="bot-alert-inline" role="alert">{historyError}</p>
          <button type="button" className="btn secondary" disabled={reading || !!busy} onClick={() => void readHistory()}>重试读取日报</button>
        </div>
      )}
      {reading && <p className="bot-muted" role="status">正在读取日报…</p>}

      {selected ? (
        <article className="bot-report-document" aria-label={`${selected.date} 日报`}>
          <header className="bot-report-document-head">
            <div>
              <h4>{selected.date} 日报</h4>
              <p className="bot-report-meta">{localTime(selected.fromAt)} 至 {localTime(selected.toAt)}</p>
            </div>
            {selected.readAt == null && <button type="button" className="btn secondary" disabled={!!busy} onClick={() => void execute("read", async current => {
              const report = await botReportsClient.markRead(selected);
              if (!current()) return;
              setHistory(previous => applyBotReport(previous, report));
              if (report.readAt == null) setNotice("日报有新内容，请重新查看。");
            })}>{busy === "read" ? "正在标记…" : "标为已读"}</button>}
          </header>
          {!selected.entries.length && <p className="bot-muted">本期暂无执行记录或待处理事项。</p>}
          {selected.counts.filter(count => count.total > 0).map(count => (
            <ReportSection key={count.kind} count={count} entries={selected.entries.filter(entry => entry.kind === count.kind)} onOpen={onOpen} />
          ))}
        </article>
      ) : !reading && !historyError && <div className="bot-report-feedback"><p className="bot-muted">还没有日报。可以立即生成，也可以设置每天的生成时间。</p></div>}
    </div>
  );
}
