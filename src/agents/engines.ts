import installers from "./installers.json" with { type: "json" };
import { defaultName, familyFor, familyIds, type Family } from "./catalog.ts";

export const engines = {
  codex: "Codex",
  antigravity: "Antigravity",
  zcode: "ZCode",
  workbuddy: "WorkBuddy",
  dsh: "DSH",
  claude: "Claude Code",
  kimi: "Kimi Code",
  minimax: "MiniMax Code",
  qwen: "Qwen Code",
  gemini: "Gemini CLI",
  grok: "Grok Build",
  trae: "TRAE CLI",
  vibe: "Mistral Vibe",
  opencode: "OpenCode",
  pi: "Pi",
  copilot: "GitHub Copilot",
  qoder: "Qoder CLI",
  zulu: "百度 Zulu",
  cursor: "Cursor Agent",
  kiro: "Kiro CLI",
  perplexity: "Perplexity",
};
export type Client = keyof typeof engines;
export const labels = { ...engines, direct: "API 直连" };
export type Engine = keyof typeof labels;
export const clientIds = Object.keys(engines) as Client[];
export const engineIds = Object.keys(labels) as Engine[];
export const defaultFamily: Partial<Record<Client, Family>> = {
  zulu: "ernie",
  perplexity: "perplexity",
  codex: "gpt",
  antigravity: "gemini",
  zcode: "glm",
  workbuddy: "hunyuan",
  dsh: "deepseek",
  claude: "claude",
  kimi: "kimi",
  minimax: "minimax",
  gemini: "gemini",
  qwen: "qwen",
  grok: "grok",
  vibe: "mistral",
  trae: "doubao",
};
export const clientProtocol: Partial<Record<Engine, string>> = {
  grok: "OpenAI Chat Completions",
  antigravity: "Gemini API",
  gemini: "Gemini API",
  minimax: "OpenAI Chat Completions",
  direct: "OpenAI Chat Completions",
  codex: "OpenAI Responses",
  claude: "Anthropic Messages",
  workbuddy: "OpenAI Chat Completions",
  zcode: "OpenAI Chat Completions",
  dsh: "OpenAI Chat Completions",
  kimi: "OpenAI Chat Completions",
  qwen: "OpenAI Chat Completions",
  opencode: "OpenAI Chat Completions",
  pi: "OpenAI Chat Completions",
  vibe: "OpenAI Chat Completions",
  copilot: "OpenAI Chat Completions",
};
export const extraHints: Partial<Record<Client, string>> = {
  zulu: "百度文心快码 Zulu 使用 Ask 模式。登录后可用 zulu model list 查看模型显示名或 ID。",
  cursor:
    "使用 Cursor Agent 的 Ask 模式。登录后可用 cursor-agent models 查看账号支持的模型。",
  kiro: "使用 Kiro CLI 的非交互模式，不加载当前目录的工作区配置。请先使用 Kiro 账号登录。",
  perplexity:
    "使用 Perplexity Computer 云端临时会话。每次调用都将把当前文本发送到云端，可能消耗账户积分。",
  antigravity:
    "使用 Google 的 agy CLI。可选 Google 账号，或通过 Magpie 和第三方 Gemini API 指定模型。",
  gemini: "使用 Gemini CLI。本机目录来自客户端，实际权限由账号或供应商决定。",
  zcode: "本机模式使用 ZCode 当前配置。指定模型请切到 Magpie 或自定义 API。",
  dsh: "本机模式沿用 DSH 默认模型。第三方 DeepSeek 可以用自定义 API。",
  workbuddy:
    "调用 WorkBuddy 自带的 CodeBuddy CLI，也可使用独立安装的 CodeBuddy。本机登录与 Magpie 独立。",
  minimax:
    "本机模式使用 mcode 的账号或已配置的 provider/model。也可以使用 Magpie 或自定义 API。",
  qoder:
    "使用 Qoder 账号。第三方模型请先在 Qoder CLI 的 /model → Custom 中完成设置。",
  trae: "使用 TRAE CLI 账号。可在其 /model 列表确认该账号支持的模型。",
  opencode: "本机模式可填写 provider/model，或使用客户端默认值。",
  kimi: "使用本机配置时请填 Kimi Code 的模型别名。",
  copilot: "使用 GitHub Copilot CLI，登录和第三方 API 分开配置。",
  grok: "Grok Build 的代理模式仅放行指定模型的单次文本请求。本机模式可能另发标题和摘要请求。",
  vibe: "使用本机配置时请填 Mistral Vibe 的模型别名。",
};
export type Route = {
  family?: Family;
  displayName?: string;
  id: string;
  provider: string;
  engine: Engine;
  viaMagpie?: boolean;
  model: string;
  base: string;
  auth: "none" | "bearer" | "key" | "client" | "gemini";
  /** Optional runtime reasoning choice selected for a project member. */
  reasoning?: string;
};
export type Status =
  | "missing"
  | "scanning"
  | "detected"
  | "authorized"
  | "login"
  | "error";
