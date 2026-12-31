import {
  displayRouteTitle,
  type Route,
  catalogKey,
  isAntigravityOrchestrator,
  isOrchestratorModel,
  clientModelId,
  orchestratorOptions,
  requestRoute,
  sameConnection,
  isMagpie,
  clientIds,
  type Reports,
  fromClient,
  installed,
  nativeOnlyDefault,
} from "../engines.ts";
import { familyFor } from "../catalog.ts";
import { references, type Selection } from "./brief.ts";
import { usageReport } from "./usage.ts";
export type Access = "read" | "write" | "full";
export const DEFAULT_USER_NAME = "用户";
export const MAX_USER_NAME_LENGTH = 40;
export function normalizeUserName(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return DEFAULT_USER_NAME;
  return Array.from(text).slice(0, MAX_USER_NAME_LENGTH).join("") || DEFAULT_USER_NAME;
}
export const DEFAULT_AGENT_RESPONSE_LIMIT = 5000;
export const MIN_AGENT_RESPONSE_LIMIT = 256;
export const MAX_AGENT_RESPONSE_LIMIT = 64 * 1024;
export const MIN_PROJECT_CONCURRENCY = 1;
export const MAX_PROJECT_CONCURRENCY = 16;
export function parseContextTokenLimit(value: string): { value?: number; error?: string } {
  const text = value.trim();
  if (!text) return {};
  const limit = Number(text);
  if (!/^\d+$/.test(text) || limit < 1 || limit > 0xffff_ffff)
    return { error: "上下文上限请填 1–4294967295 之间的整数，或留空" };
  return { value: limit };
}
export function normalizeAgentResponseLimit(value: unknown): number {
  const number = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : DEFAULT_AGENT_RESPONSE_LIMIT;
  return number >= MIN_AGENT_RESPONSE_LIMIT && number <= MAX_AGENT_RESPONSE_LIMIT
    ? number
    : DEFAULT_AGENT_RESPONSE_LIMIT;
}
export type AgentResponseLimitDraft = {
  value?: number;
  error?: string;
};
/** Validate the editor text without changing the user's intermediate input. */
export function parseAgentResponseLimitDraft(value: string): AgentResponseLimitDraft {
  const text = value.trim();
  if (!text) return { error: "请输入字符数上限" };
  if (!/^\d+$/.test(text)) return { error: "请输入整数" };
  const number = Number(text);
  if (!Number.isSafeInteger(number)) return { error: "数值过大" };
  if (number < MIN_AGENT_RESPONSE_LIMIT || number > MAX_AGENT_RESPONSE_LIMIT) {
    return { error: `有效范围为 ${MIN_AGENT_RESPONSE_LIMIT}–${MAX_AGENT_RESPONSE_LIMIT}` };
  }
  return { value: number };
}
export const levels = { read: "只读", write: "读写", full: "完全权限" };
export const kinds = {
  analysis: "分析与方案",
  build: "开发或撰写",
  slides: "生成 PPTX",
  test: "本机测试",
  review: "独立审查",
  summary: "主控验收",
};
export type Kind = keyof typeof kinds;
export const checks = {
  static: "静态检查",
  node: "Node 内置测试",
  python: "Python unittest",
  npm: "npm test · 离线",
  cargo: "Cargo · 离线",
};
export const commands = {
  static: "静态检查，不执行代码",
  node: "node --permission --allow-fs-read=<测试副本> --test --test-isolation=none",
  python: "python -I -B -m unittest discover -v",
  npm: "npm --offline --ignore-scripts test",
  cargo: "cargo test --offline",
};
export type Rule = { path: string; access: Access | "deny" };
export type Member = {
  rate?: import("./usage").Rate;
  route: Route;
  label: string;
  access: Access;
  priority: number;
  skill: string;
  group?: string;
  responseLimit: number;
  /** Optional reasoning choice passed to a supported native runtime. */
  reasoning?: string;
};
export const DEFAULT_PROJECT_REASONING = "high";
const PROJECT_REASONING_ENGINES = new Set([
  "codex",
  "claude",
  "antigravity",
  "pi",
]);
export function supportsProjectReasoning(route: Route) {
  return PROJECT_REASONING_ENGINES.has(route.engine) && !isAntigravityOrchestrator(route);
}
export const orderModes = {
  specialty: "专长分组依次执行",
  serial: "全部依次执行",
  parallel: "独立任务并行",
};
export type Stage = {
  kind: Kind;
  title: string;
  instruction: string;
  parallel: boolean;
  access: Access;
  pinned: number;
};
export type Flow = {
  id: string;
  reportOnFailure?: boolean;
  title: string;
  description: string;
  stages: Stage[];
};
export type Config = {
  members: Member[];
  orderMode?: keyof typeof orderModes;
  moduleMode?: boolean;
  main: number;
  parallel: number;
  accountLimit: number;
  contextTokenLimit?: number;
  permission: Access;
  rules: Rule[];
  test: keyof typeof checks;
  repair: boolean;
  /** Automatic repair batches before eligible tasks pass to the lead. */
  maxRollback: number;
  flowId: string;
  bindings: Record<string, string>;
};
export type Project = {
  id: string;
  name: string;
  path: string;
  config: Config;
  folded?: boolean;
};
export type Spec = Omit<Config, "flowId" | "bindings"> & {
  detectEntry?: boolean;
  deliveryMode?: import("./deliveryMode").DeliveryMode;
  /** Original workflow positions for the projected stages. -1 is the analysis prelude. */
  deliveryStageMap?: number[];
  /** Only the reference is persisted. Report text is supplied to the planner at dispatch. */
  reportSourceId?: string;
  brief?: Selection;
  projectId?: string;
  roomId?: string;
  root: string;
  reportOnFailure?: boolean;
  goal: string;
  title: string;
  stages: Stage[];
  agentContext?: Record<string, ConversationTurn[]>;
};
export type Counterexample = {
  input: string;
  expected: string;
  caseName: string;
  source: string;
  required: boolean;
};
export type ReviewReport = {
  decision: "pass" | "findings" | "rework" | "escalate";
  taskIds: string[];
  /** Present only when the host corrected a verified reference mix-up. */
  originalTaskIds?: string[];
  paths: string[];
  repro: string;
  evidenceRefs: string[];
  unverified: string[];
  pendingApplication?: string[];
  independent: boolean;
  correlated: boolean;
  legacy: boolean;
  blocker?: Failure["kind"];
};
export type LocalCommand = { program: string; args: string[]; cwd: string };
export type Task = {
  commands?: LocalCommand[];
  module?: { name: string; owner: boolean };
  integration?: { criterion: string; index?: { path: string; exportModule: string } | null };
  highRisk?: boolean;
  independentRequired?: boolean;
  criteria?: Counterexample[];
  taskId?: string;
  stage: number;
  model: number;
  /** Optional per-task cap chosen during plan review. */
  access?: Access;
  /** Whether this task participates in the current approval run. */
  enabled?: boolean;
  title: string;
  goal: string;
  why: string;
  accept: string;
  reads: string[];
  writes: string[];
  after: number[];
};
export type Cell = Task & {
  commandResults?: { program: string; cwd: string; ok: boolean; output: string }[];
  externalReads?: { path: string; directory: boolean }[];
  state: string;
  note: string;
  started: number;
  ended: number;
  attempt: number;
  review?: ReviewReport;
  repairs?: number;
  corrections?: number;
  checkpoints?: number;
  actual: string;
  output: string;
  gaps?: string[];
  responses?: AgentResponse[];
  evidence?: Stamp;
};
export type Stamp = {
  evidenceId: string;
  runId: string;
  taskId: string;
  attempt: number;
  actor: string;
  specVersion: string;
  snapshotId: string;
  inputId: string;
  readFingerprints?: string[];
  upstream: string[];
  proofId: string;
  accepted: boolean;
};
export type AgentResponse = {
  evidence?: Stamp;
  time: number;
  attempt: number;
  model: string;
  kind: "runtime" | "reply" | string;
  text: string;
  accepted?: boolean;
};
export type ConversationTurn = {
  imageIds?: string[];
  messageId?: string;
  time: number;
  role: "user" | "assistant" | string;
  text: string;
  model?: string;
  agent?: string;
};
export type DeliveryTarget = {
  runId: string;
  projectId: string;
  roomId: string;
  retryOf?: string;
  nextPlan: boolean;
};
export type AppendMessage = {
  runId?: string;
  sentAt?: number;
  retryOf?: string;
  guidance?: "queued" | "adopted" | "unused" | "";
  execution?: "resumed" | "running" | "approval" | "blocked";
  notice?: string;
  incremental?: boolean;
  successor?: string;
  needsPlan?: boolean;
  imageNotSent?: boolean;
  id: string;
  time: number;
  updated?: number;
  status: "queued" | "processing" | "applied" | "failed" | "stopped" | "cancelled" | string;
  version?: number;
  error?: string;
};
const APPEND_TERMINAL_STATUSES = new Set(["applied", "failed", "stopped", "cancelled"]);
const appendStatusRank = (status: string) => APPEND_TERMINAL_STATUSES.has(status) ? 2 : status === "processing" ? 1 : 0;
/** Merge snapshots without allowing a stale processing record to replace a terminal receipt. */
export function mergeAppendMessages(...sources: Array<readonly AppendMessage[] | undefined>): AppendMessage[] {
  const merged = new Map<string, AppendMessage>();
  for (const source of sources) for (const record of source ?? []) {
    const old = merged.get(record.id);
    if (!old) { merged.set(record.id, record); continue; }
    const oldRank = appendStatusRank(old.status);
    const nextRank = appendStatusRank(record.status);
    if (nextRank < oldRank) continue;
    if (oldRank === 2 && nextRank === 2 && (record.status !== old.status ||
      (!(record.guidance === "adopted" && old.guidance === "queued") &&
       !(record.successor && !old.successor)))) continue;
    if (nextRank === oldRank && Number(record.updated ?? record.time) < Number(old.updated ?? old.time)) continue;
    merged.set(record.id, record);
  }
  return [...merged.values()].sort((a, b) => Number(a.time) - Number(b.time));
}
export function agentContextKey(member: Pick<Member, "label" | "route">) {
  return `${member.label}::${member.route.id}`;
}
export function mergeAgentContexts(
  sources: Array<Record<string, ConversationTurn[]> | undefined>,
) {
  // Several saved rounds can share a long prefix. Only turns with the
  // same timestamp can duplicate one another, even across those rounds.
  const grouped = new Map<string, Map<number, ConversationTurn[]>>();
  for (const source of sources) {
    if (!source) continue;
    for (const [key, turns] of Object.entries(source)) {
      let times = grouped.get(key);
      if (!times) {
        times = new Map();
        grouped.set(key, times);
      }
      for (const turn of turns) {
        const at = times.get(turn.time);
        if (!at) times.set(turn.time, [turn]);
        else if (!at.some(item => item.role === turn.role && item.text === turn.text &&
          item.model === turn.model && item.agent === turn.agent)) at.push(turn);
      }
    }
  }
  // Stable order for ties, with the original public objects and no length cap.
  return Object.fromEntries(Array.from(grouped, ([key, times]) => [
    key, [...times.values()].flat().sort((a, b) => a.time - b.time),
  ])) as Record<string, ConversationTurn[]>;
}
export function appendAgentContextForMembers(
  source: Record<string, ConversationTurn[]> | undefined,
  members: Member[],
  turn: ConversationTurn,
) {
  const next = mergeAgentContexts([source]);
  for (const member of members) {
    const key = agentContextKey(member);
    const entry: ConversationTurn = {
      ...turn,
      model: turn.model || member.route.model,
      agent: turn.agent || member.label,
    };
    const turns = next[key] || [];
    if (
      !turns.some(
        (item) =>
          item.time === entry.time &&
          item.role === entry.role &&
          item.text === entry.text,
      )
    ) {
      turns.push(entry);
    }
    turns.sort((a, b) => a.time - b.time);
    next[key] = turns;
  }
  return next;
}

