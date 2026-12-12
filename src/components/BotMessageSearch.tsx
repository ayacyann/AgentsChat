import { useEffect, useId, useMemo, useState } from "react";
import { ArrowRight, FunnelSimple, MagnifyingGlass } from "@phosphor-icons/react";
import {
  createBotMessageSearch, emptyBotMessageSearch, splitBotSearchHighlight,
  type BotMessageSearchHit,
} from "../botMessageSearch";
import type { BotScope, BotWorkspaceData } from "../botsClient";
import { useTranslation } from "../useInterfaceLanguage";
import { LocalizedErrorText } from "./LocalizedErrorText";
import "../styles/bot-search-templates.css";

const hitLabels: Record<BotMessageSearchHit["kind"], string> = {
  message: "消息",
  reply: "Bot 回复",
  artifact: "产物",
  attachment: "附件",
};

export function BotMessageSearch({
  data, initialQuery, onJump,
}: {
  data: BotWorkspaceData;
  initialQuery: string;
  onJump: (hit: BotMessageSearchHit) => void;
}) {
  const t = useTranslation();
  const filtersId = useId();
  const [query, setQuery] = useState(initialQuery);
  const [showFilters, setShowFilters] = useState(false);
  const [scopeKey, setScope] = useState("");
  const [botId, setBot] = useState("");
  const [fromDate, setFrom] = useState("");
  const [toDate, setTo] = useState("");
  const [attachments, setAttachments] = useState("");
  const [state, setState] = useState(emptyBotMessageSearch);
  const controller = useMemo(() => createBotMessageSearch(setState), [setState]);
  const date = useMemo(() => new Intl.DateTimeFormat(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }), []);
  const hasFilters = Boolean(scopeKey || botId || fromDate || toDate || attachments);

  useEffect(() => setQuery(initialQuery), [initialQuery]);
  useEffect(() => {
    let scope: BotScope | undefined;
    if (scopeKey) {
      const id = scopeKey.slice(scopeKey.indexOf(":") + 1);
      scope = { kind: scopeKey.startsWith("group:") ? "group" : "bot", id };
    }
    controller.search({
      query, scope, botId: botId || undefined, fromDate, toDate,
      hasAttachments: attachments ? attachments === "with" : undefined,
    });
    return controller.cancel;
  }, [controller, query, scopeKey, botId, fromDate, toDate, attachments]);

  function resetFilters() {
    setScope("");
    setBot("");
    setFrom("");
    setTo("");
    setAttachments("");
  }

  return (
    <section className="bot-product-pane bot-message-search" aria-label={t("搜索所有会话消息")}>
      <div className="bot-product-search">
        <MagnifyingGlass size={19} aria-hidden="true" />
        <input
          type="search" autoFocus value={query}
          aria-label={t("搜索所有会话消息")}
          placeholder={t("搜索所有会话消息")}
          onChange={event => setQuery(event.target.value)}
        />
        <button
          type="button" className="bot-product-icon"
          aria-label={t("筛选")} title={t("筛选")}
          aria-expanded={showFilters} aria-controls={filtersId}
          data-filter-active={hasFilters || undefined}
          onClick={() => setShowFilters(open => !open)}
        >
          <FunnelSimple size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="bot-product-filters" id={filtersId} hidden={!showFilters}>
        <div className="bot-product-grid">
          <label>{t("会话")}
            <select aria-label={t("会话")} value={scopeKey} onChange={event => setScope(event.target.value)}>
              <option value="">{t("全部会话")}</option>
              {data.groups.flatMap(group => group.id ? [
                <option key={group.id} value={"group:" + group.id}>
                  {group.name}{group.archived ? " · " + t("已归档") : ""}
                </option>,
              ] : [])}
              {data.profiles.flatMap(profile => profile.id ? [
                <option key={profile.id} value={"bot:" + profile.id}>
                  {profile.name} · {t("私聊")}
                </option>,
              ] : [])}
            </select>
          </label>
          <label>{t("Bot")}
            <select aria-label={t("Bot")} value={botId} onChange={event => setBot(event.target.value)}>
              <option value="">{t("全部 Bot")}</option>
              {data.profiles.flatMap(profile => profile.id ? [
                <option key={profile.id} value={profile.id}>{profile.name}</option>,
              ] : [])}
            </select>
          </label>
          <label>{t("起始日期")}
            <input type="date" value={fromDate} onChange={event => setFrom(event.target.value)} />
          </label>
          <label>{t("结束日期")}
            <input type="date" value={toDate} onChange={event => setTo(event.target.value)} />
          </label>
          <label>{t("附件")}
            <select aria-label={t("附件")} value={attachments} onChange={event => setAttachments(event.target.value)}>
              <option value="">{t("不限")}</option>
              <option value="with">{t("有附件")}</option>
              <option value="without">{t("无附件")}</option>
            </select>
          </label>
        </div>
        {hasFilters && <button type="button" className="bot-product-link" onClick={resetFilters}>{t("清除筛选")}</button>}
      </div>
      {state.error && (
        <div className="bot-product-error" role="alert">
          <LocalizedErrorText source={state.error} />
          {state.retryable
            && <button type="button" className="bot-product-link" onClick={controller.retry}>{t("重试")}</button>}
        </div>
      )}
      <div className="bot-product-result-meta" role="status">
        {state.loading ? t("正在搜索消息…") : state.hits.length > 0
          ? t("已找到 {count} 条消息", { count: state.hits.length }) : null}
        {!state.loading && !state.error && state.hits.length === 0 && (
          state.searched
            ? state.nextCursor ? t("这批消息暂无匹配，可继续查找更早记录。") : t("没有匹配的消息")
            : t("查找消息、Bot 回复、附件名或产物。")
        )}
      </div>
      {state.hits.length > 0 && (
        <ul className="bot-product-results" aria-label={t("搜索结果")} aria-busy={state.loading}>
          {state.hits.map(hit => (
            <li key={hit.scope.kind + ":" + hit.scope.id + ":" + hit.messageId}>
              <button type="button" className="bot-product-result" onClick={() => onJump(hit)}>
                <span className="bot-product-result-text">
                  <span className="bot-product-row">
                    <strong>{hit.scopeName}</strong>
                    <span className="bot-product-badge">{t(hitLabels[hit.kind])}</span>
                    {hit.archived && <small>{t("已归档")}</small>}
                  </span>
                  <span className="bot-product-snippet">
                    {splitBotSearchHighlight(hit.snippet, query).map((segment, index) =>
                      segment.match ? <mark key={index}>{segment.text}</mark> : segment.text)}
                  </span>
                  <small className="bot-product-result-footer">
                    {hit.botName && <span>{hit.botName}</span>}
                    {Number.isFinite(hit.createdAt) && <time>{date.format(hit.createdAt)}</time>}
                  </small>
                </span>
                <ArrowRight size={16} className="bot-product-trailing" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.nextCursor && (
        <button
          type="button" className="btn secondary bot-product-more"
          disabled={state.loading} onClick={controller.loadMore}
        >
          {t("查找更早消息")}
        </button>
      )}
    </section>
  );
}