export type Choice = { id: string; name: string };
export type Report = {
  status: Status;
  version?: string;
  catalog?: "account" | "client" | "config";
  hint?: string;
  models?: Choice[];
  setup?: boolean | null;
};
export type Reports = Partial<Record<Client, Report>>;
export type Preferences = Record<
  string,
  { displayName?: string; family?: Family }
>;
export const statusLabels: Record<Status, string> = {
  missing: "未找到",
  scanning: "检测中",
  detected: "已安装",
  authorized: "已登录",
  login: "需登录",
  error: "检测异常",
};
export function accountLabel(report?: Report) {
  if (!report) return statusLabels.scanning;
  if (report.status !== "detected") return statusLabels[report.status];
  if (report.setup === false) return "未见配置";
  if (report.setup === true) return "配置待验证";
  return "状态待确认";
}
export const magpie = "http://127.0.0.1:3425/v1";
export type Binding = {
  state: "active" | "changed" | "unavailable" | "catalog";
  selected: string;
  resolved?: string | null;
  automatic: boolean;
};
export type Gateway = {
  base: string;
  status: "online" | "loading" | "auth" | "offline" | "error";
  models: string[];
  bindings: Partial<Record<Client, Binding>>;
};
export const emptyGateway: Gateway = {
  base: magpie,
  status: "loading",
  models: [],
  bindings: {},
};
export const gatewayLabels = {
  online: "在线",
  loading: "检测中",
  auth: "需要网关认证",
  offline: "未连接",
  error: "目录不可读",
};
export type Credentials = Record<string, boolean>;
export const isGoogle = (e: Engine) => e === "antigravity" || e === "gemini";
export const magpieBase = (e: Engine, base = magpie) =>
  e === "claude" || isGoogle(e) ? base.slice(0, -3) : base;
export const isMagpie = (r: Route) =>
  r.viaMagpie || (r.auth === "none" && r.base === magpieBase(r.engine));
export const nativeOnlyDefault = (e: Engine) => e === "dsh" || e === "zcode";
export const installed = (reports: Reports, engine: Engine) => {
  if (engine === "direct") return true;
  const status = reports[engine]?.status;
  return !!status && status !== "missing" && status !== "error";
};
export function providerName(id: string) {
  const name = id.split("/")[0];
  return name === "workbuddy" ? "WorkBuddy" : name;
}
export function fromMagpie(
  engine: Engine,
  model: string,
  id: string,
  base = magpie,
): Route {
  return {
    id,
    engine,
    model,
    provider: providerName(model),
    base: magpieBase(engine, base),
    auth: "none",
    viaMagpie: true,
  };
}
// Older project snapshots, pinned routes and catalog previews may lack family.
// Keep the fallback purely visual: never change the requested model or engine.
type PortraitRoute = Pick<Route, "model"> &
  Partial<Pick<Route, "family" | "provider" | "engine" | "id" | "displayName">>;
