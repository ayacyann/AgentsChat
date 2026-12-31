import { needsFullAccess, taskAccess, type Job, type Proof, type Spec, type Stage, type Task, type View } from "./schema.ts";

export const deliveryLabels = {
  analyzeThenImplement: "先分析后实施",
  implement: "直接实施",
  analysis: "仅分析",
  auto: "自动判断",
} as const;
export type DeliveryMode = keyof typeof deliveryLabels;
export const defaultDelivery: DeliveryMode = "analyzeThenImplement";
export const reportGoal = "根据所选报告实施已确认且可验证的改进。先核对现有文件，优先处理高优先级问题，保留现有功能并补充回归测试。";
export const deliveryTips: Record<DeliveryMode, string> = {
  analyzeThenImplement: "先核对现状。分析结束后由你授权实施，按分工写入项目文件，再核对差异并验收。",
  implement: "批准计划后直接实施。可在执行中写入项目文件，验收时再次核对差异。",
  analysis: "仅交付文字结论，不改文件，不执行本机任务命令。",
  auto: "由主控根据目标选择交付报告或文件，计划批准后才执行。",
};

export function deliveryChoice(value?: DeliveryMode): DeliveryMode {
  return value && Object.prototype.hasOwnProperty.call(deliveryLabels, value) ? value : defaultDelivery;
}

const writableStage = (s: Stage) => s.kind === "build" || s.kind === "slides";
const canWrite = (s: Spec) => s.permission !== "read" && s.stages.some(stage =>
  writableStage(stage) && stage.access !== "read" &&
  s.members.some((m, i) => (!stage.pinned || i === stage.pinned - 1) && m.access !== "read"));

export function textOnly(goal: string) {
  // Keep explicit negative instructions stronger than a default mode. A request
  // to inspect existing files ("检查一下") by itself is not such a boundary.
  return /(?:只|仅)(?:做|需|需要|进行|输出|给出)?(?:分析|建议|给建议|出报告|报告|文字|文本|数字|审查|检查不改)|(?:^|[\s，,。；;：:])(?:保持|全程|严格)?只读(?:[，,。；;\s]|分析|核对|检查|审查|$)/u.test(goal)
    || /纯(?:文字|文本)(?!文件)|(?:先不|暂不|不需要|不要|禁止|不得|无需|不允许|别|不)(?:进行|实际|直接)?(?:修改|写入|改动|更改|编辑|写|改|实施)(?:(?:任何|项目|仓库|源|实际|本地|当前|现有|的)*(?:代码|文件|源码|仓库|项目|内容)|[，,。；;\s]|$)/u.test(goal)
    || /\b(?:read[- ]only|no (?:file )?(?:edits|changes|writes)|do not (?:modify|edit|write) (?:any )?(?:files|code))\b/iu.test(goal);
}
const explicitWrite = (goal: string) =>
  /(?:修改|修复|直接实施|落地实现|改动|更新|编辑|创建|新增|新建|生成|写入|保存为|导出)(?:一下|一个|一份|现有|项目|当前|源|的|到|本地|实际|对应|以下|相关|这个|这些|全部)*(?:代码|文件|样式|页面|功能|脚本|源码|组件|界面|文档|模块|项目|补丁)|(?:请|需要|继续|直接|并)(?:修改|修复|实施|实现|写入)|(?:写入|保存为|新建|修改|创建|交付)\s*\S+\.[a-z0-9]+\b|\.[a-z0-9]+\s*(?:实现|编写|制作)/iu.test(goal);

const prelude: Stage = {
  title: "实施前分析", kind: "analysis", pinned: 0, parallel: true, access: "read",
  instruction: "根据本轮目标核对现状和证据，定位问题、影响范围与验收方法。输出后续成员可直接采用的实施建议与风险，不改文件，不执行命令。",
};

export type Delivery = { spec: Spec; hint: string; problem: string };
export class DeliveryError extends Error {}