type ReplyCell = Pick<Cell, "model" | "responses"> &
  Partial<Pick<Cell, "taskId" | "enabled" | "state" | "attempt" | "evidence">>;

export function isCurrentReply(cell: ReplyCell, reply: AgentResponse, runId?: string) {
  const stamp = reply.evidence;
  const currentRun = runId || cell.evidence?.runId;
  const attempt = cell.attempt ?? cell.evidence?.attempt;
  return reply.kind === "reply" && !!reply.text.trim() &&
    (attempt == null || reply.attempt == null || reply.attempt === attempt) &&
    (attempt == null || stamp?.attempt == null || stamp.attempt === attempt) &&
    (!currentRun || !stamp?.runId || stamp.runId === currentRun) &&
    (!cell.taskId || !stamp?.taskId || stamp.taskId === cell.taskId);
}

/**
 * Share the prior round's accepted replies without editing task history or
 * private member memory. Older saves may lack verdicts and evidence.
 */
export function appendPublicAgentRepliesForMembers(
  source: Record<string, ConversationTurn[]> | undefined,
  members: Member[],
  cells: ReplyCell[],
  runId?: string,
) {
  const next = mergeAgentContexts([source]);
  for (const cell of cells) {
    const member = members[cell.model - 1];
    if (!member || cell.enabled === false || (cell.state && cell.state !== "done") ||
        cell.evidence?.accepted === false ||
        (runId && cell.evidence?.runId && cell.evidence.runId !== runId)) continue;
    for (const response of cell.responses ?? []) {
      if (response.accepted === false || response.evidence?.accepted === false ||
          !isCurrentReply(cell, response, runId)) continue;
      const entry: ConversationTurn = {
        time: response.time,
        role: "assistant",
        text: response.text,
        model: response.model || member.route.model,
        agent: member.label,
      };
      for (const target of members) {
        const key = agentContextKey(target);
        const turns = next[key] || [];
        if (!turns.some((item) =>
          item.time === entry.time &&
          item.role === entry.role &&
          item.text === entry.text &&
          item.model === entry.model &&
          item.agent === entry.agent
        )) {
          turns.push(entry);
        }
        turns.sort((a, b) => a.time - b.time);
        next[key] = turns;
      }
    }
  }
  return next;
}
export type Proof = {
  skipped?: boolean;
  evidence?: Stamp;
  materialId?: string;
  cases?: string[];
  verifiedCases?: string[];
  failedCases?: string[];
  fileCount?: number;
  environment?: string;
  current?: boolean;
  stage: number;
  attempt: number;
  command: string;
  ok: boolean;
  text: string;
  elapsed: number;
};
export type Change = {
  path: string;
  nature: "add" | "modify" | "delete";
  bytes: number;
  author: number;
  binary: boolean;
};
export type PreconditionEvidence = {
  task: number;
  path: string;
  operation: string;
  status: "passed" | "failed" | "unknown" | string;
  evidence: string;
  checked: number;
};
export type Diff = {
  path: string;
  before: string;
  after: string;
  binary: boolean;
  nature?: "add" | "modify" | "delete";
};
export const phases = {
  planning: "正在拆分",
  plan: "核对计划",
  working: "执行中",
  paused: "已暂停",
  implementationApproval: "等待实施授权",
  testApproval: "等待测试授权",
  reporting: "主控整理报告中",
  needsAction: "待处理",
  preview: "待验收",
  applying: "应用中",
  stopping: "停止中",
  done: "已完成",
  partial: "部分交付",
  cancelled: "已取消",
  failed: "未通过",
  interrupted: "已中断",
  saved: "已暂存",
};
export type Failure = {
  kind: "defect" | "testEvidence" | "clarify" | "technical" | "protocol" | "permission" |
    "handoff" | "unknown" | "cancelled" | "independentReview" | "counterexample";
  stage: number;
  tasks: string[];
  paths: string[];
  evidenceId: string;
  snapshotId: string;
  detail: string;
  owner: string;
  next: string;
};
export type View = {
  caseTest?: "node" | "python" | "cargo";
  acceptanceRevision?: number;
  plannedTargets?: Record<string, "add" | "modify">;
  pausedModules?: string[];
  pausedTasks?: string[];
  modules?: { name:string; owner:number; taskIds:string[]; state:string; completed:number; version?:string }[];
  failures?: Failure[];
  resolved?: Failure[];
  resolutionActions?: string[];
  resumeModels?: Record<string, number>;
  projectId?: string;
  roomId?: string;
  id: string;
  status: keyof typeof phases;
  offlineFrom?: keyof typeof phases;
  message: string;
  cells: Cell[];
  events: { time: number; text: string }[];
  preconditions?: PreconditionEvidence[];
  changes: Change[];
  tests: Proof[];
  afterTest?: string[];
  started: number;
  ended: number;
  elapsedMs?: number;
  activeSince?: number;
  stage: number;
  peak: number;
  calls: number;
  callLimit?: number;
  usage?: Array<import("./usage").Call & { budgetReason?: string }>;
  reasoningOverrides?: Record<string, string | null>;
  checkpointCalls?: number;
  version: number;
  round: number;
  rollbackCount?: number;
  maxRollback?: number;
  mainTakeover?: boolean;
  previewWritten?: boolean;
  writeDuringRun?: boolean;
  canWriteHeld?: boolean;
  sourceRunId?: string;
  reusableTaskIds?: string[];
  rerunReasons?: Record<string, string>;
  contributions?: {path: string; member: number; actor: string; current: boolean;
    taskId: string; evidenceId: string; snapshotId: string}[];
  snapshotId?: string;
  specVersion?: string;
  blockers?: string[];
  acceptedSnapshot?: string;
  filesApplied?: boolean;
  deliveryOptions?: {
    writeCurrent: boolean;
    previous?: { snapshotId: string; changes: Change[] } | null;
    leadTasks: number[];
    independent: number[];
    leadBudget: boolean;
  };
  deferredDelivery?: {
    disposition: "written" | "kept" | "report" | "disk";
    previous: boolean;
    byLead: boolean;
    skippedStage?: number | null;
  };
  entryPaths?: string[];
  fileCount: number;
  summary: string;
  conversation?: ConversationTurn[];
  agentContext?: Record<string, ConversationTurn[]>;
  appendMessages?: AppendMessage[];
};
export const PROJECT_CALL_ALLOWANCE = 64;

