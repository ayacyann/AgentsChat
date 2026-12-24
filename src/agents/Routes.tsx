import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowsClockwise,
  CheckCircle,
  Copy,
  PlugsConnected,
  Plus,
} from "@phosphor-icons/react";
import { families, familyIds, defaultName, type Family } from "./catalog";
import { Portrait } from "./Portrait";
import { AgentInstall } from "./AgentInstall";
import { RouteAppearance } from "./RouteAppearance";
import { clientIcons } from "./clientIcons";
import { type Inventory } from "./inventory";
import { type Message } from "./workbuddy";
import {
  type Engine,
  type Client,
  type Route,
  type Preferences,
  type Choice,
  clientProtocol,
  defaultTitle,
  canProxy,
  gatewayLabels,
  describeRoute,
  labels,
  engineIds,
  clientIds,
  extraHints,
  launchCommand,
  fromClient,
  fromMagpie,
  nativeOnlyDefault,
  providerName,
  sameConnection,
  accountLabel,
  installed,
  isGoogle,
} from "./engines";
export type { Route } from "./engines";
type Source = "client" | "magpie" | "api";
const titles = { client: "本机配置", magpie: "Magpie", api: "自定义 API" };
function initial(engine: Engine) {
  return {
    engine,
    base: "",
    provider: "",
    model: "",
    auth: (isGoogle(engine) ? "gemini" : "bearer") as Route["auth"],
    displayName: "",
    family: undefined as Family | undefined,
  };
}
export function ClientIcon({ engine }: { engine: Engine }) {
  return (
    <span
      className="cli-icon"
      data-family={engine === "workbuddy" ? "hunyuan" : undefined}
    >
      {engine === "direct" ? (
        <PlugsConnected size={18} />
      ) : (
        <img src={clientIcons[engine]} decoding="sync" alt="" />
      )}
    </span>
  );
}
export function Routes({
  prefs,
  savePrefs,
  custom,
  update,
  onDelete,
  removed,
  discovered,
  close,
  inventory,
  options,
  onUse,
  initialEngine,
  onTest,
  testing,
  trials,
}: {
  prefs: Preferences;
  savePrefs: (p: Preferences) => void;
  custom: Route[];
  update: (routes: Route[], added: Route[]) => void;
  onDelete: (route: Route, label: string) => Promise<boolean>;
  removed: Route[];
  discovered: Route[];
  close: () => void;
  inventory: Inventory;
  options: Route[];
  onUse: (r: Route) => void;
  initialEngine: Engine;
  onTest: (r: Route) => Promise<void>;
  testing: string;
  trials: Record<string, { ok: boolean; message: string }>;
}) {
  const {
    reports,
    checking,
    proxy,
    detected,
    online,
    refresh,
    scanError,
    badge,
    routeIssue,
  } = inventory;
  const [tab, switchTab] = useState<"channels" | "appearance">("channels");
  const [form, set] = useState(() => initial(initialEngine));
  const [chosenSource, setSource] = useState<Source | null>(null);
  const [selected, select] = useState<string[]>([]);
  const [key, setKey] = useState("");
  const [feedback, say] = useState({ error: false, text: "" });
  const [locked, lock] = useState(false);
  const busy = locked || !!testing;
  const [draft, edit] = useState(prefs);
  const [copied, copy] = useState(false);
  const [filter, search] = useState("");
  const [missingOnly, showMissing] = useState(false);
  const missingClients = clientIds.filter(
    (id) => reports[id]?.status === "missing",
  );
  const railItems = engineIds.filter((e) => {
    if (missingOnly && (e === "direct" || !missingClients.includes(e)))
      return false;
    const aliases: Partial<Record<Engine, string>> = {
      antigravity: "反重力 agy",
      zcode: "智谱 glm",
      workbuddy: "codebuddy 腾讯 混元",
      qwen: "千问",
      dsh: "deepseek",
    };
    return [labels[e], e, aliases[e]]
      .join(" ")
      .toLowerCase()
      .includes(filter.toLowerCase().trim());
  });
  const { engine } = form;
  const client = engine !== "direct" ? engine : undefined;
  const report = client ? reports[client] : undefined;
  const status = report?.status ?? "scanning";
  const binding = client ? proxy.bindings[client] : undefined;
  const linked = binding?.resolved;
  const supportsProxy = canProxy(engine, proxy);
  const badgeInfo = client ? badge(client) : undefined;
  const hasBinding = !!linked && online.includes(linked);
  const configuredProxy = hasBinding || inventory.savedProxy(engine);
  const preferProxy =
    engine === "direct" ||
    (supportsProxy && (configuredProxy || binding?.state === "catalog"));
  const source: Source = chosenSource ?? (preferProxy ? "magpie" : "client");
  const choices: Choice[] =
    source === "magpie"
      ? online.map((id) => ({ id, name: defaultName(id) }))
      : source === "client"
        ? report?.models || []
        : [];
  const isClaude = engine === "claude";
  const dirty = !!(
    form.provider ||
    key ||
    form.base ||
    form.model ||
    form.displayName ||
    selected.length
  );
  const current = options
    .filter((r) => r.engine === engine)
    .sort((a, b) => Number(b.model === linked) - Number(a.model === linked));
  const hidden = removed.filter((r) => r.engine === engine);
  const extra = discovered.filter((r) => r.engine === engine);
  const linkedRoute = current.find(
    (r) =>
      r.model === linked &&
      r.auth === "none" &&
      r.base === fromMagpie(engine, r.model, "check", proxy.base).base &&
      !routeIssue(r),
  );
  const nativeChecked = current.some(
    (r) => r.auth === "client" && trials[r.id]?.ok && !routeIssue(r),
  );
  const proxyChecked = current.some(
    (r) =>
      r.auth === "none" &&
      r.base === fromMagpie(engine, r.model, "check", proxy.base).base &&
      trials[r.id]?.ok &&
      !routeIssue(r),
  );
  const available = installed(reports, engine);
  const pending = !!client && status === "scanning";
  const none = !!client && status === "missing";
  const manual =
    source === "api" ||
    (source === "client" && !choices.length && !nativeOnlyDefault(engine));
  const compatible = clientProtocol[engine];
  const fail = (text: string) => say({ text, error: true });
  const note = (text = "") => say({ text, error: false });
  function finish(r?: Route) {
    if (
      dirty &&
      !confirm("还没有将当前选择加入模型池，退出会放弃这部分更改。继续吗？")
    )
      return;
    try {
      savePrefs(draft);
      if (r) onUse(r);
      close();
    } catch {
      fail("无法保存设置，请先检查本机存储空间。");
    }
  }
  function reset(next: Engine, mode: Source | null, family?: Family) {
    if (dirty && !confirm("切换会清空正在编辑的新通道，继续吗？")) return;
    if (next === "direct" || !missingClients.includes(next)) showMissing(false);
    set({ ...initial(next), family });
    setSource(mode);
    select([]);
    setKey("");
    copy(false);
    note();
    switchTab("channels");
    document.querySelector(".channel-detail")?.scrollTo(0, 0);
  }
  function choose(next: Engine, family?: Family) {
    const mode =
      chosenSource === "magpie" && !!clientProtocol[next] ? "magpie" : null;
    reset(next, mode, family);
  }
  const display = (r: Route) =>
    draft[r.id]?.displayName?.trim() ||
    r.displayName?.trim() ||
    defaultTitle(r);
  async function remove(r: Route) {
    if (busy) return;
    lock(true);
    try {
      const title = display(r);
      if (!(await onDelete(r, title))) return;
      const next = { ...draft };
      delete next[r.id];
      edit(next);
      note(
        "已删除「" +
          title +
          "」。" +
          (!["client", "none"].includes(r.auth)
            ? "已清除该通道的本机密钥。"
            : ""),
      );
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  function restore(r: Route) {
    try {
      update(custom, [r]);
      note("已恢复「" + display(r) + "」，可再次选择。");
    } catch (e) {
      fail(String(e));
    }
  }
  function make(id: string): Route {
    const uuid = crypto.randomUUID();
    if (source === "api")
      return {
        ...form,
        provider: form.provider.trim(),
        base: form.base.trim().replace(/\/+$/, ""),
        model: id,
        id: uuid,
      };
    const r =
      source === "magpie"
        ? fromMagpie(engine, id, uuid, proxy.base)
        : fromClient(engine as Client, id, uuid);
    if (form.family) r.family = form.family;
    const name = choices.find((m) => m.id === id)?.name;
    if (form.displayName.trim()) r.displayName = form.displayName.trim();
    else if (name && name !== defaultTitle(r)) r.displayName = name;
    return r;
  }
  function alreadyInPool(id: string) {
    return current.some(
      (r) =>
        r.model === id &&
        r.auth === (source === "magpie" ? "none" : "client") &&
        (source !== "magpie" ||
          r.base === fromMagpie(engine, id, "check", proxy.base).base),
    );
  }
  async function add() {
    const ids = manual ? [form.model.trim()] : selected;
    if (!ids.length || !ids[0]) return fail("请选择模型或填写模型 ID。");
    if (
      source === "api" &&
      (!form.base.trim() ||
        !form.provider.trim() ||
        (!key.trim() && form.auth !== "none"))
    )
      return fail("请填写供应商名称、基址和所需密钥。");
    if (
      !manual &&
      (ids.some((id) => !choices.some((c) => c.id === id)) ||
        (source === "magpie" && proxy.status !== "online"))
    )
      return fail("模型目录已更新，请重新选择。");
    const pending = ids
      .map(make)
      .filter(
        (r) =>
          source === "api" || !current.some((item) => sameConnection(item, r)),
      );
    if (!pending.length) return fail("这些通道已在模型池中，可直接选择。");
    const created: Route[] = [];
    lock(true);
    try {
      for (const route of pending) {
        await invoke("route_secret", {
          route,
          secret: ["client", "none"].includes(route.auth) ? null : key.trim(),
        });
        created.push(route);
      }
      update([...custom, ...pending], pending);
      setKey("");
      set(initial(engine));
      select([]);
      note(
        "已加入 " +
          pending.length +
          " 个模型。可直接单聊，或在新建协作中选择这些通道。",
      );
    } catch (e) {
      for (const route of created)
        if (["bearer", "key", "gemini"].includes(route.auth))
          await invoke("route_secret", { route, secret: null }).catch(() => {});
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  const face = (family?: Family) => (
    <label>
      模型形象
      <select
        value={family || ""}
        onChange={(e) =>
          set({ ...form, family: (e.target.value as Family) || undefined })
        }
      >
        <option value="">自动识别</option>
        {familyIds.map((k) => (
          <option key={k} value={k}>
            {families[k].name}
          </option>
        ))}
      </select>
    </label>
  );
  const editName = (
    <label>
      模型显示名称（选填）
      <input
        maxLength={48}
        placeholder={
          defaultName(form.model || selected[0] || "") || "默认使用模型名称"
        }
        value={form.displayName}
        onChange={(e) => set({ ...form, displayName: e.target.value })}
      />
    </label>
  );
  const canPick =
    source === "api" ||
    source === "magpie" ||
    (!pending && available && status !== "login" && !nativeOnlyDefault(engine));
  return (
    <div className="shade">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="配置供应商"
        className="dialog agent-settings"
      >
        <header>
          <strong>供应商与 Agent</strong>
          <div className="tabs">
            <button
              disabled={busy}
              aria-pressed={tab === "channels"}
              onClick={() => switchTab("channels")}
            >
              执行通道
            </button>
            <button
              disabled={busy}
              aria-pressed={tab === "appearance"}
              onClick={() => switchTab("appearance")}
            >
              形象与名称
            </button>
          </div>
          <button className="done" disabled={busy} onClick={() => finish()}>
            保存并关闭
          </button>
        </header>
        {tab === "appearance" ? (
          <RouteAppearance
            routes={options}
            busy={busy}
            draft={draft}
            edit={edit}
            remove={remove}
            choose={(family) => choose(families[family].engine, family)}
          />
        ) : (
          <div className="connection-grid">
            <div className="agent-rail">
              <div className="rail-title">
                <b>本机 Agent</b>
                <small>
                  {detected} / {clientIds.length} 已检测
                </small>
              </div>
              <input
                type="search"
                aria-label="搜索 Agent"
                placeholder="搜索 Agent"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
              <div className="rail-filters" aria-label="按安装状态筛选">
                <button
                  aria-pressed={!missingOnly}
                  disabled={busy}
                  onClick={() => showMissing(false)}
                >
                  全部
                </button>
                <button
                  aria-pressed={missingOnly}
                  disabled={busy}
                  onClick={() => {
                    // Don't discard a channel draft when narrowing the rail.
                    if (!dirty && !none) {
                      const first = railItems.find(
                        (id) => id !== "direct" && missingClients.includes(id),
                      );
                      if (first) choose(first);
                    }
                    showMissing(true);
                  }}
                >
                  未安装 · {missingClients.length}
                </button>
              </div>
              <div className="rail-list">
                {!railItems.length && (
                  <small className="rail-empty">
                    {filter
                      ? "未找到匹配的 Agent"
                      : checking
                        ? "正在检测…"
                        : "没有标记为未安装的客户端"}
                  </small>
                )}
                {railItems.map((e) => {
                  const info = e === "direct" ? null : badge(e);
                  return (
                    <button
                      key={e}
                      className="cli-item"
                      aria-label={labels[e]}
                      data-client={e}
                      disabled={busy}
                      aria-pressed={engine === e}
                      onClick={() => {
                        if (engine !== e) choose(e);
                      }}
                    >
                      <ClientIcon engine={e} />
                      <span>{labels[e]}</span>
                      {info ? (
                        <small data-status={info.state}>{info.text}</small>
                      ) : (
                        <small>内置</small>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                className="recheck"
                disabled={busy || checking}
                onClick={() => {
                  note();
                  void refresh();
                }}
              >
                <ArrowsClockwise size={16} className={checking ? "turn" : ""} />
                {checking ? "检测中…" : "重新检测"}
              </button>
            </div>
            <section className="channel-detail">
              <div className="channel-title">
                <ClientIcon engine={engine} />
                <div>
                  <h2>
                    {labels[engine]}{" "}
                    {badgeInfo && (
                      <small data-status={badgeInfo.state}>
                        {badgeInfo.text}
                      </small>
                    )}
                  </h2>
                  <small>
                    {client
                      ? (report?.version
                          ? "v" + report.version.replace(/^v/, "") + " · "
                          : "") +
                        (extraHints[client] ||
                          "使用客户端自己的登录和默认配置。")
                      : "通过兼容接口发送消息，无需启动命令行工具。"}
                  </small>
                </div>
              </div>
              {client && (
                <AgentInstall
                  key={client}
                  client={client}
                  missing={none}
                  inventory={inventory}
                  busy={busy}
                  lock={lock}
                  done={(text, result) => {
                    if (result === "ok") showMissing(false);
                    say({ text, error: result === "error" });
                  }}
                />
              )}
              {client && (
                <div className="connection-audit" aria-label="登录与代理">
                  <div className="audit-actions">
                    <span>
                      {nativeChecked ? "本机通道" : "本机账号"}{" "}
                      <b data-status={nativeChecked ? "linked" : status}>
                        {nativeChecked ? "测试通过" : accountLabel(report)}
                      </b>
                    </span>
                    <span>
                      代理{" "}
                      <b
                        data-status={
                          proxyChecked
                            ? "linked"
                            : supportsProxy && available
                              ? "proxy"
                              : compatible
                                ? "missing"
                                : "detected"
                        }
                      >
                        {!compatible
                          ? "仅本机模式"
                          : pending
                            ? "检测中"
                            : !available
                              ? "客户端不可用"
                              : proxy.status === "online" && !online.length
                                ? "无模型"
                                : proxyChecked
                                  ? "Magpie 测试通过"
                                  : supportsProxy
                                    ? configuredProxy
                                      ? "Magpie 免登录"
                                      : binding?.state === "catalog"
                                        ? "已发现目录"
                                        : "未配置"
                                    : gatewayLabels[proxy.status]}
                      </b>
                    </span>
                    <button
                      disabled={checking || busy}
                      className="mini-check"
                      onClick={() => {
                        note();
                        void refresh(client);
                      }}
                      title={
                        inventory.checkedAt
                          ? "上次检测 " + inventory.checkedAt
                          : "检测当前客户端"
                      }
                    >
                      <ArrowsClockwise
                        className={checking ? "turn" : ""}
                        size={14}
                      />
                      {checking ? "正在检测" : "检查登录与代理"}
                    </button>
                  </div>
                  {binding && (
                    <div className="bound-route">
                      <span>
                        {linkedRoute ? (
                          <>
                            <b>
                              {binding.automatic
                                ? "自动路由当前指向"
                                : "当前代理模型"}
                            </b>{" "}
                            {linkedRoute.model}
                          </>
                        ) : binding.state === "changed" ? (
                          "本机设置与代理记录不一致，请核对 Magpie 的 Agent 配置。"
                        ) : binding.state === "catalog" ? (
                          "检测到 WorkBuddy 模型目录。请勾选要使用的模型并加入模型池。"
                        ) : proxy.status === "online" ? (
                          linked ? (
                            "检测到代理模型 " + linked + "。选择并加入后可用。"
                          ) : (
                            "Magpie 当前未提供已绑定的模型 " + binding.selected
                          )
                        ) : (
                          "网关尚未就绪，无法确认代理绑定。"
                        )}
                      </span>
                      {hasBinding &&
                        !linkedRoute &&
                        source === "magpie" &&
                        linked &&
                        !alreadyInPool(linked) &&
                        !selected.includes(linked) && (
                          <button
                            className="use-linked"
                            disabled={busy || checking}
                            onClick={() => {
                              setSource("magpie");
                              if (selected.length)
                                set({
                                  ...form,
                                  displayName: "",
                                  family: undefined,
                                });
                              select([...selected, linked]);
                              note();
                            }}
                          >
                            选中代理模型
                          </button>
                        )}
                      {linkedRoute && (
                        <button
                          className="use-linked"
                          disabled={busy}
                          onClick={() => finish(linkedRoute)}
                        >
                          用代理单聊
                        </button>
                      )}
                    </div>
                  )}
                  {inventory.customReady(engine) && (
                    <small>
                      另有自定义 API 通道，使用供应商认证，无需客户端账号。
                    </small>
                  )}
                </div>
              )}
              <div className="engine-line">
                <label htmlFor="engine-id">执行方式</label>
                <select
                  id="engine-id"
                  aria-label="执行方式"
                  value={engine}
                  disabled={busy}
                  onChange={(e) => choose(e.target.value as Engine)}
                >
                  {engineIds.map((id) => (
                    <option key={id} value={id}>
                      {labels[id]} · {clientProtocol[id] || "本机配置"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="source-tabs">
                {(["client", "magpie", "api"] as const)
                  .filter((k) => (k === "client" ? !!client : !!compatible))
                  .map((k) => (
                    <button
                      key={k}
                      aria-pressed={source === k}
                      disabled={busy}
                      onClick={() => {
                        if (k !== source) reset(engine, k, form.family);
                      }}
                    >
                      {titles[k]}
                    </button>
                  ))}
              </div>

              {scanError && <p role="alert">{scanError}</p>}
              {client && report?.status === "error" && (
                <p className="notice">
                  {report.hint || "客户端版本检查失败，请重新检测。"}
                </p>
              )}
              {client && source === "client" && (
                <>
                  {status === "login" && (
                    <p className="notice">
                      {report?.hint || "请登录后重新检测"}
                    </p>
                  )}
                  {report?.hint &&
                    (status === "authorized" || status === "detected") && (
                      <small>{report.hint}</small>
                    )}
                  {status === "detected" && report?.setup === false && (
                    <p className="notice">
                      未发现本机登录或模型配置。可以在终端登录、配置后复检，也可以先测试当前通道。
                    </p>
                  )}
                  {!pending && !none && (
                    <details className="launch" open={status === "login"}>
                      <summary>在 PowerShell 中启动或登录</summary>
                      <div>
                        <code>{launchCommand(client, report)}</code>
                        <button
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(
                                launchCommand(client, report),
                              );
                              copy(true);
                            } catch {
                              fail("请手动选中并复制启动命令。");
                            }
                          }}
                        >
                          <Copy size={15} />
                          {copied ? "已复制" : "复制"}
                        </button>
                      </div>
                      <small>
                        请在终端完成登录或配置，然后重新检测。不会自动读取终端输入的密钥。
                      </small>
                    </details>
                  )}
                  {pending && <small>正在检查客户端版本和可用目录…</small>}
                  {canPick && !choices.length && (
                    <small>
                      可以直接使用下方的默认通道。指定模型时请填写此客户端识别的名称或
                      ID。
                    </small>
                  )}
                </>
              )}
              {source === "magpie" && (
                <>
                  <div className="gateway-meta">
                    <b>
                      {proxy.status === "online"
                        ? proxy.base.slice(7, -3)
                        : "Magpie"}
                    </b>
                    <span>
                      {proxy.status === "online"
                        ? online.length + " 个指定模型"
                        : gatewayLabels[proxy.status]}
                    </span>
                  </div>
                  <small>
                    {proxy.status === "offline"
                      ? "请启动本机 Magpie 服务并重新检测。"
                      : proxy.status === "auth"
                        ? "网关需要认证，请检查本地访问设置，或在「自定义 API」中配置网关密钥。"
                        : proxy.status === "error"
                          ? "无法读取 Magpie 目录，请检查网关地址。"
                          : proxy.status === "loading"
                            ? "正在检查本机 Magpie…"
                            : !online.length
                              ? "当前目录为空。请在 Magpie 配置供应商后重新检测，或使用自定义 API。"
                              : "目录来自本机 Magpie。只会加入你勾选的模型，使用 " +
                                compatible +
                                " 协议。"}
                  </small>
                </>
              )}
              {source === "api" && (
                <>
                  <small>
                    此通道需要 {compatible}。请仅配置可信服务，远程服务须使用
                    HTTPS。
                  </small>
                  <div className="api-row">
                    <label>
                      供应商名称
                      <input
                        placeholder="例如 我的模型服务"
                        maxLength={40}
                        value={form.provider}
                        onChange={(e) =>
                          set({ ...form, provider: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      {isClaude
                        ? "Claude 服务根地址（不含 /v1）"
                        : isGoogle(engine)
                          ? "Gemini 根地址（不含 /v1beta）"
                          : "API 基址（通常含 /v1）"}
                      <input
                        placeholder={
                          isClaude || isGoogle(engine)
                            ? "https://provider.example"
                            : "https://provider.example/v1"
                        }
                        value={form.base}
                        onChange={(e) => {
                          set({ ...form, base: e.target.value });
                          setKey("");
                        }}
                      />
                    </label>
                  </div>
                  <div className="api-row">
                    <label>
                      认证
                      <select
                        value={form.auth}
                        onChange={(e) => {
                          set({
                            ...form,
                            auth: e.target.value as Route["auth"],
                          });
                          setKey("");
                        }}
                      >
                        {isGoogle(engine) ? (
                          <option value="gemini">Gemini API Key</option>
                        ) : (
                          <option value="bearer">Bearer Token</option>
                        )}
                        {isClaude && <option value="key">x-api-key</option>}
                        <option value="none">本机免密</option>
                      </select>
                    </label>
                    {form.auth !== "none" && (
                      <label>
                        API 密钥
                        <input
                          type="password"
                          autoComplete="off"
                          placeholder="密钥保存在系统凭据库"
                          value={key}
                          onChange={(e) => setKey(e.target.value)}
                        />
                      </label>
                    )}
                  </div>
                </>
              )}
              {canPick && choices.length > 0 && (
                <>
                  <div className="model-heading">
                    <b>
                      {source === "magpie"
                        ? "供应商模型"
                        : engine === "gemini"
                          ? "客户端模型"
                          : "账号模型"}{" "}
                      · {choices.length}
                    </b>
                    <small>可多选，已选 {selected.length}</small>
                  </div>
                  <div className="choice-grid">
                    {choices.map((m) => {
                      const used = alreadyInPool(m.id);
                      const active = selected.includes(m.id);
                      return (
                        <label
                          className="model-choice"
                          title={used ? "已在模型池 · " + m.id : m.id}
                          key={m.id}
                          data-linked={linked === m.id}
                          data-selected={active}
                          data-inpool={used}
                        >
                          <Portrait
                            route={{ engine, model: m.id, family: form.family }}
                            size={32}
                          />
                          <span>
                            <b>{m.name}</b>
                            <small>
                              {source === "magpie"
                                ? (linked === m.id ? "当前代理 · " : "") +
                                  providerName(m.id)
                                : m.id}
                            </small>
                          </span>
                          {used ? (
                            <small title="在模型池中">
                              <CheckCircle weight="fill" size={17} />
                            </small>
                          ) : (
                            <input
                              type="checkbox"
                              aria-label={"选择 " + m.id}
                              checked={active}
                              onChange={() => {
                                setSource(source);
                                select(
                                  active
                                    ? selected.filter((id) => id !== m.id)
                                    : [...selected, m.id],
                                );
                                note();
                                if (!active && selected.length)
                                  set({
                                    ...form,
                                    displayName: "",
                                    family: undefined,
                                  });
                              }}
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>
                </>
              )}
              {canPick && manual && (
                <label className="model-id">
                  模型 ID
                  <input
                    placeholder={
                      source === "client"
                        ? "客户端可用的模型名或别名"
                        : "供应商返回的完整模型 ID"
                    }
                    value={form.model}
                    onChange={(e) => {
                      setSource(source);
                      set({ ...form, model: e.target.value });
                    }}
                  />
                </label>
              )}
              {canPick && (manual || selected.length === 1) && (
                <div className="fields">
                  {editName}
                  {face(form.family)}
                </div>
              )}
              {canPick && (manual || !!choices.length) && (
                <button
                  className="new"
                  onClick={add}
                  disabled={
                    busy ||
                    (!manual &&
                      (!selected.length ||
                        (source === "magpie" && proxy.status !== "online")))
                  }
                >
                  <Plus size={16} />
                  {source === "api"
                    ? "保存新通道"
                    : selected.length
                      ? "加入模型池 · " + selected.length
                      : "加入模型池"}
                </button>
              )}
              {current.length > 0 && (
                <>
                  <div className="model-heading">
                    <b>已在模型池 · {current.length}</b>
                    <small>测试会发送随机短码，可能消耗额度</small>
                  </div>
                  {current.map((r) => {
                    const why = routeIssue(r);
                    const view = { ...r, ...draft[r.id] };
                    const result = trials[r.id];
                    return (
                      <div className="configured" key={r.id} data-route={r.id}>
                        <Portrait route={view} size={32} />
                        <div>
                          <b>{view.displayName || defaultTitle(r)}</b>
                          <small>
                            {describeRoute(r)}
                            {why ? " · " + why : ""}
                          </small>
                          {(testing === r.id || result) && (
                            <small
                              aria-live="polite"
                              className="test-report"
                              data-outcome={
                                testing === r.id
                                  ? "pending"
                                  : result.ok
                                    ? "ok"
                                    : "fail"
                              }
                            >
                              {testing === r.id ? "等待回复…" : result.message}
                            </small>
                          )}
                        </div>
                        <button
                          className="test-channel"
                          aria-label={"测试 " + defaultTitle(r)}
                          disabled={busy || !!why}
                          title={why || "仅发送一次随机短码"}
                          onClick={() => void onTest(r)}
                        >
                          测试
                        </button>
                        <button
                          disabled={busy || !!why}
                          onClick={() => finish(r)}
                        >
                          单聊
                        </button>
                        <button
                          className="delete-route"
                          aria-label={
                            "删除 " + display(r) + " · " + describeRoute(r)
                          }
                          title={"从模型池删除 " + display(r)}
                          disabled={busy}
                          onClick={() => void remove(r)}
                        >
                          删除
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
              {current.length === 0 && !pending && (
                <small className="pool-empty">此执行方式尚未加入模型池。</small>
              )}
              {[
                { list: hidden, title: "已删除 · 可恢复", undo: true },
                { list: extra, title: "目录中可直接选择", undo: false },
              ].map(
                ({ list, title, undo }) =>
                  list.length > 0 && (
                    <details
                      className="pool-fold"
                      key={engine + title}
                      data-restore={undo}
                    >
                      <summary>
                        {title} · {list.length}
                      </summary>
                      <small>
                        {undo
                          ? "恢复后可重新选择。原有项目成员和常用项需自行添加。"
                          : "这些通道由本机目录自动发现，会出现在单聊和添加成员列表。可删除不常用的通道。"}
                      </small>
                      {list.map((r) => (
                        <div
                          key={r.id}
                          className="configured"
                          data-route={r.id}
                        >
                          <Portrait
                            route={{ ...r, ...draft[r.id] }}
                            size={30}
                          />
                          <div>
                            <b>{display(r)}</b>
                            <small>
                              {describeRoute(r)} ·{" "}
                              {r.model === "@default" ? "默认模型" : r.model}
                            </small>
                          </div>
                          <button
                            className={undo ? "restore-route" : "delete-route"}
                            aria-label={
                              (undo ? "恢复 " : "删除 ") +
                              display(r) +
                              " · " +
                              describeRoute(r)
                            }
                            disabled={busy}
                            onClick={() => (undo ? restore(r) : void remove(r))}
                          >
                            {undo ? "恢复" : "删除"}
                          </button>
                        </div>
                      ))}
                    </details>
                  ),
              )}
              <small className="agent-footnote">
                {inventory.checkedAt &&
                  "上次检测 " + inventory.checkedAt + " · "}
                复检只检查配置和目录。账号状态待确认时，可点模型旁的「测试」验证实际回复。
              </small>
            </section>
          </div>
        )}
        {feedback.text && (
          <div
            className="dialog-feedback"
            role={feedback.error ? "alert" : "status"}
          >
            {feedback.text}
            <button aria-label="关闭提示" onClick={() => note()}>
              ×
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
export async function through(route: Route, messages: Message[]) {
  const start = Date.now();
  const text = await invoke<string>("route_chat", { route, messages });
  if (!text.trim()) throw Error("客户端未返回有效文本");
  return { text, elapsed: Date.now() - start, model: route.model };
}