export function portraitFamily(r?: PortraitRoute): Family | undefined {
  if (!r) return;
  const identified =
    r.family && familyIds.includes(r.family) ? r.family : familyFor(r.model);
  if (identified) return identified;
  if (
    r.engine === "workbuddy" ||
    r.id === "native-workbuddy" ||
    /^(?:work|code)buddy(?:[/:]|$)/i.test(r.model.trim()) ||
    /(?:^|\/)\s*(?:work|code)buddy\s*$/i.test(r.provider || "")
  )
    return "hunyuan";
}
// One logical native mode. Old route IDs still identify saved seats, bindings
// and conversation memory. Never match a gateway route by its display name.
export const ORCHESTRATOR_ID = "@orchestrator";
export const ORCHESTRATOR_TITLE = "编排模式（Orchestrator）";
export const ORCHESTRATOR_HINT =
  "主模型（规划）、子模型（执行）和各自的思考等级跟随 Antigravity 客户端。请在 agy 的 /model 中选择编排模式并调整。";
export function isOrchestratorModel(model: string) {
  return /^(?:@orchestrator|gemini-pro-orchestrator(?:-neon)?|Orchestrator \((?:Neon|Carbon)\))$/i.test(model);
}
export function clientModelId(engine: Client, model: string) {
  return engine === "antigravity" && isOrchestratorModel(model) ? ORCHESTRATOR_ID : model;
}
export function isAntigravityOrchestrator(r: Route) {
  return r.engine === "antigravity" && r.auth === "client" && isOrchestratorModel(r.model);
}
export function requestRoute(r: Route): Route {
  return isAntigravityOrchestrator(r) && r.reasoning !== undefined
    ? { ...r, reasoning: undefined }
    : r;
}
export function orchestratorOptions(routes: Route[], selected?: Route) {
  const preferred = selected && isAntigravityOrchestrator(selected)
    ? routes.find((r) => r.id === selected.id && isAntigravityOrchestrator(r))
    : undefined;
  const keep = preferred ?? routes.find(isAntigravityOrchestrator);
  return keep ? routes.filter((r) => r === keep || !isAntigravityOrchestrator(r)) : routes;
}
export function fromClient(engine: Client, model: string, id: string): Route {
  model = clientModelId(engine, model);
  return {
    id,
    engine,
    model,
    provider: "本机账号",
    base: "",
    auth: "client",
    family: familyFor(model) || defaultFamily[engine],
  };
}
export function defaultTitle(r: Route) {
  if (isAntigravityOrchestrator(r)) return ORCHESTRATOR_TITLE;
  return r.model === "@default"
    ? labels[r.engine] + " 默认"
    : defaultName(r.model);
}
const ANTIGRAVITY_REASONING_LABEL_SUFFIX =
  /\s*\((?:none|minimal|low|medium|high|xhigh|max|ultra)\)\s*$/i;
const ANTIGRAVITY_REASONING_ID_SUFFIX =
  /[-_](?:none|minimal|low|medium|high|xhigh|max|ultra)$/i;
export function hideAntigravityReasoning(value: string) {
  const stripped = value
    .replace(ANTIGRAVITY_REASONING_LABEL_SUFFIX, "")
    .replace(ANTIGRAVITY_REASONING_ID_SUFFIX, "")
    .trim();
  return stripped || value;
}
export function displayRouteTitle(r: Route) {
  const value = r.displayName?.trim() || defaultTitle(r);
  if (isAntigravityOrchestrator(r) && (isOrchestratorModel(value) || value === "Gemini Orchestrator"))
    return ORCHESTRATOR_TITLE;
  return r.engine === "antigravity" ? hideAntigravityReasoning(value) : value;
}
export function routeModelLabel(r: Route) {
  return isAntigravityOrchestrator(r) ? "跟随客户端配置" : r.model;
}
export function displayRouteModel(r: Route) {
  return r.engine === "antigravity"
    ? hideAntigravityReasoning(routeModelLabel(r))
    : r.model;
}
export function modelDisplayKey(r: Route) {
  if (isAntigravityOrchestrator(r)) return ORCHESTRATOR_ID;
  if (r.engine !== "antigravity" || r.model === "@default") return r.id;
  return JSON.stringify([
    r.engine,
    r.auth,
    r.base,
    hideAntigravityReasoning(r.model).toLowerCase(),
  ]);
}
export type ModelDisplayEntry = { route: Route; selected?: boolean };
/**
 * Collapse native orchestration aliases and variants differing only in effort.
 * If the same visible model is both available and already selected, keep the
 * selected entry so removing it still targets the route the user sees.
 */