// Only attribute a preflight rejection to the matching task's latest attempt.
export function taskBudgetReason(view: Pick<View, "id" | "usage">, cell: Pick<Cell, "taskId" | "attempt"> & { note?: string }) {
  if (!cell.taskId) return;
  const rows = view.usage ?? [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.runId !== view.id || !row.targets?.some(t => t.taskId === cell.taskId && t.attempt === cell.attempt)) continue;
    if (row.result !== "rejected" || row.sent !== false) return;
    if (row.budgetReason) return row.budgetReason.replace(/^分段完整性核对失败 · /, "");
    // Older local records have the preflight reason only in the task note.
    // This is a display fallback. It never enables a new request.
    if (/所需分段及汇总超过本轮剩余调用额度|达到本轮 64 次调用上限/.test(cell.note ?? ""))
      return "本批请求超过原轮剩余调用额度，未发送。";
    return;
  }
}

// Only the native scheduler can offer a top-up. A rejected reservation never
// consumed a call, while pending requests still occupy their slots.
export function continuationDetails(view: Pick<View, "id" | "resolutionActions" | "calls" | "callLimit" | "usage">) {
  const action = view.resolutionActions?.includes("continueBudget") ? "continueBudget"
    : view.resolutionActions?.includes("continue") ? "continue" : undefined;
  const limit = Math.max(PROJECT_CALL_ALLOWANCE, view.callLimit ?? 0);
  const { rows, pending } = usageReport(view.id, view.usage ?? []);
  const unsent = rows.filter(r => r.result === "rejected" && r.sent === false).length;
  return { action, limit, used: view.calls, pending, unsent, remaining: Math.max(0, limit - view.calls - pending) };
}

