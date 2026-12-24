import {
  defaultTitle,
  type Route,
  sameConnection,
  isMagpie,
  clientIds,
  type Reports,
  fromClient,
  installed,
  nativeOnlyDefault,
} from "../engines.ts";
import { familyFor } from "../catalog.ts";
export type Access = "read" | "write" | "full";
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
  route: Route;
  label: string;
  access: Access;
  priority: number;
  skill: string;
  group?: string;
};
export const orderModes = {
  specialty: "同组依次执行",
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
  title: string;
  description: string;
  stages: Stage[];
};
export type Config = {
  members: Member[];
  orderMode?: keyof typeof orderModes;
  main: number;
  parallel: number;
  accountLimit: number;
  permission: Access;
  rules: Rule[];
  test: keyof typeof checks;
  repair: boolean;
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
  root: string;
  goal: string;
  title: string;
  stages: Stage[];
};
export type Task = {
  stage: number;
  model: number;
  title: string;
  goal: string;
  why: string;
  accept: string;
  reads: string[];
  writes: string[];
  after: number[];
};
export type Cell = Task & {
  state: string;
  note: string;
  started: number;
  ended: number;
  attempt: number;
  actual: string;
  output: string;
};
export type Proof = {
  stage: number;
  attempt: number;
  command: string;
  ok: boolean;
  text: string;
  elapsed: number;
};
export type Change = {
  path: string;
  nature: "add" | "modify";
  bytes: number;
  author: number;
  binary: boolean;
};
export type Diff = {
  path: string;
  before: string;
  after: string;
  binary: boolean;
};
export const phases = {
  planning: "正在拆分",
  plan: "核对计划",
  working: "执行中",
  paused: "已暂停",
  testApproval: "等待测试授权",
  preview: "待验收",
  applying: "应用中",
  stopping: "停止中",
  done: "已完成",
  cancelled: "已取消",
  failed: "未通过",
  interrupted: "已中断",
};
export type View = {
  id: string;
  status: keyof typeof phases;
  message: string;
  cells: Cell[];
  events: { time: number; text: string }[];
  changes: Change[];
  tests: Proof[];
  afterTest?: string[];
  started: number;
  ended: number;
  stage: number;
  peak: number;
  calls: number;
  version: number;
  round: number;
  fileCount: number;
  summary: string;
};
export type Job = { spec: Spec; view: View };
export const ended = (v: View) =>
  ["done", "cancelled", "failed", "interrupted"].includes(v.status);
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
    id: "inspect",
    title: "项目走查",
    description: "只读了解现有实现、定位风险并制定改进方案。",
    stages: [
      stage(
        "analysis",
        "分模块研读",
        "分别研读相关代码，引用文件名与具体行为，给出可复现问题。",
        true,
      ),
      stage("analysis", "交叉核对", "复核各项发现及优先级，剔除无证据的猜测。"),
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
  route,
  label: route.displayName?.trim() || defaultTitle(route),
  access: "full",
  skill: defaultSkills(route),
  priority: 3,
});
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
export function reorderMembers(cfg: Config, from: number, to: number): Config {
  const lead = cfg.members[cfg.main - 1];
  const members = moveInList(cfg.members, from, to);
  // Stage bindings use route IDs. Only the lead is stored as a 1-based index.
  return { ...cfg, members, main: Math.max(1, members.indexOf(lead) + 1) };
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
export function initialConfig(routes: Route[], flowId: string): Config {
  return {
    members: routes.map(member),
    orderMode: "specialty",
    main: 1,
    parallel: 2,
    accountLimit: 1,
    permission: "read",
    rules: [],
    test: "static",
    flowId,
    bindings: {},
    repair: true,
  };
}
export function projectRoutes(routes: Route[], reports: Reports = {}) {
  const expanded = [...routes];
  for (const engine of clientIds) {
    if (!installed(reports, engine) || nativeOnlyDefault(engine)) continue;
    for (const model of reports[engine]?.models || []) {
      if (!model.id || model.id === "@default") continue;
      const r = fromClient(
        engine,
        model.id,
        "catalog-" + engine + "-" + hash(model.id),
      );
      if (model.name && model.name !== model.id) r.displayName = model.name;
      if (!expanded.some((it) => sameConnection(it, r))) expanded.push(r);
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
export function getSpec(p: Project, f: Flow, goal: string): Spec {
  const { flowId, bindings, ...c } = p.config;
  return {
    ...c,
    goal: goal.trim(),
    title: f.title,
    root: p.path,
    stages: f.stages.map((s, i) => ({
      ...s,
      pinned:
        s.kind === "summary"
          ? c.main
          : c.members.findIndex(
              (m) => m.route.id === bindings[flowId + "." + i],
            ) + 1,
    })),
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