export function uniqueModelEntries<T extends ModelDisplayEntry>(entries: readonly T[]) {
  const byModel = new Map<string, T>();
  for (const entry of entries) {
    const key = modelDisplayKey(entry.route);
    const previous = byModel.get(key);
    if (!previous || (!previous.selected && entry.selected)) byModel.set(key, entry);
  }
  return [...byModel.values()];
}
export function uniqueModelRoutes(routes: readonly Route[]) {
  return uniqueModelEntries(routes.map((route) => ({ route }))).map(({ route }) => route);
}
export function describeRoute(r: Route) {
  return [
    labels[r.engine],
    r.auth === "client"
      ? r.engine === "perplexity"
        ? "云端会话"
        : "本机配置"
      : isMagpie(r)
        ? "Magpie" + (labels[r.engine] === r.provider ? "" : " / " + r.provider)
        : r.provider,
  ].join(" · ");
}
// Use the same identity as sameConnection for directory indexes. Names are editable.
export function connectionKey(r: Route) {
  return JSON.stringify([r.engine, r.auth, r.model, r.base]);
}
export function catalogKey(r: Route) {
  return isAntigravityOrchestrator(r) ? ORCHESTRATOR_ID : connectionKey(r);
}
export function sameConnection(a: Route, b: Route) {
  return (
    a.engine === b.engine &&
    a.auth === b.auth &&
    a.model === b.model &&
    a.base === b.base
  );
}
export function disabledReason(
  r: Route,
  reports: Reports,
  proxy: Gateway,
  credentials: Credentials = {},
) {
  if (r.engine !== "direct") {
    const status = reports[r.engine]?.status;
    if (!status || status === "scanning") return "正在检测客户端";
    if (status === "missing") return "未找到 " + labels[r.engine];
    if (status === "error") return "客户端自检异常";
    if (r.auth === "client" && status === "login")
      return canProxy(r.engine, proxy)
        ? "本机账号未登录，可选 Magpie"
        : "请先登录 " + labels[r.engine];
    const list = reports[r.engine]?.models;
    if (
      r.auth === "client" &&
      r.model !== "@default" &&
      (reports[r.engine]?.catalog ?? "account") === "account" &&
      list?.length &&
      !list.some((m) => m.id === r.model || (isAntigravityOrchestrator(r) && isOrchestratorModel(m.id)))
    )
      return "当前账号目录中没有此模型";
  }
  if (isMagpie(r)) {
    if (proxy.status !== "online")
      return "Magpie " + gatewayLabels[proxy.status];
    if (r.base !== magpieBase(r.engine, proxy.base))
      return "网关地址已变化，请重选通道";
    if (
      r.id.startsWith("linked-") &&
      r.engine !== "direct" &&
      proxy.bindings[r.engine]?.resolved !== r.model
    )
      return "代理绑定已变化，请重新选取";
    if (!proxy.models.includes(r.model)) return "Magpie 未提供此模型";
  }
  if (credentials[r.id] === false) return "系统凭据缺失，请重新配置";
  return "";
}
export function canProxy(engine: Engine, proxy: Gateway) {
  return (
    !!clientProtocol[engine] &&
    proxy.status === "online" &&
    proxy.models.length > 0
  );
}
// Magpie's catalog and its live bindings are discovery information only.
// A proxy channel is selectable after the user saves it in the provider panel.
export function quickRoutes(reports: Reports): Route[] {
  return clientIds
    .filter((engine) => installed(reports, engine))
    .map((engine) => fromClient(engine, "@default", "native-" + engine));
}
// Installation paths and the Node executable stay in the desktop process.
export function launchCommand(engine: Client) {
  return installers[engine].launch;
}