export type Job = {
  spec: Spec;
  view: View;
  draft?: Task[];
  restoredFrom?: string;
};
export const ended = (v: View) =>
  ["done", "partial", "cancelled", "failed", "interrupted", "saved"].includes(v.status);

export function reasoningInProgress(v?: View) {
  // Restored terminal snapshots may still contain the last in-flight cells.
  if (!v || ended(v)) return false;
  return !["plan", "paused", "needsAction", "implementationApproval", "testApproval", "preview"].includes(v.status) ||
    v.cells.some(cell => cell.state === "busy") ||
    !!v.usage?.some(call => call.result === "pending") ||
    !!v.appendMessages?.some(msg => msg.status === "queued" || msg.status === "processing");
}

export function updateProjectReasoning(project: Project, route: Route, reasoning?: string): Project {
  // A live membership snapshot and today's project defaults can differ in
  // both order and membership. Never apply an old row index to a new member.
  const current = project.config.members.find(m => m.route.id === route.id &&
    sameConnection(m.route, route) && !!isMagpie(m.route) === !!isMagpie(route));
  if (!current || !supportsProjectReasoning(route) || current.reasoning === reasoning) return project;
  const members = project.config.members.map(m => m === current ? { ...m, reasoning } : m);
  return { ...project, config: { ...project.config, members } };
}
export const stage = (
  kind: Kind,
  title = kinds[kind] as string,
  instruction = "",
  parallel = kind === "build",
): Stage => ({
  kind,
  title,
  instruction,
  parallel,
  pinned: 0,
  access:
    kind === "build" || kind === "slides"
      ? "write"
      : kind === "test"
        ? "full"
        : "read",
});
const review = () =>
  stage(
    "review",
    "独立审查",
    "逐项比对验收标准与实际产物。只因可复现的阻断问题退回，给出具体文件及修复建议。",
  );
const final = () =>
  stage("summary", "主控验收", "列出产物、证据、限制及交付状态。");
const test = () =>
  stage("test", "运行检查", "解释本机证据，说明覆盖范围和失败原因。");
