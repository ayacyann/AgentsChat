import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CalendarBlank, CaretRight, Clock } from "@phosphor-icons/react";
import type { BotScope } from "../botsClient";
import { botReportsClient, type BotReportList } from "../botReports";
import { keepIfUnchanged, pollWhileVisible } from "../stablePollState";
import { BotDrawer } from "./BotConfiguration";

// Preview only the latest report. The full history and missed time slots
// are fetched on demand by their drawers.
export function useBotOverview(scope: BotScope | undefined, active: boolean) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const [reports, setReports] = useState<BotReportList>();
  const [misses, setMisses] = useState<{ scope: BotScope; count: number }>();
  useEffect(() => {
    if (!active) return;
    let current = true;
    const stop = pollWhileVisible(async () => {
      try {
        const result = await botReportsClient.list(undefined, 1);
        if (current) setReports(old => keepIfUnchanged(old, result));
      } catch (error) {
        if (current) {
          setReports(undefined);
          console.warn("读取 Bot 日报摘要失败", error);
        }
      }
    }, 30000);
    return () => { current = false; stop(); };
  }, [active, revision]);
  useEffect(() => {
    if (!scope || !active) return;
    let current = true;
    const stop = pollWhileVisible(async () => {
      try {
        const rows = await invoke<{ missedCount?: number }[]>("list_bot_routines", { scope });
        if (current) setMisses(old => keepIfUnchanged(old, { scope, count: rows.reduce((sum, row) => sum + (row.missedCount ?? 0), 0) }));
      } catch (error) {
        if (current) {
          setMisses(undefined);
          console.warn("读取 Bot 漏跑摘要失败", error);
        }
      }
    }, 30000);
    return () => { current = false; stop(); };
  }, [scope, active, revision]);
  return {
    refresh,
    latest: reports?.reports[0],
    unread: reports?.unreadCount ?? 0,
    misses: misses && misses.scope.kind === scope?.kind && misses.scope.id === scope.id ? misses.count : undefined,
  };
}

export function BotReportStrip({ report, open }: { report: BotReportList["reports"][number]; open: () => void }) {
  const completed = report.counts.find(row => row.kind === "completed")?.total ?? 0;
  const errors = report.counts.find(row => row.kind === "problem")?.total ?? 0;
  const now = new Date();
  const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  return <button type="button" className="bot-report-strip" onClick={open} aria-label="查看日报">
    <CalendarBlank size={20} aria-hidden="true" />
    <strong>{report.date === today ? "今日汇报" : report.date + " 汇报"}</strong>
    <span>完成 {completed} 项，异常 {errors} 项</span>
    <b>查看日报 <CaretRight size={14} aria-hidden="true" /></b>
  </button>;
}

export function MissedRoutinesLink({ count, open }: { count?: number; open: () => void }) {
  return <div className="bot-missed-link">
    <Clock size={18} aria-hidden="true" /><strong>定时任务</strong>
    {count != null && count > 0 && <b>{count} 次漏跑</b>}
    <button type="button" onClick={open}>核对</button>
  </div>;
}

export function BotFeatureDrawer({ title, active, onClose, children }: {
  title: string; active: boolean; onClose: () => void; children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = host.current;
    if (!active || !node?.parentElement) return;
    const before = document.activeElement;
    const siblings = Array.from(node.parentElement.children).filter((el): el is HTMLElement =>
      el !== node && el instanceof HTMLElement && !el.inert);
    for (const el of siblings) el.inert = true;
    const focusable = node.querySelector<HTMLElement>(".bot-drawer-body input:not(:disabled),.bot-drawer-body button:not(:disabled)")
      ?? node.querySelector<HTMLElement>(".bot-drawer-head button");
    focusable?.focus({ preventScroll: true });
    return () => {
      for (const el of siblings) el.inert = false;
      if (before instanceof HTMLElement && before.isConnected && !before.closest("[inert]")) before.focus({ preventScroll: true });
    };
  }, [active]);
  return <div className="bot-feature-layer" ref={host}>
    <BotDrawer title={title} wide active={active} onClose={onClose}>{children}</BotDrawer>
  </div>;
}
