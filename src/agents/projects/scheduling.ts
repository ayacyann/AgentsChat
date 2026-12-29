import {
  initialConfig,
  MAX_PROJECT_CONCURRENCY,
  MIN_PROJECT_CONCURRENCY,
  orderModes,
  parseContextTokenLimit,
  readStorage,
  type Config,
} from "./schema.ts";

// The defaults store must never grant access, select providers or replace a
// project's workflow, even if a profile was imported from another version.
export type Scheduling = Pick<Config, "repair" | "maxRollback" | "parallel" |
  "accountLimit" | "orderMode" | "moduleMode" | "contextTokenLimit">;
export const schedulingKey = "agentschat.new-project-scheduling.1";
export const MAX_ROLLBACK = 8;
const standard = initialConfig([], "develop");

export function schedulingDraft(config: Scheduling = standard) {
  return {
    repair: config.repair,
    maxRollback: String(config.maxRollback ?? standard.maxRollback),
    parallel: String(config.parallel),
    accountLimit: String(config.accountLimit),
    orderMode: config.orderMode ?? "parallel",
    moduleMode: !!config.moduleMode,
    contextTokenLimit: String(config.contextTokenLimit ?? ""),
  };
}
export type SchedulingDraft = ReturnType<typeof schedulingDraft>;

export function parseScheduling(draft: SchedulingDraft): { value: Scheduling; error?: undefined } | { error: string; value?: undefined } {
  const integer = (text: string, min: number, max: number) =>
    /^\d+$/.test(text.trim()) && Number(text) >= min && Number(text) <= max;
  if (!integer(draft.maxRollback, 0, MAX_ROLLBACK))
    return { error: '最大回退次数请填 0–' + MAX_ROLLBACK + ' 之间的整数' };
  for (const key of ["parallel", "accountLimit"] as const) {
    if (!integer(draft[key], MIN_PROJECT_CONCURRENCY, MAX_PROJECT_CONCURRENCY)) {
      const label = key === "parallel" ? "项目并发上限" : "同一账号并发上限";
      return { error: label + "请填 " + MIN_PROJECT_CONCURRENCY + "–" + MAX_PROJECT_CONCURRENCY + " 之间的整数" };
    }
  }
  const tokens = parseContextTokenLimit(draft.contextTokenLimit);
  if (tokens.error) return { error: tokens.error };
  return { value: {
    repair: draft.repair,
    maxRollback: Number(draft.maxRollback),
    parallel: Number(draft.parallel),
    accountLimit: Number(draft.accountLimit),
    orderMode: draft.orderMode,
    moduleMode: draft.moduleMode,
    contextTokenLimit: tokens.value,
  } };
}

export function loadSchedulingDefaults(): Scheduling {
  const config = readStorage<Partial<Scheduling>>(schedulingKey, {});
  const valid = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  const tokens = config.contextTokenLimit;
  return {
    repair: typeof config.repair === "boolean" ? config.repair : standard.repair,
    maxRollback: valid(config.maxRollback, 0, MAX_ROLLBACK, standard.maxRollback),
    parallel: valid(config.parallel, MIN_PROJECT_CONCURRENCY, MAX_PROJECT_CONCURRENCY, standard.parallel),
    accountLimit: valid(config.accountLimit, MIN_PROJECT_CONCURRENCY, MAX_PROJECT_CONCURRENCY, standard.accountLimit),
    orderMode: typeof config.orderMode === "string" && Object.prototype.hasOwnProperty.call(orderModes, config.orderMode)
      ? config.orderMode : standard.orderMode,
    moduleMode: config.moduleMode === true,
    contextTokenLimit: typeof tokens === "number" ? parseContextTokenLimit(String(tokens)).value : undefined,
  };
}