export const presets: Flow[] = [
  {
    id: "develop",
    title: "程序开发",
    description: "并行实现模块和测试，集中验证并审查差异。",
    stages: [
      stage(
        "build",
        "并行开发",
        "按独立接口拆分实现和测试。将不同文件交给不同模型并行开发，按约定的公开接口合作。小改动只需一个任务。",
      ),
      test(),
      review(),
      final(),
    ],
  },
  {
    id: "program-test",
    title: "程序测试",
    description: "核对接口、边界和回归用例，按证据汇总缺陷，不改源码。",
    reportOnFailure: true,
    stages: [
      stage(
        "analysis",
        "梳理用例",
        "读取已有实现、接口约定与测试文件，按模块列出正常、边界和异常输入的预期行为。将对应的实际文件纳入读取范围。",
        true,
      ),
      stage(
        "test",
        "执行检查",
        "解读指定检查的真实输出，列出已运行、失败、跳过与未覆盖的用例。静态检查不能证明程序运行结果。",
      ),
      stage(
        "analysis",
        "定位缺陷",
        "从现有证据定位可复现的问题，给出涉及文件、最小复现步骤、预期和实际行为，标明推测，不修改文件。",
      ),
      stage(
        "summary",
        "测试报告",
        "按影响程度汇总缺陷、验证证据和回归清单。明确未运行的用例、失败原因及是否满足验收条件。",
      ),
    ],
  },
  {
    id: "game",
    title: "游戏开发",
    description: "从玩法规则到可玩的原型与回归检查。",
    stages: [
      stage(
        "analysis",
        "玩法设计",
        "确定核心循环、输入方式、胜负条件、可测试规则和模块接口。",
      ),
      stage(
        "build",
        "开发原型",
        "将玩法逻辑、渲染、操作和规则测试划分为独立文件。使用原创或获授权的元素。",
      ),
      test(),
      stage(
        "review",
        "体验审查",
        "审查操作反馈、可玩性和边界条件。未实际游玩时明确说明。",
      ),
      final(),
    ],
  },
  {
    id: "game-test",
    title: "游戏测试",
    description: "检查操作、玩法与状态切换，整理复现步骤和待实机验证项。",
    reportOnFailure: true,
    stages: [
      stage(
        "analysis",
        "设计场景",
        "按输入、碰撞、计分、暂停、胜负、重开与存档划分测试场景，读取实际规则和已有测试，注明触发条件与预期。",
        true,
      ),
      stage(
        "test",
        "检查规则",
        "结合本机检查输出核对规则与状态转换，把已验证结果与需要手动试玩的场景分开。无实际画面或帧率数据时不作体验结论。",
      ),
      stage(
        "analysis",
        "复核异常",
        "列出可复现的状态、操作序列、实际与预期差异、相关文件及影响程度。单列需要实机确认的输入、画面和性能问题。",
      ),
      stage(
        "summary",
        "回归清单",
        "汇总阻断问题、复测顺序和未验证的设备及场景，标明本次证据边界，不声称已完成未执行的试玩。",
      ),
    ],
  },
  {
    id: "html-page",
    title: "HTML 网页制作",
    description: "从页面结构到响应式布局，交付可在电脑和手机上浏览的网页。",
    stages: [
      stage(
        "analysis",
        "规划页面",
        "明确受众、主要操作和内容来源，梳理页面层次、导航、交互状态、桌面与手机布局。先核对已有项目的入口与样式约定。",
      ),
      stage(
        "build",
        "实现网页",
        "沿用已有项目结构。新建静态站点默认交付可离线打开的 index.html，采用语义化 HTML、响应式 CSS 和必要的 JavaScript。实现真实可用的导航和交互，未接入的服务要明确标注。单文件由一位成员负责，拆分文件时先约定选择器、资源路径和事件。只使用原创或获授权的素材。",
      ),
      stage(
        "test",
        "运行检查",
        "依据实际输出检查入口、资源路径、链接目标和交互逻辑，列出已验证项。静态检查不能证明浏览器渲染或交互正常。",
      ),
      stage(
        "review",
        "交互审查",
        "复核首屏层次、手机窄屏溢出、图片替代文本、键盘焦点、按钮和表单反馈。区分代码审查与浏览器实测，给出待验证的具体操作。",
      ),
      stage(
        "summary",
        "交付网页",
        "列出入口文件、打开或启动方式、已实现的功能、依赖及桌面和手机验收步骤，注明未连接的服务和未验证的行为。",
      ),
    ],
  },
  {
    id: "html-game",
    title: "HTML 游戏制作",
    description: "制作离线可玩的浏览器游戏，覆盖操作、反馈和重玩。",
    stages: [
      stage(
        "analysis",
        "确定玩法",
        "约定核心玩法、输入方式、状态机、胜负规则、画面适配和验收场景。默认交付可离线打开的 index.html。",
      ),
      stage(
        "build",
        "实现游戏",
        "使用原生 HTML、CSS 与 JavaScript，按需用 Canvas 实现原创游戏。支持键盘和触屏、明确反馈、暂停和重新开始。仅用原创或获授权的本地素材。单文件交给一位成员，拆分文件时先约定接口。",
      ),
      test(),
      stage(
        "review",
        "交互审查",
        "核对入口、离线加载、触控与键盘、帧循环、碰撞与重置逻辑。区分代码推断和浏览器实测，列出仍需试玩的步骤。",
      ),
      final(),
    ],
  },
  {
    id: "html-video",
    title: "HTML 视频制作",
    description: "编排分镜和时间轴，交付可播放、暂停和拖动的网页动画。",
    stages: [
      stage(
        "analysis",
        "编写分镜",
        "根据受众、画幅与总时长制定逐镜时间码、字幕、构图、运动和转场。默认使用无声画面。",
      ),
      stage(
        "build",
        "制作时间轴",
        "用原生 HTML、CSS、SVG 或 Canvas 制作可离线打开的网页动画，以统一时间轴驱动画面和字幕，支持播放、暂停、跳转进度和重播。默认单文件 index.html 由一位成员负责，素材需原创或有授权。",
      ),
      test(),
      stage(
        "review",
        "审查画面",
        "核对总时长、镜头衔接、字幕安全区、进度跳转和重播。未在浏览器观察的效果标注待预览。",
      ),
      stage(
        "summary",
        "交付预览",
        "说明如何打开 HTML、播放和检验关键时间点，列出待复核项，不将网页预览描述成已导出的视频文件。",
      ),
    ],
  },
  {
    id: "paper",
    title: "论文编写",
    description: "拟定研究方案，以代码与证据支撑论文。",
    stages: [
      stage(
        "analysis",
        "起草方案",
        "明确研究问题、实验设计、方法、伦理边界和所需来源。",
      ),
      stage(
        "build",
        "编写实验代码",
        "按需编写可复现的实验、数据处理与验证脚本，不虚构结果。不要自行下载数据。",
      ),
      test(),
      stage(
        "build",
        "撰写论文",
        "按实际证据撰写 Markdown 论文。缺失的实验数据和来源标注待补。按章节分文件时保持符号一致。",
      ),
      stage(
        "review",
        "内容审查",
        "核验论证、代码、证据和引用。虚构来源或数据须退回。",
      ),
      final(),
    ],
  },
  {
    id: "slides",
    title: "PPT 制作",
    description: "梳理观点、编排页面，导出可编辑的幻灯片。",
    stages: [
      stage(
        "analysis",
        "提炼提纲",
        "根据目标受众形成叙事与逐页提纲，标注证据和待核对数据。",
      ),
      stage(
        "slides",
        "制作幻灯片",
        "交付一份新文件，采用 .pptx 扩展名，每页一个核心观点。",
      ),
      stage("test", "检查文件", "确认演示文件结构和页数。"),
      stage("review", "审阅讲稿", "核对逻辑、信息量和表达，避免虚构事实。"),
      final(),
    ],
  },
  {
    id: "general",
    title: "通用协作",
    description: "由主控按目标拆分，适用于多类交付物。",
    stages: [
      stage(
        "build",
        "分工执行",
        "选择最合适的成员并行完成独立任务。仅在用户要求且已授权时写文件。",
      ),
      review(),
      final(),
    ],
  },
];
// Both start screens use the same order. Persist the selection by ID, never by position.
export const workflowOrderKey = "agentschat.workflow-order.1";
export function workflowCatalog(custom: Flow[], order: string[] = []) {
  const remaining = new Map([...presets, ...custom].map((f) => [f.id, f]));
  const sorted: Flow[] = [];
  const ids = Array.isArray(order) ? [...order] : [];
  // Older saved orders predate the webpage preset. Keep every manual move.
  const htmlStart = ids.findIndex(
    (id) => id === "html-game" || id === "html-video",
  );
  if (htmlStart >= 0 && !ids.includes("html-page"))
    ids.splice(htmlStart, 0, "html-page");
  for (const id of ids) {
    const flow = remaining.get(id);
    if (!flow) continue;
    sorted.push(flow);
    remaining.delete(id);
  }
  return sorted.concat([...remaining.values()]);
}
export function projectDefault(project: Project, flows: Flow[]) {
  return flows.find((f) => f.id === project.config.flowId) || presets[0];
}