/** Project only this run. Stage bindings have already been resolved by getSpec. */
export function prepareDelivery(base: Spec, selected: DeliveryMode, sourceId?: string): Delivery {
  const requested = sourceId ? "implement" : deliveryChoice(selected);
  const text = textOnly(base.goal);
  const capable = canWrite(base);
  const needsImplementation = requested === "implement" || (!text && explicitWrite(base.goal) && requested !== "analysis");
  let mode = requested;
  let problem = "";
  let hint = deliveryTips[mode];
  if (requested === "implement" && text) {
    problem = sourceId ? "当前要求只分析。请调整实施范围或取消引用报告。"
      : "目标要求只读或仅输出文字，请改选仅分析或调整实施范围。";
  } else if (text || base.reportOnFailure || !base.stages.some(writableStage)) {
    mode = "analysis";
    hint = text ? "目标明确要求只读或纯文本，本轮仅分析。" : "当前工作流只交付分析或测试报告，不写入文件。";
    if (!text && needsImplementation) problem = "当前工作流没有实施阶段，请切换到程序开发等可写工作流。";
  } else if (!capable && needsImplementation) {
    problem = "实施需要可写权限。请检查项目、实施阶段和对应成员的权限，或改用仅分析。";
  } else if (!capable) {
    mode = "analysis";
    hint = "当前权限仅支持分析。实施需要项目、阶段和成员都有写入权限。";
  } else if (requested === "auto" && needsImplementation) {
    mode = "implement";
    hint = "已识别文件修改要求，本轮直接实施。";
  }

  const spec: Spec = { ...base, deliveryMode: mode };
  if (sourceId) {
    spec.reportSourceId = sourceId;
    // Reports are explicit data for the planner. Do not send old model turns,
    // images, review stamps or task instructions again.
    spec.agentContext = {};
  }
  if (mode === "analysis" && !base.reportOnFailure) {
    // An explicit analysis request must not accidentally export slides, run
    // a project test recipe or ask a model to implement a preset's example.
    spec.stages = base.stages.map(s => writableStage(s)
      ? { ...s, kind: "analysis", title: "分析与建议",
          instruction: "围绕目标进行只读核对，在答复中给出依据、结论和建议，不修改文件。" }
      : s);
    spec.test = "static";
  }
  if (mode === "analyzeThenImplement" && capable) {
    const firstBuild = base.stages.findIndex(writableStage);
    if (!base.stages.slice(0, firstBuild).some(s => s.kind === "analysis")) {
      if (base.stages.length >= 10) problem = "工作流已满 10 个阶段。请在实施前设置分析阶段，或选择直接实施。";
      else {
        const full = base.permission === "full" && base.stages[firstBuild].access === "full";
        spec.stages = [{ ...prelude, access: full ? "full" : "read" }, ...base.stages];
        spec.deliveryStageMap = [-1, ...base.stages.map((_, i) => i)];
      }
    }
  }
  if (mode === "implement" && base.stages[0]?.kind === "analysis" && base.stages.some(writableStage)) {
    const start = base.stages.findIndex(s => s.kind !== "analysis");
    spec.stages = base.stages.slice(start);
    spec.deliveryStageMap = spec.stages.map((_, i) => i + start);
  }
  return { spec, hint, problem };
}

export function canConvert(job: Job, projectId?: string, roomId?: string, root?: string) {
  const { spec, view } = job;
  const canonical = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return !!view.id && view.status === "done" && !!view.summary?.trim() &&
    !view.filesApplied && !view.previewWritten && !view.changes.length &&
    !view.cells.some(c => c.enabled !== false && c.writes?.length) &&
    (!projectId || [spec.projectId, view.projectId].every(id => !id || id === projectId)) &&
    (!roomId || [spec.roomId, view.roomId].every(id => !id || id === roomId)) &&
    (!root || canonical(spec.root) === canonical(root));
}

export function reportFor(spec: Spec, history: Job[]) {
  if (!spec.reportSourceId) return undefined;
  return history.find(item => item.view.id === spec.reportSourceId &&
    canConvert(item, spec.projectId, spec.roomId, spec.root));
}

export function withReport(spec: Spec, history: Job[]) {
  if (!spec.reportSourceId) return spec;
  const source = reportFor(spec, history);
  if (!source || spec.deliveryMode !== "implement") throw Error("找不到当前项目会话的原始分析报告，请重新选择。未发送请求。");
  return { ...spec, reportText: source.view.summary };
}

export function permissionProblem(spec: Spec, task: Task) {
  const member = spec.members[task.model - 1];
  const stage = spec.stages[task.stage - 1];
  if (!member || !stage) return "请核对执行模型和阶段。";
  const access = taskAccess(spec, task, member);
  if (access !== "full" && needsFullAccess(task)) {
    return "此任务含外部文件或本机命令，需要完全权限。可调整分工或移除对应项目。";
  }
  if (access === "read" && task.writes.some(p => p.trim())) {
    return "有写入路径，当前权限为只读。请改派可写成员、调整任务权限或移除写入路径。";
  }
  if (stage.kind === "test" && spec.test !== "static" && access !== "full") {
    return "运行测试需要完全权限。请核对成员、阶段和任务权限。";
  }
  return "";
}

export function deliveryOverview(spec: Spec, tasks: Task[], view: Pick<View, "plannedTargets">) {
  const key = (p: string) => p.trim().replace(/\\/g, "/").toLowerCase();
  const enabled = tasks.filter(t => t.enabled !== false);
  const reads = new Set(enabled.flatMap(t => t.reads.map(key)).filter(Boolean));
  const writes = new Set(enabled.flatMap(t => t.writes.map(key)).filter(Boolean));
  let added = 0, unknown = 0;
  for (const path of writes) {
    const state = view.plannedTargets?.[path];
    if (state === "add") added++;
    else if (state !== "modify") unknown++;
  }
  let problem = "";
  if (spec.deliveryMode === "analysis" && (writes.size || enabled.some(t => t.commands?.length))) {
    problem = "仅分析模式不允许写入或本机任务命令。";
  } else if (spec.deliveryMode === "implement" || spec.deliveryMode === "analyzeThenImplement") {
    const writer = enabled.find(t => t.writes.some(p => p.trim()));
    if (!writer) problem = "实施计划缺少写入文件。请添加目标路径或要求主控重新规划。";
    else if (spec.deliveryMode === "analyzeThenImplement" &&
      !enabled.some(t => t.stage < writer.stage && spec.stages[t.stage - 1]?.kind === "analysis")) {
      problem = "请保留至少一项实施前的分析任务。";
    }
  }
  if (!problem) {
    for (const [i, t] of tasks.entries()) {
      const warning = permissionProblem(spec, t);
      if (warning) {
        problem = "任务 #" + (i + 1) + " · " + warning;
        break;
      }
    }
  }
  return { read: reads.size, write: writes.size, added, unknown, problem };
}

export const skippedCheck = (proof: Proof) => proof.skipped ||
  (proof.fileCount === 0 && proof.command?.startsWith("静态检查") && /已检查 0 个候选文件/.test(proof.text));
