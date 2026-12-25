import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowsClockwise,
  TerminalWindow,
  Copy,
  PlugsConnected,
  Plus,
} from "@phosphor-icons/react";
import { families, familyIds, defaultName, type Family } from "./catalog";
import { ChannelChoices, type ModelCard } from "./ChannelChoices";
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
  labels,
  engineIds,
  clientIds,
  extraHints,
  launchCommand,
  fromClient,
  fromMagpie,
  nativeOnlyDefault,
  isMagpie,
  sameConnection,
  connectionKey,
  accountLabel,
  installed,
  isGoogle,
} from "./engines";
export type { Route } from "./engines";
type Source = "client" | "magpie" | "api";
const titles = { client: "本机配置", magpie: "Magpie", api: "自定义 API" };
type RemoteProviderDraft = {
  location: "local" | "remote";
  profile: string;
  root: string;
  cwd: string;
  command: string;
  model: string;
  listCommand: string;
  configFile: string;
  remoteModels?: string[];
};
type RemoteProfile = { alias: string; hostName: string; user: string };
const remoteProviderKey = "agentschat.remote-agent-config.1";
function loadRemoteProvider(): RemoteProviderDraft {
  try {
    const value = JSON.parse(localStorage.getItem(remoteProviderKey) || "null");
    if (value && typeof value === "object")
      return {
        location: value.location === "remote" ? "remote" : "local",
        profile: typeof value.profile === "string" ? value.profile : "",
        root: typeof value.root === "string" ? value.root : "~",
        cwd: typeof value.cwd === "string" ? value.cwd : "~",
        command: typeof value.command === "string" ? value.command : "",
        model: typeof value.model === "string" ? value.model : "",
        listCommand: typeof value.listCommand === "string" ? value.listCommand : "",
        configFile: typeof value.configFile === "string" ? value.configFile : "",
        remoteModels: Array.isArray(value.remoteModels) ? value.remoteModels.filter((item: unknown): item is string => typeof item === "string") : [],
      };
  } catch {}
  return { location: "local", profile: "", root: "~", cwd: "~", command: "", model: "", listCommand: "", configFile: "", remoteModels: [] };
}
function RemoteProviderConfig() {
  const [draft, setDraft] = useState<RemoteProviderDraft>(loadRemoteProvider);
  const [profiles, setProfiles] = useState<RemoteProfile[]>([]);
  const [message, setMessage] = useState("");
  const [remoteModels, setRemoteModels] = useState<string[]>(() => loadRemoteProvider().remoteModels || []);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void invoke<RemoteProfile[]>("ssh_profiles", { configFile: draft.configFile.trim() || null })
      .then((items) => {
        setProfiles(items);
        if (!draft.profile && items[0]) setDraft((current) => ({ ...current, profile: items[0].alias }));
      })
      .catch(() => setProfiles([]));
  }, [draft.configFile]);
  function patch(next: Partial<RemoteProviderDraft>) {
    setDraft((current) => {
      const value = { ...current, ...next };
      localStorage.setItem(remoteProviderKey, JSON.stringify(value));
      return value;
    });
  }
  async function testSsh() {
    if (!draft.profile || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<{ ready: boolean; elapsedMs: number }>("ssh_test", { profile: draft.profile });
      setMessage(result.ready ? `SSH 连接通过 · ${result.elapsedMs} ms` : "SSH 连接未确认");
    } catch (e) { setMessage(`SSH 连接失败 · ${String(e)}`); }
    finally { setBusy(false); }
  }
  async function testCli() {
    if (!draft.profile || !draft.root.trim() || !draft.cwd.trim() || busy) return;
    setBusy(true);
    setMessage("");
    const command = draft.command.trim()
      ? draft.command.trim().split("{model}").join(draft.model.trim() || "default")
      : "echo AgentsChat-CLI-ready";
    try {
      const result = await invoke<{ ok: boolean; stdout: string; stderr: string; exitCode: number }>("ssh_exec", {
        profile: draft.profile,
        root: draft.root.trim(),
        cwd: draft.cwd.trim(),
        command,
        access: "read",
        timeoutSeconds: 30,
      });
      setMessage(result.ok ? `CLI 连接通过 · ${result.stdout.trim() || command}` : `CLI 测试失败 · ${result.stderr || `退出码 ${result.exitCode}`}`);
    } catch (e) { setMessage(`CLI 测试失败 · ${String(e)}`); }
    finally { setBusy(false); }
  }
  async function discoverModels() {
    if (!draft.profile || !draft.root.trim() || !draft.cwd.trim() || !draft.listCommand.trim() || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await invoke<{ ok: boolean; stdout: string; stderr: string; exitCode: number }>("ssh_exec", { profile: draft.profile, root: draft.root.trim(), cwd: draft.cwd.trim(), command: draft.listCommand.trim(), access: "read", timeoutSeconds: 30 });
      if (!result.ok) throw Error(result.stderr || `退出码 ${result.exitCode}`);
      const values = result.stdout.split(/\r?\n|,|\s+/).map((value) => value.trim()).filter((value) => value && value.length < 160 && !/^(model|models|id|name|[-_=]+)$/i.test(value));
      const discovered = [...new Set(values)].slice(0, 100);
      setRemoteModels(discovered);
      patch({ remoteModels: discovered });
      setMessage(`已读取远端模型目录 · ${new Set(values).size} 项`);
    } catch (e) { setMessage(`读取模型目录失败 · ${String(e)}`); }
    finally { setBusy(false); }
  }
  return <section className="remote-provider-config" aria-label="SSH 远端 Agent 配置">
    <div className="inline spaced"><b>执行位置</b><select aria-label="Agent 执行位置" value={draft.location} onChange={(e) => patch({ location: e.target.value as "local" | "remote" })}><option value="local">本机 Agent</option><option value="remote">SSH 远端 Agent</option></select></div>
    {draft.location === "remote" && <>
      <p className="caption">为远端窗口保存连接、工作目录、CLI 命令和模型。项目中仍可按工作流重新选择成员。</p>
      <label>SSH Host<select aria-label="远端 Agent SSH Host" value={draft.profile} onChange={(e) => patch({ profile: e.target.value })}><option value="">选择 SSH Host</option>{profiles.map((item) => <option key={item.alias} value={item.alias}>{item.alias} · {item.user}@{item.hostName}</option>)}</select></label>
      <label>SSH 配置文件<input aria-label="远端 Agent SSH 配置文件" value={draft.configFile} placeholder="默认 ~/.ssh/config" onChange={(e) => patch({ configFile: e.target.value })} /></label>
      <div className="remote-provider-grid"><label>项目根目录<input aria-label="远端 Agent 项目根目录" value={draft.root} onChange={(e) => patch({ root: e.target.value })} /></label><label>当前目录<input aria-label="远端 Agent 当前目录" value={draft.cwd} onChange={(e) => patch({ cwd: e.target.value })} /></label></div>
      <label>远端 CLI 命令<input aria-label="远端 Agent CLI 命令" value={draft.command} placeholder="例如 codex exec --model {model}" onChange={(e) => patch({ command: e.target.value })} /></label>
      <label>远端模型 ID<input aria-label="远端 Agent 模型 ID" value={draft.model} placeholder="例如 gpt-6.3-astra" onChange={(e) => patch({ model: e.target.value })} /></label>
      <label>远端模型目录命令<input aria-label="远端 Agent 模型目录命令" value={draft.listCommand} placeholder="可选，例如 codex models" onChange={(e) => patch({ listCommand: e.target.value })} /></label>
      {!!remoteModels.length && <label>已发现的远端模型<select aria-label="已发现的远端模型" value={draft.model} onChange={(e) => patch({ model: e.target.value })}><option value="">选择远端模型</option>{remoteModels.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>}
      <div className="inline remote-ssh-actions"><button className="soft" disabled={!draft.profile || busy} onClick={() => void testSsh()}>测试 SSH</button><button className="soft" disabled={!draft.profile || !draft.root.trim() || !draft.cwd.trim() || busy} onClick={() => void testCli()}>测试 CLI</button><button className="soft" disabled={!draft.profile || !draft.root.trim() || !draft.cwd.trim() || !draft.listCommand.trim() || busy} onClick={() => void discoverModels()}>读取远端模型</button>{message && <small role="status">{message}</small>}</div>
    </>}
  </section>;
}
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
    <span className="cli-icon">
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
  discovered,
  close,
  inventory,
  options,
  onUse,
  initialEngine,
  onTest,
  stopTest,
  testing,
  trials,
}: {
  prefs: Preferences;
  savePrefs: (p: Preferences) => void;
  custom: Route[];
  update: (routes: Route[], added: Route[]) => void;
  onDelete: (
    route: Route,
    label: string,
    fromCheckbox?: boolean,
  ) => Promise<boolean>;
  discovered: Route[];
  close: () => void;
  inventory: Inventory;
  options: Route[];
  onUse: (r: Route, preview?: boolean) => void;
  initialEngine: Engine;
  onTest: (r: Route, preview?: boolean) => Promise<void>;
  stopTest: () => void;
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
    (supportsProxy &&
      (configuredProxy || binding?.state === "catalog") &&
      !(
        status === "authorized" ||
        (status === "scanning" &&
          report?.catalog === "account" &&
          report.models?.length)
      ));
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
    form.displayName
  );
  const current = options
    .filter((r) => r.engine === engine)
    .sort((a, b) => Number(b.model === linked) - Number(a.model === linked));
  const nativeList = discovered.filter((r) => r.engine === engine);
  const linkedRoute = current.find(
    (r) =>
      r.model === linked &&
      r.auth === "none" &&
      r.base === fromMagpie(engine, r.model, "check", proxy.base).base &&
      !routeIssue(r),
  );
  const available = installed(reports, engine);
  const pending = !!client && status === "scanning";
  const none = !!client && status === "missing";
  const manual =
    source === "api" || (source === "client" && !nativeOnlyDefault(engine));
  const compatible = clientProtocol[engine];
  const fail = (text: string) => say({ text, error: true });
  const note = (text = "") => say({ text, error: false });
  function finish(r?: Route, preview = false) {
    if (dirty && !confirm("手填通道尚未保存。继续并放弃这些输入吗？")) return;
    try {
      savePrefs(draft);
      if (r) onUse(r, preview);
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
    setKey("");
    copy(false);
    note();
    switchTab("channels");
    document.querySelector(".channel-detail")?.scrollTo(0, 0);
  }
  function choose(next: Engine, family?: Family) {
    reset(next, null, family);
  }
  const display = (r: Route) =>
    draft[r.id]?.displayName?.trim() ||
    r.displayName?.trim() ||
    defaultTitle(r);
  async function remove(r: Route, reversible = false) {
    if (busy) return;
    lock(true);
    try {
      const title = display(r);
      if (!(await onDelete(r, title, reversible))) return;
      const next = { ...draft };
      delete next[r.id];
      edit(next);
      if (reversible) {
        note();
        return;
      }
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
    const r = fromClient(engine as Client, id, uuid);
    if (form.family) r.family = form.family;
    if (form.displayName.trim()) r.displayName = form.displayName.trim();
    return r;
  }
  // Keep previews stable while typing, toggling other rows and awaiting tests.
  const gatewayRows = useMemo(
    () =>
      online.map((id) =>
        fromMagpie(engine, id, crypto.randomUUID(), proxy.base),
      ),
    [engine, online, proxy.base],
  );
  const nativeChecked = nativeList.some(
    (r) => r.auth === "client" && trials[r.id]?.ok && !routeIssue(r),
  );
  const proxyChecked = [...current, ...gatewayRows].some(
    (r) =>
      r.auth === "none" &&
      r.base === fromMagpie(engine, r.model, "check", proxy.base).base &&
      trials[r.id]?.ok &&
      !routeIssue(r),
  );
  const listedModels = new Set(choices.map((c) => c.id));
  const candidates =
    source === "magpie"
      ? gatewayRows
      : source === "client"
        ? nativeList.filter(
            (r) => r.model !== "@default" && listedModels.has(r.model),
          )
        : [];
  const cards: ModelCard[] = [];
  const describe = (r: Route, selected: boolean, listed: boolean) => {
    const route = { ...r, ...draft[r.id] };
    cards.push({
      route,
      selected,
      listed,
      reason: routeIssue(r),
      linked:
        source === "magpie" &&
        r.model === linked &&
        r.base === fromMagpie(engine, r.model, "check", proxy.base).base,
    });
  };
  const defaultRow = nativeList.find((r) => r.model === "@default");
  if (defaultRow)
    describe(
      defaultRow,
      current.some((r) => r.id === defaultRow.id),
      true,
    );
  const savedHere = current.filter(
    (r) =>
      r.model !== "@default" &&
      (source === "client"
        ? r.auth === "client"
        : source === "magpie"
          ? isMagpie(r)
          : r.auth !== "client" && !isMagpie(r)),
  );
  const savedByConnection = new Map(
    savedHere.map((r) => [connectionKey(r), r]),
  );
  const shown = new Set<string>();
  for (const preview of candidates) {
    const known = savedByConnection.get(connectionKey(preview));
    if (known) shown.add(known.id);
    describe(known ?? preview, !!known, true);
  }
  // Unavailable and manually added entries still have a removal control.
  for (const r of savedHere) if (!shown.has(r.id)) describe(r, true, false);
  const heading =
    source === "magpie"
      ? "供应商模型"
      : source === "api"
        ? "自定义模型"
        : report?.catalog === "config"
          ? "已配置模型"
          : report?.catalog === "client"
            ? "客户端型号"
            : report?.models?.length
              ? "账号模型"
              : "本机模型";
  function toggleCard(card: ModelCard) {
    if (busy) return;
    setSource(source);
    const { route: r, selected, listed } = card;
    if (selected) return void remove(r, listed);
    try {
      update(r.model === "@default" ? custom : [...custom, r], [r]);
      note();
    } catch (e) {
      fail(String(e));
    }
  }
  async function add() {
    if (busy) return;
    const id = form.model.trim();
    if (!id || id === "@default") return fail("请填写具体的模型 ID。");
    if (
      source === "api" &&
      (!form.base.trim() ||
        !form.provider.trim() ||
        (!key.trim() && form.auth !== "none"))
    ) {
      return fail("请填写供应商名称、基址和所需密钥。");
    }
    const route = make(id);
    if (source !== "api" && current.some((r) => sameConnection(r, route)))
      return fail("此型号已在模型池中。");
    const secret = !["client", "none"].includes(route.auth);
    lock(true);
    let saved = false;
    try {
      await invoke("route_secret", {
        route,
        secret: secret ? key.trim() : null,
      });
      saved = true;
      update([...custom, route], [route]);
      setKey("");
      set(initial(engine));
      note("已加入「" + display(route) + "」。");
    } catch (e) {
      if (saved && secret)
        await invoke("route_secret", { route, secret: null }).catch(() => {});
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  async function openTerminal(client: Client) {
    if (busy) return;
    lock(true);
    try {
      await invoke("open_agent_console", { engine: client });
      note("已启动 " + labels[client] + "。操作完成后，点「检查登录与代理」。");
    } catch (e) {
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
        placeholder={defaultName(form.model) || "默认使用模型名称"}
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
          {testing && (
            <button className="soft" onClick={stopTest}>
              停止测试
            </button>
          )}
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
                          "已检测到 WorkBuddy 模型目录，可在 Magpie 页勾选。"
                        ) : proxy.status === "online" ? (
                          linked ? (
                            "已绑定 " + linked + "，勾选后加入模型池。"
                          ) : (
                            "Magpie 当前未提供已绑定的模型 " + binding.selected
                          )
                        ) : (
                          "网关尚未就绪，无法确认代理绑定。"
                        )}
                      </span>
                      {hasBinding && !linkedRoute && source !== "magpie" && (
                        <button
                          className="use-linked"
                          disabled={busy || checking}
                          onClick={() => reset(engine, "magpie")}
                        >
                          查看代理模型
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
              <RemoteProviderConfig />
              <div className="source-tabs">
                {(["client", "magpie", "api"] as const)
                  .filter((k) => (k === "client" ? !!client : !!compatible))
                  .map((k) => (
                    <button
                      key={k}
                      aria-label={titles[k]}
                      aria-pressed={source === k}
                      disabled={busy}
                      onClick={() => {
                        if (k !== source) reset(engine, k, form.family);
                        else setSource(k);
                      }}
                    >
                      {titles[k]}
                      {k === "client" && !!report?.models?.length && (
                        <span className="source-count">
                          {report.models.length}
                        </span>
                      )}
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
                      <summary>在终端启动或登录</summary>
                      <div>
                        <code>{launchCommand(client)}</code>
                        <button
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(
                                launchCommand(client),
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
                        <button
                          className="open-cli"
                          disabled={busy || !available}
                          onClick={() => void openTerminal(client)}
                          title="用检测到的客户端打开独立终端"
                        >
                          <TerminalWindow size={15} />
                          在终端启动
                        </button>
                      </div>
                      <small>
                        命令未加入 PATH
                        时，可直接点「在终端启动」。完成登录后重新检测。
                      </small>
                    </details>
                  )}
                  {pending && <small>正在检查客户端版本和可用目录…</small>}
                  {canPick && !choices.length && (
                    <small>
                      可使用默认配置，或手填客户端支持的模型 ID 或别名。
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
              {canPick && manual && (
                <details
                  className="manual-model"
                  open={
                    source === "api" ||
                    !choices.length ||
                    !!form.family ||
                    !!form.model ||
                    !!form.displayName
                  }
                  key={engine + source}
                >
                  <summary>手动填写模型 ID</summary>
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
                  <div className="fields">
                    {editName}
                    {face(form.family)}
                  </div>
                  <button className="new" onClick={add} disabled={busy}>
                    <Plus size={16} />
                    {source === "api" ? "保存新通道" : "添加手填模型"}
                  </button>
                </details>
              )}
              <ChannelChoices
                key={engine + "/" + source}
                heading={heading}
                engine={engine}
                cards={cards}
                busy={busy}
                testing={testing}
                trials={trials}
                toggle={toggleCard}
                test={({ route, selected }) => void onTest(route, !selected)}
                chat={({ route, selected }) => finish(route, !selected)}
              />
              <small className="agent-footnote">
                {inventory.checkedAt &&
                  "上次检测 " + inventory.checkedAt + " · "}
                勾选即加入，取消勾选即移除。测试和单聊不改变选中状态。测试会发送短码，可能消耗额度。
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
export async function through(
  route: Route,
  messages: Message[],
  requestId: string,
  signal?: AbortSignal,
) {
  const start = Date.now();
  signal?.throwIfAborted();
  let text: string;
  let finished = false;
  let retry = 0;
  // A click can race registration of an asynchronous Tauri command.
  const cancel = async () => {
    const stopped = await invoke<boolean>("route_cancel", {
      id: requestId,
    }).catch(() => false);
    if (!stopped && !finished) retry = window.setTimeout(cancel, 150);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    text = await invoke<string>("route_chat", { route, messages, requestId });
    signal?.throwIfAborted();
  } finally {
    finished = true;
    window.clearTimeout(retry);
    signal?.removeEventListener("abort", cancel);
  }
  if (!text.trim()) throw Error("客户端未返回有效文本");
  return { text, elapsed: Date.now() - start, model: route.model };
}