function sameStages(left: Stage[], right: Stage[]) {
  return left.length === right.length && left.every((stage, i) => {
    const other = right[i];
    return stage.kind === other.kind && stage.title === other.title &&
      stage.instruction === other.instruction && stage.parallel === other.parallel &&
      stage.access === other.access && stage.pinned === other.pinned;
  });
}

function inheritedStages(flow: Flow, permission: Access) {
  // Built-ins inherit the project ceiling. A custom or historical revision
  // with its own stage limits must not get a wider grant by sharing a name.
  const inherit = permission === "full" && presets.some(preset =>
    preset.id === flow.id && sameStages(preset.stages, flow.stages));
  return inherit ? flow.stages.map(stage => ({ ...stage, access: "full" as const })) : flow.stages;
}

// Older drafts only knew their folder default. Executions already carry the
// actual stage list, even when the corresponding template has since changed.
export function restoreWorkflow(
  project: Project,
  flows: Flow[],
  room: { id: string; workflow?: Flow; job?: Job },
): Flow {
  if (room.workflow) return room.workflow;
  const spec = room.job?.spec;
  // Only pre-snapshot drafts can depend on the retired read-only template.
  if (!spec && project.config.flowId === "inspect")
    return {
      id: "saved-" + room.id,
      title: "项目走查",
      description: "只读了解现有实现、定位风险并制定改进方案。",
      stages: [
        stage(
          "analysis",
          "分模块研读",
          "分别研读相关代码，引用文件名与具体行为，给出可复现问题。",
          true,
        ),
        stage(
          "analysis",
          "交叉核对",
          "复核各项发现及优先级，剔除无证据的猜测。",
        ),
        final(),
      ],
    };
  if (!spec) return projectDefault(project, flows);
  const stages = spec.stages.map((s) => ({ ...s, pinned: 0 }));
  return (
    flows.find(
      (f) =>
        f.title === spec.title &&
        (sameStages(f.stages, stages) || sameStages(inheritedStages(f, spec.permission), stages)),
    ) ?? {
      id: "saved-" + room.id,
      title: spec.title,
      description: "按照这次会话保存的阶段执行。",
      stages,
      reportOnFailure: spec.reportOnFailure,
    }
  );
}

