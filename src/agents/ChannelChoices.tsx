import { useId, useState } from "react";
import { MagnifyingGlass, PushPin } from "@phosphor-icons/react";
import {
  defaultTitle,
  displayRouteModel,
  displayRouteTitle,
  uniqueModelEntries,
  describeRoute,
  isMagpie,
  isAntigravityOrchestrator,
  ORCHESTRATOR_HINT,
  labels,
  type Engine,
  type Route,
} from "./engines";
import { Portrait } from "./Portrait";

export type ModelCard = {
  route: Route;
  selected: boolean;
  // A directory entry can be selected again. User-entered models and
  // unavailable endpoints require an explicit removal confirmation.
  listed: boolean;
  linked?: boolean;
  reason: string;
};

export function ChannelChoices({
  heading,
  engine,
  cards,
  busy,
  testing,
  trials,
  toggle,
  test,
  chat,
}: {
  heading: string;
  engine: Engine;
  cards: ModelCard[];
  busy: boolean;
  testing: string;
  trials: Record<string, { ok: boolean; message: string }>;
  toggle: (card: ModelCard) => void;
  test: (card: ModelCard) => void;
  chat: (card: ModelCard) => void;
}) {
  const [filter, search] = useState("");
  const prefix = useId();
  const query = filter.trim().toLowerCase();
  const uniqueCards = uniqueModelEntries(cards);
  const visible = uniqueCards.filter(
    ({ route: r }) =>
      !query ||
      r.model === "@default" ||
      [r.model, r.displayName, defaultTitle(r), describeRoute(r)]
        .join(" ")
        .toLowerCase()
        .includes(query),
  );
  const specific = uniqueCards.filter(({ route }) => route.model !== "@default");
  const count = specific.filter(({ selected }) => selected).length;
  if (!cards.length) return null;
  const isDefault = (r: Route) => r.auth === "client" && r.model === "@default";
  return (
    <div className="channel-choices">
      <div className="model-heading">
        <b>
          {heading}
          {specific.length > 0 && (
            <span className="choice-count">
              已选型号 {count} / {specific.length}
            </span>
          )}
        </b>
        {(cards.length >= 7 || filter) && (
          <div className="choice-filter">
            <MagnifyingGlass size={15} />
            <input
              type="search"
              value={filter}
              onChange={(e) => search(e.target.value)}
              aria-label="搜索当前模型"
              placeholder="搜索模型或 ID"
            />
          </div>
        )}
      </div>
      <div className="choice-grid">
        {visible.map((card) => {
          const { route: r, selected, reason, linked } = card;
          const id = prefix + "-" + r.id;
          const name = displayRouteTitle(r);
          const orchestrator = isAntigravityOrchestrator(r);
          const result = trials[r.id];
          const pending = testing === r.id;
          const detail = isDefault(r)
            ? "本机配置"
            : isMagpie(r)
              ? (linked ? "当前代理 · " : "") + r.provider
                : r.auth === "client"
                  ? displayRouteModel(r)
                  : r.provider + " · " + displayRouteModel(r);
          const title =
            name +
            " · " +
            describeRoute(r) +
            " · " +
            (isDefault(r) ? "客户端默认" : orchestrator ? ORCHESTRATOR_HINT : displayRouteModel(r));
          return (
            <div
              className="model-choice"
              key={r.id}
              data-route={r.id}
              data-model={r.model}
              data-linked={!!linked}
              data-default={isDefault(r)}
              data-inpool={selected}
            >
              <label className="choice-identity" htmlFor={id} title={title}>
                <Portrait route={r} size={32} />
                <span className="choice-name">
                  <b className={orchestrator ? "orchestrator-name" : undefined}>{name}</b>
                  <small>
                    {isDefault(r) && (
                      <PushPin weight="fill" size={11} aria-hidden="true" />
                    )}
                    {detail}
                  </small>
                </span>
              </label>
              <div className="choice-actions">
                <button
                  className="test-channel"
                  aria-label={"测试 " + name}
                  disabled={busy || !!reason}
                  title={reason || "发送一次随机短码测试，不改变勾选状态"}
                  onClick={() => test(card)}
                >
                  测试
                </button>
                <button
                  className="chat-channel"
                  aria-label={"单聊 " + name}
                  disabled={busy || !!reason}
                  title={
                    reason ||
                    (selected ? "开始单聊" : "仅用于此次单聊，不加入模型池")
                  }
                  onClick={() => chat(card)}
                >
                  单聊
                </button>
              </div>
              <input
                id={id}
                type="checkbox"
                aria-label={
                  "选择 " + (isDefault(r) ? labels[engine] + " 默认" : orchestrator ? name : r.model)
                }
                title={selected ? "取消勾选，从模型池移除" : "勾选并加入模型池"}
                disabled={busy || (!selected && !!reason && !isDefault(r))}
                checked={selected}
                onChange={() => toggle(card)}
              />
              {(reason || pending || result) && (
                <small
                  aria-live="polite"
                  className="test-report"
                  data-outcome={
                    pending
                      ? "pending"
                      : reason
                        ? "off"
                        : result?.ok
                          ? "ok"
                          : "fail"
                  }
                >
                  {pending ? "正在等待回复…" : reason || result?.message}
                </small>
              )}
            </div>
          );
        })}
      </div>
      {query && !visible.some(({ route }) => !isDefault(route)) && (
        <small className="pool-empty">
          没有匹配的型号。<button onClick={() => search("")}>清除搜索</button>
        </small>
      )}
    </div>
  );
}
