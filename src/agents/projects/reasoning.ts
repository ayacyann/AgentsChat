import { invoke } from "@tauri-apps/api/core";
import { isAntigravityOrchestrator, ORCHESTRATOR_HINT, type Route } from "../engines.ts";

export type ReasoningChoice = { value: string; label: string };
export type ReasoningMeta = {
  choices: ReasoningChoice[];
  locked: boolean;
  source: "catalog" | "manual" | "unavailable";
  observed?: boolean;
};
type RuntimeModelOptions = {
  reasoning?: ReasoningChoice[];
  reasoningLocked?: boolean;
  observed?: boolean;
};

// The model catalog is loaded while the project model pool is rendered. Keep
// the result shared by the editor and workspace so launching a task does not
// cause a second probe for the same runtime/model pair.
const reasoningMetaCache = new Map<string, Promise<ReasoningMeta>>();

export const DEFAULT_REASONING = "high";
export const FOLLOW_MODEL_DEFAULT: ReasoningChoice = {
  value: "",
  label: "跟随模型默认",
};
export const DEFAULT_REASONING_CHOICE: ReasoningChoice = {
  value: DEFAULT_REASONING,
  label: "High",
};
export const UNAVAILABLE_REASONING_META: ReasoningMeta = {
  choices: [],
  locked: false,
  source: "unavailable",
};

const REASONING_LABELS: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
  ultra: "Ultra",
  ultracode: "UltraCode",
  off: "Off",
};

export function reasoningLabel(value: string) {
  return REASONING_LABELS[value] || value;
}

// These are the levels already accepted by the local Codex runtime when its
// model catalog does not publish model-specific reasoning metadata.
export const CODEX_MANUAL_REASONING: ReasoningChoice[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
].map((value) => ({
  value,
  label: value === "xhigh" ? "XHigh" : value[0].toUpperCase() + value.slice(1),
}));
const KNOWN_REASONING_VALUES: Record<string, readonly string[]> = {
  codex: CODEX_MANUAL_REASONING.map((choice) => choice.value),
  claude_code: ["low", "medium", "high", "xhigh", "max", "ultracode"],
  antigravity: ["low", "medium", "high", "xhigh", "max"],
  pi: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
};

export function reasoningRuntime(route: Route) {
  if (isAntigravityOrchestrator(route)) return null;
  if (route.engine === "codex") return "codex";
  if (route.auth !== "client") return null;
  return ({
    claude: "claude_code",
    antigravity: "antigravity",
    pi: "pi",
    kimi: "kimi_code",
    minimax: "mcode_cli",
    opencode: "opencode",
  } as Record<string, string>)[route.engine] ?? null;
}

/**
 * Antigravity's provider directory exposes effort variants as model IDs, but
 * its ACP catalog takes the base model ID and exposes effort separately.
 * Keep the route's original ID for actual requests and normalize only this
 * metadata lookup key.
 */
export function reasoningModelId(route: Route) {
  if (route.engine !== "antigravity" || route.model === "@default") return route.model;
  const lower = route.model.toLowerCase();
  for (const suffix of ["-xhigh", "-medium", "-minimal", "-none", "-high", "-low", "-max", "-ultra"]) {
    if (lower.endsWith(suffix) && route.model.length > suffix.length) {
      return route.model.slice(0, -suffix.length);
    }
  }
  return route.model;
}

export function reasoningMetaFor(route: Route, meta?: ReasoningMeta) {
  return meta ?? (reasoningRuntime(route) ? undefined : UNAVAILABLE_REASONING_META);
}

export function reasoningChoices(meta?: ReasoningMeta): ReasoningChoice[] {
  if (meta?.source === "unavailable") return [FOLLOW_MODEL_DEFAULT];
  return meta?.choices.length ? meta.choices : [DEFAULT_REASONING_CHOICE];
}

/**
 * Keep the model pool honest while a provider catalog is loading and after it
 * has answered. A catalog response is the authority for model-specific
 * Antigravity levels. Values omitted by that response are called out instead
 * of being silently presented as supported.
 */
export function reasoningHint(meta?: ReasoningMeta, route?: Route): string {
  if (route && isAntigravityOrchestrator(route)) return ORCHESTRATOR_HINT;
  if (!meta) return "正在读取来源能力…";
  if (meta.source === "unavailable") return "未读取到来源能力，当前只保留模型默认值";
  if (meta.source === "manual") return "使用客户端已验证的思考等级";
  const available = meta.choices.map((choice) => choice.label).join("、") || "无可选等级";
  if (route?.engine !== "antigravity") return `已验证可用：${available}`;
  const offered = new Set(meta.choices.map((choice) => choice.value));
  const unsupported = KNOWN_REASONING_VALUES.antigravity
    .filter((value) => !offered.has(value))
    .map((value) => REASONING_LABELS[value] || value);
  const boundary = unsupported.length
    ? `；当前模型不支持：${unsupported.join("、")}`
    : "";
  return `${meta.locked ? "来源已锁定。" : ""}已验证可用：${available}${boundary}`;
}

export function reasoningValue(meta: ReasoningMeta | undefined, configured?: string, route?: Route) {
  if (route && isAntigravityOrchestrator(route)) return "";
  if (meta?.source === "unavailable") {
    const runtime = route && reasoningRuntime(route);
    return runtime && configured && KNOWN_REASONING_VALUES[runtime]?.includes(configured)
      ? configured
      : "";
  }
  return configured || DEFAULT_REASONING;
}

function cacheKey(runtime: string, route: Route) {
  const model = reasoningModelId(route);
  return `${runtime}\u0000${model === "@default" ? "" : model || ""}`;
}

export function clearReasoningMetaCache(route?: Route) {
  if (!route) {
    reasoningMetaCache.clear();
    return;
  }
  const runtime = reasoningRuntime(route);
  if (runtime) reasoningMetaCache.delete(cacheKey(runtime, route));
}

async function queryReasoningMeta(route: Route, runtime: string): Promise<ReasoningMeta> {
  if (route.engine === "codex" && route.auth !== "client") {
    return { choices: CODEX_MANUAL_REASONING, locked: false, source: "manual" };
  }
  try {
    const model = reasoningModelId(route);
    const options = await invoke<RuntimeModelOptions>("cli_session_model_options", {
      runtimeKind: runtime,
      model: model === "@default" ? null : model,
    });
    const choices = options.reasoning ?? [];
    return {
      choices: choices.length ? choices : route.engine === "codex" ? CODEX_MANUAL_REASONING : [],
      locked: choices.length > 0 && options.reasoningLocked === true,
      source: choices.length ? "catalog" : route.engine === "codex" ? "manual" : "unavailable",
      observed: options.observed,
    };
  } catch {
    return {
      choices: route.engine === "codex" ? CODEX_MANUAL_REASONING : [],
      locked: false,
      source: route.engine === "codex" ? "manual" : "unavailable",
    };
  }
}

export function loadReasoningMeta(route: Route): Promise<ReasoningMeta> {
  const runtime = reasoningRuntime(route);
  if (!runtime) return Promise.resolve(UNAVAILABLE_REASONING_META);
  if (route.engine === "codex" && route.auth !== "client") {
    return Promise.resolve({ choices: CODEX_MANUAL_REASONING, locked: false, source: "manual" });
  }
  const key = cacheKey(runtime, route);
  const cached = reasoningMetaCache.get(key);
  if (cached) return cached;
  const request = queryReasoningMeta(route, runtime);
  reasoningMetaCache.set(key, request);
  return request;
}