// A saved revision must not pick up a newer template's index-based bindings.
export function workflowForRoom(saved: Flow, flows: Flow[], roomId: string) {
  const latest = flows.find((f) => f.id === saved.id);
  if (latest && JSON.stringify(latest) === JSON.stringify(saved)) return latest;
  return { ...saved, id: "saved-" + roomId };
}
export function isDiagnostic(flow: Flow) {
  return (
    !!flow.reportOnFailure &&
    flow.stages[flow.stages.length - 1]?.kind === "summary" &&
    flow.stages.filter((s) => s.kind === "test").length === 1 &&
    flow.stages.every((s) => ["analysis", "test", "summary"].includes(s.kind))
  );
}
export const defaultSkills = (r: Route) => {
  const f = r.family || familyFor(r.model);
  return (
    (
      {
        gpt: "代码实现、接口设计、自动化测试",
        deepseek: "算法、逻辑推理和代码实现",
        gemini: "长文分析、创意设计和综合",
        glm: "独立审查、中文写作与开发",
        claude: "细致审查、架构、叙事和编程",
        kimi: "长资料整理、研究和写作",
        qwen: "多语言实现与测试",
      } as Record<string, string>
    )[f || ""] || "通用分析、实现与核对"
  );
};
export const member = (route: Route): Member => ({
  route: requestRoute(route),
  label: displayRouteTitle(route),
  access: "full",
  skill: defaultSkills(route),
  priority: 3,
  responseLimit: DEFAULT_AGENT_RESPONSE_LIMIT,
  reasoning: supportsProjectReasoning(route) ? DEFAULT_PROJECT_REASONING : undefined,
});
// A historical member's label is part of its memory key. Only translate
// auto-generated labels for display, never rename a seat during restoration.
export function memberTitle(item: Member) {
  return isAntigravityOrchestrator(item.route) &&
    (isOrchestratorModel(item.label) || item.label === item.route.displayName)
    ? displayRouteTitle(item.route)
    : item.label;
}
export function moveInList<T>(items: T[], from: number, to: number) {
  if (
    from === to ||
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    Math.min(from, to) < 0 ||
    Math.max(from, to) >= items.length
  )
    return items;
  const result = items.slice();
  result.splice(to, 0, ...result.splice(from, 1));
  return result;
}
// Only an explicit promotion can change the first slot. The UI also clamps
// pointer previews and keyboard moves, but state must enforce the same limit.
export function reorderMembers(cfg: Config, from: number, to: number): Config {
  if (from < 1 || to < 1 || cfg.main !== 1) return cfg;
  const members = moveInList(cfg.members, from, to);
  return members === cfg.members ? cfg : { ...cfg, members };
}
// Bindings use route IDs. Only main is a 1-based position.
export function promoteMember(cfg: Config, index: number): Config {
  if (!Number.isInteger(index) || !cfg.members[index]) return cfg;
  if (cfg.main === 1 && index === 0) return cfg;
  return { ...cfg, members: moveInList(cfg.members, index, 0), main: 1 };
}
// Migrate only editable project defaults. Never renumber an approved job.
export function restoreProject(project: Project): Project {
  const cfg = project.config;
  const normalizedMembers = cfg.members.map((item) => {
    const route = requestRoute(item.route);
    const responseLimit = normalizeAgentResponseLimit(item.responseLimit);
    const reasoning = supportsProjectReasoning(item.route)
      ? (typeof item.reasoning === "string" && item.reasoning
        ? item.reasoning
        : DEFAULT_PROJECT_REASONING)
      : undefined;
    const generatedAntigravityLabel =
      item.route.engine === "antigravity" &&
      !isAntigravityOrchestrator(item.route) &&
      (item.label === item.route.displayName?.trim() || item.label === item.route.model)
        ? displayRouteTitle(item.route)
        : item.label;
    return route === item.route && item.responseLimit === responseLimit && generatedAntigravityLabel === item.label && reasoning === item.reasoning
      ? item
      : { ...item, route, responseLimit, label: generatedAntigravityLabel, reasoning };
  });
  const members = normalizedMembers.some((item, index) => item !== cfg.members[index])
    ? normalizedMembers
    : cfg.members;
  const needsConcurrencyMigration =
    !Number.isInteger(cfg.parallel) ||
    cfg.parallel < MIN_PROJECT_CONCURRENCY ||
    cfg.parallel > MAX_PROJECT_CONCURRENCY ||
    !Number.isInteger(cfg.accountLimit) ||
    cfg.accountLimit < MIN_PROJECT_CONCURRENCY ||
    cfg.accountLimit > MAX_PROJECT_CONCURRENCY;
  const migrated =
    cfg.maxRollback == null || members !== cfg.members || cfg.orderMode == null || needsConcurrencyMigration
      ? {
          ...cfg,
          maxRollback: cfg.maxRollback ?? 2,
          orderMode: cfg.orderMode ?? "parallel",
          parallel: Number.isInteger(cfg.parallel)
            ? Math.max(MIN_PROJECT_CONCURRENCY, Math.min(MAX_PROJECT_CONCURRENCY, cfg.parallel))
            : 2,
          accountLimit: Number.isInteger(cfg.accountLimit)
            ? Math.max(MIN_PROJECT_CONCURRENCY, Math.min(MAX_PROJECT_CONCURRENCY, cfg.accountLimit))
            : 2,
          members,
        }
      : cfg;
  if (cfg.main === 1) {
    return migrated === cfg ? project : { ...project, config: migrated };
  }
  return {
    ...project,
    config: migrated.members[migrated.main - 1]
      ? promoteMember(migrated, migrated.main - 1)
      : { ...migrated, main: 1 },
  };
}
export function withoutMember(cfg: Config, id: string): Config {
  if (!cfg.members.some((m) => m.route.id === id)) return cfg;
  const lead = cfg.members[cfg.main - 1];
  const members = cfg.members.filter((m) => m.route.id !== id);
  return {
    ...cfg,
    members,
    main: Math.max(1, members.indexOf(lead) + 1),
    bindings: Object.fromEntries(
      Object.entries(cfg.bindings).filter(([, value]) => value !== id),
    ),
  };
}
export function limitedAccess(project: Access, member: Access): Access {
  if (project === "read" || member === "read") return "read";
  return project === "write" || member === "write" ? "write" : "full";
}
export const absolutePath = (s: string) => /^(?:[a-z]:[\\/]|[\\/])/i.test(s);
export const needsFullAccess = (task: Task) =>
  !!task.commands?.length || task.reads.some(absolutePath) || task.writes.some(absolutePath);
