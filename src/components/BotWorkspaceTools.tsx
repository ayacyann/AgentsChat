import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, BookmarkSimple, CalendarDots, CaretRight, ClipboardText, Clock, ListChecks, MagnifyingGlass, X } from "@phosphor-icons/react";
import { invoke } from "@tauri-apps/api/core";
import type { BotMessage, BotScope } from "../botsClient";
import { useTranslation } from "../useInterfaceLanguage";
import "../styles/bot-workspace-tools.css";

export type BotToolPage =
  | { kind: "menu" }
  | { kind: "message"; source: BotMessage }
  | { kind: "search" }
  | { kind: "templates"; source?: BotMessage }
  | { kind: "report" }
  | { kind: "misses"; routineId?: string }
  | { kind: "execution"; messageId: string }
  | { kind: "tasks"; taskId?: string; messageId?: string };

const titleByKind = {
  menu: "Bot 功能",
  message: "更多消息操作",
  search: "跨会话搜索",
  templates: "任务模板",
  report: "Bot 日报",
  misses: "漏跑核对",
  execution: "执行明细",
  tasks: "共享任务",
} as const;

export function BotToolPanel({ page, active, canGoBack, onBack, onClose, children }: {
  page: BotToolPage;
  active: boolean;
  canGoBack: boolean;
  onBack: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslation();
  const pane = useRef<HTMLElement>(null);
  const title = useId();

  useLayoutEffect(() => {
    const node = pane.current;
    if (!active || !node?.parentElement?.parentElement) return;
    const before = node.ownerDocument.activeElement;
    const root = node.parentElement.parentElement;
    const siblings = Array.from(root.children).filter((el): el is HTMLElement =>
      el instanceof HTMLElement && el !== node.parentElement && !el.inert);
    for (const el of siblings) el.inert = true;
    return () => {
      for (const el of siblings) el.inert = false;
      if (before instanceof HTMLElement && before.isConnected && !before.closest("[inert]")) {
        before.focus({ preventScroll: true });
      }
    };
  }, [active]);

  useLayoutEffect(() => {
    if (!active) return;
    const node = pane.current;
    if (!node) return;
    const content = node.querySelector(".bot-tool-content");
    if (content) content.scrollTop = 0;
    const field = node.querySelector<HTMLElement>(".bot-message-search input[type=search]");
    (field ?? node).focus({ preventScroll: true });
  }, [active, page.kind]);

  return <div className="bot-tool-layer" hidden={!active}
    onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="bot-tool-panel" data-page={page.kind} ref={pane} tabIndex={-1}
      role="dialog" aria-modal="true" aria-labelledby={title}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
        if (event.key !== "Tab") return;
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href], [tabindex="0"]',
        )).filter(el => el.getClientRects().length);
        const index = controls.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLElement);
        if (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1)) {
          event.preventDefault();
          (event.shiftKey ? controls[controls.length - 1] : controls[0])?.focus({ preventScroll: true });
        }
      }}>
      <header className="bot-tool-head">
        {canGoBack && <button type="button" className="btn ghost bot-icon" aria-label={t("返回工具")}
          title={t("返回工具")} onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /></button>}
        <h3 id={title}>{t(titleByKind[page.kind])}</h3>
        <button type="button" className="btn ghost bot-icon" aria-label={t("关闭")} title={t("关闭")}
          onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </header>
      <div className="bot-tool-content">{children}</div>
    </section>
  </div>;
}

export function BotToolMenu({ scope, latest, onOpen }: {
  scope: BotScope;
  latest?: BotMessage;
  onOpen: (page: BotToolPage) => void;
}) {
  const t = useTranslation();
  const [misses, setMisses] = useState<{ scope: BotScope; count: number }>();
  useEffect(() => {
    let live = true;
    void invoke<{ missedCount?: number }[]>("list_bot_routines", { scope }).then(rows => {
      if (live) setMisses({ scope, count: rows.reduce((sum, row) => sum + (row.missedCount ?? 0), 0) });
    }).catch(() => { if (live) setMisses(undefined); });
    return () => { live = false; };
  }, [scope]);
  const pending = misses?.scope.kind === scope.kind && misses.scope.id === scope.id ? misses.count : 0;
  const rows = [
    { kind: "search", icon: MagnifyingGlass, help: "查私聊、群聊与历史消息" },
    { kind: "templates", icon: BookmarkSimple, help: "收藏指令、填参并带入草稿" },
    { kind: "report", icon: CalendarDots, help: "查看完成项、异常和待处理事项" },
    { kind: "misses", icon: Clock, help: "检查错过的定时任务" },
    { kind: "execution", icon: ClipboardText, help: scope.kind !== "group" ? "在群聊中使用" : latest ? "查看成员耗时、失败原因与重试" : "当前群聊暂无执行记录" },
    { kind: "tasks", icon: ListChecks, help: scope.kind === "group" ? "分工、设置前置任务和跟进结果" : "在群聊中使用" },
  ] as const;
  return <ul className="bot-tool-list">
    {rows.map(({ kind, icon: Icon, help }) => <li key={kind}>
      <button type="button" disabled={kind === "tasks" ? scope.kind !== "group"
        : kind === "execution" && (scope.kind !== "group" || !latest)}
        onClick={() => {
          if (kind === "execution") {
            if (latest && scope.kind === "group") onOpen({ kind, messageId: latest.id });
          } else onOpen({ kind });
        }}>
        <Icon size={18} aria-hidden="true" />
        <span><strong>{t(titleByKind[kind])}</strong><small>{t(help)}</small></span>
        {kind === "misses" && pending > 0
          ? <b>{t("{count} 次漏跑", { count: pending })}</b>
          : <CaretRight size={14} aria-hidden="true" />}
      </button>
    </li>)}
  </ul>;
}

export function BotMessageToolMenu({ message, canSave, canInspect, onOpen }: {
  message: BotMessage;
  canSave: boolean;
  canInspect: boolean;
  onOpen: (page: BotToolPage) => void;
}) {
  const t = useTranslation();
  return <ul className="bot-tool-list">
    {canSave && <li><button type="button" onClick={() => onOpen({ kind: "templates", source: message })}>
      <BookmarkSimple size={18} aria-hidden="true" /><strong>{t("收藏为模板")}</strong><CaretRight size={14} aria-hidden="true" />
    </button></li>}
    {canInspect && <li><button type="button" onClick={() => onOpen({ kind: "execution", messageId: message.id })}>
      <ClipboardText size={18} aria-hidden="true" /><strong>{t("查看执行明细")}</strong><CaretRight size={14} aria-hidden="true" />
    </button></li>}
  </ul>;
}
