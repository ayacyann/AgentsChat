import { useEffect, useRef, useState } from "react";
import {
  ChatCircle,
  Trash,
  Check,
  MagnifyingGlass,
  Plus,
  PushPin,
  ArrowsLeftRight,
} from "@phosphor-icons/react";
import {
  displayRouteTitle,
  routeModelLabel,
  describeRoute,
  isMagpie,
  labels,
  uniqueModelRoutes,
  type Route,
} from "./engines";
import { Portrait } from "./Portrait";

export const routeName = (r: Route) => displayRouteTitle(r);
const filters = {
  all: "全部",
  native: "本机默认",
  account: "本机指定",
  direct: "API 直连",
  cli: "CLI 代理",
};
type Category = keyof typeof filters;
function category(route: Route): Category {
  if (route.engine === "direct") return "direct";
  return route.auth !== "client"
    ? "cli"
    : route.model === "@default"
      ? "native"
      : "account";
}

type Props = {
  routes: Route[];
  context: "project" | "solo" | "replace";
  issue: (route: Route) => string;
  select: (route: Route) => void;
  full?: boolean;
  pinned?: (route: Route) => boolean;
  pin?: (route: Route) => void;
  remove?: (route: Route) => void;
  editing?: boolean;
};

export function ModelPicker({
  routes,
  context,
  issue,
  select,
  full,
  pin,
  pinned,
  remove,
  editing,
}: Props) {
  const [key, filter] = useState<Category>("all");
  const [search, query] = useState("");
  const [available, only] = useState(false);
  const [source, choose] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [key, search, available, source]);
  const terms = search.toLowerCase().trim().split(/\s+/);
  const entries = uniqueModelRoutes(routes).map((r) => {
    const group = category(r);
    const description = describeRoute(r);
    const title = routeName(r);
    const status = issue(r);
    const origin =
      r.engine === "direct"
        ? (isMagpie(r) ? "Magpie / " : "") + r.provider
        : labels[r.engine];
    const keywords = [
      r.model,
      title,
      r.provider,
      description,
      r.engine,
      filters[group],
    ]
      .join(" ")
      .toLowerCase();
    return { r, group, title, description, status, origin, keywords };
  });
  const choices = entries.filter(
    (o) =>
      (!available || !o.status) &&
      terms.every((term) => o.keywords.includes(term)),
  );
  const group = choices.filter((o) => key === "all" || o.group === key);
  const origins = Array.from(
    new Set(
      entries
        .filter((o) => key === "all" || o.group === key)
        .map((o) => o.origin),
    ),
  ).sort((a, b) => a.localeCompare(b, "zh-CN"));
  const current = source;
  if (source && !origins.includes(source)) origins.push(source);
  const matched = group
    .filter((o) => !current || o.origin === current)
    .sort((a, b) => Number(!!a.status) - Number(!!b.status));
  const action =
    context === "project" ? "添加" : context === "solo" ? "开始单聊" : "换成";
  const Icon =
    context === "project"
      ? Plus
      : context === "solo"
        ? ChatCircle
        : ArrowsLeftRight;
  return (
    <div className="model-picker" data-picker={context}>
      <div className="picker-filters" role="group" aria-label="筛选通道类型">
        {(Object.keys(filters) as Category[]).map((k) => (
          <button
            type="button"
            key={k}
            data-filter={k}
            aria-pressed={key === k}
            aria-label={filters[k]}
            onClick={() => {
              filter(k);
              choose("");
            }}
          >
            {filters[k]}{" "}
            <span>
              {k === "all"
                ? choices.length
                : choices.filter((c) => c.group === k).length}
            </span>
          </button>
        ))}
      </div>
      <div className="picker-tools">
        <div className="model-search">
          <MagnifyingGlass size={16} />
          <input
            type="search"
            value={search}
            placeholder="搜索名称、模型 ID 或供应商"
            aria-label={context === "project" ? "搜索项目模型" : "搜索单聊模型"}
            onChange={(e) => query(e.target.value)}
          />
        </div>
        <select
          aria-label="筛选客户端或供应商"
          value={current}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">
            {key === "direct"
              ? "全部供应商"
              : key === "all"
                ? "全部来源"
                : "全部客户端"}
          </option>
          {origins.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <label className="available-only">
          <input
            type="checkbox"
            checked={available}
            onChange={(e) => only(e.target.checked)}
          />
          仅看可用
        </label>
      </div>
      <div className="candidate-list" ref={list} aria-label="模型通道">
        {matched.map(({ r, group, title, description, status }) => {
          const active = !!pinned?.(r);
          return (
            <div
              key={r.id}
              className="model-option"
              data-category={group}
              data-route={r.id}
              data-engine={r.engine}
              data-model={r.model}
            >
              <button
                type="button"
                className="model-select"
                title={[title, routeModelLabel(r), description, status]
                  .filter(Boolean)
                  .join("\n")}
                disabled={editing || !!status || !!full}
                aria-label={action + " " + title + " · " + description}
                onClick={() => select(r)}
              >
                <Portrait size={30} route={r} />
                <span className="flex-text">
                  <strong>{title}</strong>
                  <small>{description}</small>
                  {status && <small className="route-issue">{status}</small>}
                </span>
                <Icon size={16} />
              </button>
              {pin && (
                <button
                  className="pin-choice"
                  disabled={editing}
                  type="button"
                  aria-pressed={active}
                  aria-label={
                    (active ? "取消常用 " : "设为常用 ") +
                    title +
                    " · " +
                    description
                  }
                  title={active ? "从左侧移除" : "添加到左侧常用模型"}
                  onClick={() => pin(r)}
                >
                  {active ? (
                    <Check weight="bold" size={16} />
                  ) : (
                    <PushPin size={16} />
                  )}
                </button>
              )}
              {remove && (
                <button
                  type="button"
                  className="remove-choice"
                  disabled={editing}
                  aria-label={"从模型池删除 " + title + " · " + description}
                  title="从模型池删除"
                  onClick={() => remove(r)}
                >
                  <Trash size={15} />
                </button>
              )}
            </div>
          );
        })}
        {!matched.length && (
          <div className="empty-choices">
            <small>
              没有符合条件的模型。可调整筛选或从「配置供应商」添加通道。
            </small>
            <button
              className="text-action"
              onClick={() => {
                filter("all");
                query("");
                choose("");
                only(false);
              }}
            >
              清除筛选
            </button>
          </div>
        )}
      </div>
      <div className="picker-summary">
        <small aria-live="polite">
          {full
            ? "成员已满，请先移除一位成员。"
            : "显示 " + matched.length + " 条通道"}
        </small>
        <small>
          {context === "project"
            ? "已加入的成员不再显示"
            : "同一模型可通过不同通道使用"}
        </small>
      </div>
    </div>
  );
}