export function taskAccess(spec: Spec, task: Task, member: Member): Access {
  const phase = spec.stages[task.stage - 1];
  const cap = limitedAccess(
    limitedAccess(spec.permission, phase.access),
    member.access,
  );
  // Full also governs on-demand external reads without a declared write.
  return task.access
    ? limitedAccess(cap, task.access)
    : task.writes.length || cap === "full"
      ? cap
      : "read";
}
export function initialConfig(routes: Route[], flowId: string): Config {
  return {
    members: routes.map(member),
    orderMode: "parallel",
    main: 1,
    parallel: 2,
    accountLimit: 2,
    permission: "read",
    rules: [],
    test: "static",
    flowId,
    bindings: {},
    repair: true,
    maxRollback: 2,
  };
}
export function projectRoutes(routes: Route[], reports: Reports = {}) {
  const expanded = [...orchestratorOptions(routes)];
  const seen = new Set(routes.map(catalogKey));
  for (const engine of clientIds) {
    if (!installed(reports, engine) || nativeOnlyDefault(engine)) continue;
    for (const model of reports[engine]?.models || []) {
      if (!model.id || model.id === "@default") continue;
      const id = clientModelId(engine, model.id);
      const r = fromClient(engine, id, "catalog-" + engine + "-" + hash(id));
      if (model.name && model.name !== model.id && !isAntigravityOrchestrator(r)) r.displayName = model.name;
      const key = catalogKey(r);
      if (seen.has(key)) continue;
      seen.add(key);
      expanded.push(r);
    }
  }
  return expanded;
}
function hash(value: string) {
  let n = 7;
  for (const c of value) n = (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0;
  return n.toString(36);
}
export function owner(r: Route) {
  return isMagpie(r)
    ? "magpie:" + r.model.split("/")[0].toLowerCase()
    : r.auth === "client"
      ? "client:" + r.engine
      : "api:" + r.base.replace(/\/v1$/, "").toLowerCase();
}
export function entryGoal(goal: string) {
  return /界面|页面|排版|美化|前端|样式|面板|布局|组件|按钮|侧栏|菜单|窗口|入口|网页|配色|\b(?:ui|ux|css|tsx|jsx|html|vite|layout|frontend|theme)\b/i.test(goal)
    && !/禁止读|不得读|不读取|不要读|不读文件|不读项目|别读|只读清单|仅文件名|纯文本|do not read|don't read|no file access/i.test(goal);
}
export function describeEntryPaths(paths?: readonly string[]) {
  if (!paths?.length) return;
  // Graph::paths includes both links and scripts. The first link can be a stylesheet.
  const page = paths.find(path => /^index\.html$/i.test(path));
  const styles: string[] = [], modules: string[] = [];
  for (const path of paths) {
    if (path === page) continue;
    if (/\.(css|less|scss|sass)$/i.test(path)) styles.push(path);
    else modules.push(path);
  }
  let summary = page ? `本机识别的页面入口 ${page}` : "未确认页面入口";
  if (styles.length) summary += ` · 关联样式 ${styles.length === 1 ? styles[0] : styles.length + " 项"}`;
  return { summary, styles, modules };
}
export function getSpec(
  p: Project,
  f: Flow,
  goal: string,
  agentContext: Record<string, ConversationTurn[]> = {},
  roomId?: string,
  brief?: Selection,
): Spec {
  const { flowId, bindings, ...c } = p.config;
  const members = c.members.map((item) => ({
    ...item,
    access: limitedAccess(c.permission, item.access),
    route: requestRoute(item.route),
    // Keep a visible project-level default for every member, while only
    // passing a reasoning override to runtimes with a verified request path.
    reasoning: supportsProjectReasoning(item.route) ? item.reasoning : undefined,
  }));
  return {
    ...c,
    members,
    ...(entryGoal(goal) && f.stages.some(stage => stage.kind === "build") ? { detectEntry: true } : {}),
    ...(roomId ? { projectId: p.id, roomId } : {}),
    goal: goal.trim(),
    ...(isDiagnostic(f) ? { reportOnFailure: true, repair: false } : {}),
    title: f.title,
    root: p.path,
    stages: inheritedStages(f, c.permission).map((s, i) => ({
      ...s,
      pinned:
        s.kind === "summary"
          ? c.main
          : c.members.findIndex(
              (m) => m.route.id === bindings[f.id + "." + i],
            ) + 1,
    })),
    ...(brief ? { brief: references(brief) } : {}),
    agentContext: brief?.compact ? {} : agentContext,
  };
}
export function checkSettings(
  config: Config,
  flow: Flow,
  issue: (route: Route) => string,
) {
  if (!config.members.length || !config.members[config.main - 1])
    return "请选择至少一个可用模型作为主控";
  if (config.members.length > 12) return "每个项目最多授权 12 个模型";
  for (const m of config.members) {
    const why = issue(m.route);
    if (why) return m.label + " · " + why;
  }
  if (config.rules.some((r) => !r.path.trim()))
    return "请填写模块的相对文件名或目录";
  for (const [i, s] of flow.stages.entries()) {
    const pin = config.bindings[flow.id + "." + i];
    const eligible = config.members.filter((m) => !pin || m.route.id === pin);
    if (s.kind !== "summary" && !eligible.length)
      return s.title + " 绑定的模型已移出，请重新选择";
    if (
      s.kind === "slides" &&
      (config.permission === "read" ||
        s.access === "read" ||
        !eligible.some((m) => m.access !== "read"))
    )
      return "PPT 制作需要给项目、制作阶段和成员开放读写权限";
    if (
      s.kind === "test" &&
      config.test !== "static" &&
      (config.permission !== "full" ||
        s.access !== "full" ||
        !eligible.some((m) => m.access === "full"))
    )
      return "运行测试需要项目、测试阶段与测试成员均为完全权限";
  }
  return "";
}
export function readStorage<T>(k: string, d: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(k) || "null");
    return v ?? d;
  } catch {
    return d;
  }
}
