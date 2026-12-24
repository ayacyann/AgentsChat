import { models, type Model } from "./workbuddy.ts";
import { defaultName, familyFor, type Family } from "./catalog.ts";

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
export const commandNames: Record<Client, string> = {
  zulu: "zulu",
  cursor: "cursor-agent",
  kiro: "kiro-cli",
  perplexity: "perplexity",
  codex: "codex",
  antigravity: "agy",
  zcode: "zcode",
  workbuddy: "codebuddy",
  dsh: "dsh",
  claude: "claude",
  kimi: "kimi",
  minimax: "mcode",
  qwen: "qwen",
  gemini: "gemini",
  grok: "grok",
  trae: "traecli",
  vibe: "vibe",
  opencode: "opencode",
  pi: "pi",
  copilot: "copilot",
  qoder: "qodercli",
};
export const defaultFamily: Partial<Record<Client, Family>> = {
  zulu: "ernie",
  perplexity: "perplexity",
  codex: "gpt",
  antigravity: "gemini",
  zcode: "glm",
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
};
export type Slots = Record<Model, Route>;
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
  path?: string;
  host?: string;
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
export const preset: Route[] = models.map((model, i) => ({
  id: "magpie-" + i,
  provider: "WorkBuddy",
  engine: "direct",
  base: magpie,
  auth: "none",
  model,
}));
export const dsh: Route = { ...preset[0], engine: "dsh", id: "dsh-flash" };
export const defaults: Slots = {
  [models[0]]: preset[0],
  [models[1]]: preset[1],
};
export const builtin = (route: Route) =>
  preset.some(
    (r) =>
      r.id === route.id &&
      r.model === route.model &&
      r.engine === route.engine &&
      route.base === r.base &&
      route.auth === r.auth,
  );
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
export function fromClient(engine: Client, model: string, id: string): Route {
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
  return r.model === "@default"
    ? labels[r.engine] + " 默认"
    : defaultName(r.model);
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
      list?.length &&
      !list.some((m) => m.id === r.model)
    )
      return "当前账号目录中没有此模型";
  }
  if (isMagpie(r)) {
    if (proxy.status !== "online")
      return "Magpie " + gatewayLabels[proxy.status];
    if (r.base !== magpieBase(r.engine, proxy.base))
      return "网关地址已变化，请重选通道";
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
// Use a short, deterministic UI key so a changed binding doesn't inherit
// the old portrait, label or test result. Identity still checks every field.
export function linkedId(engine: Client, model: string, base: string) {
  let n = 0;
  for (const c of base + "|" + model)
    n = (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0;
  return "linked-" + engine + "-" + n.toString(36);
}
export function quickRoutes(
  reports: Reports,
  proxy = emptyGateway,
  custom: Route[] = [],
): Route[] {
  const list: Route[] = [...preset, dsh].map((r) =>
    fromMagpie(r.engine, r.model, r.id, proxy.base),
  );
  for (const e of ["workbuddy", "zcode"] as const) {
    if (installed(reports, e))
      for (const id of models) {
        if (e === "zcode" && id === models[0]) continue;
        list.push(
          fromMagpie(
            e,
            id,
            "quick-" + e + "-" + (id === models[1] ? "glm" : "deepseek"),
            proxy.base,
          ),
        );
      }
  }
  for (const engine of clientIds) {
    const report = reports[engine];
    if (!installed(reports, engine) || !report) continue;
    const id = proxy.bindings[engine]?.resolved;
    if (id && canProxy(engine, proxy) && proxy.models.includes(id)) {
      const bound = fromMagpie(
        engine,
        id,
        linkedId(engine, id, proxy.base),
        proxy.base,
      );
      if (![...list, ...custom].some((r) => sameConnection(r, bound)))
        list.push(bound);
    }
    list.push(fromClient(engine, "@default", "native-" + engine));
  }
  return list;
}
export function launchCommand(engine: Client, report?: Report) {
  const quote = (name: string) => "'" + name.replace(/'/g, "''") + "'";
  const args = [
    "minimax",
    "codex",
    "antigravity",
    "qoder",
    "trae",
    "grok",
    "kimi",
    "copilot",
    "zcode",
    "zulu",
    "cursor",
    "kiro",
    "perplexity",
  ].includes(engine)
    ? " login"
    : engine === "claude" || engine === "opencode"
      ? " auth login"
      : "";
  if (!report?.path) return commandNames[engine] + args;
  if (engine === "dsh" && report.path.endsWith("DeepSeek Harness.exe"))
    return "& " + quote(report.path);
  return (
    "& " +
    (report.host ? quote(report.host) + " " : "") +
    quote(report.path) +
    args
  );
}
