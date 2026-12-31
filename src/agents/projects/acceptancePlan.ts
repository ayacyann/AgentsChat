import riskRules from "./acceptanceRisk.json" with { type: "json" };
import { taskAccess, type Proof, type Spec, type Task, type View } from "./schema.ts";
import { skippedCheck } from "./deliveryMode.ts";

export type CaseTest = NonNullable<View["caseTest"]>;

function supported(test: Spec["test"]): test is CaseTest {
  return test === "node" || test === "python" || test === "cargo";
}

function knownTest(source: string): CaseTest | undefined {
  if (/(?:^|\/)test[^/]*\.py$/.test(source)) return "python";
  if (/^tests\/.*\.rs$/.test(source)) return "cargo";
  if (/\.test\.[cm]?js$/.test(source)) return "node";
}

export function riskReason(spec: Spec, task: Task) {
  if (task.enabled === false || !task.writes.some(path => path.trim())) return "";
  const text = [spec.goal, task.goal, task.title, task.accept, ...task.writes].join(" ").toLowerCase();
  return riskRules.find(rule => rule.words.some(word => text.includes(word)))?.reason ?? "";
}

// Show edits immediately. An untouched host flag also covers a newer native
// rule that a saved desktop UI might not recognize.
export function previewRisk(spec: Spec, task: Task, original?: Task): Task {
  const same = original && task.goal === original.goal && task.accept === original.accept &&
    task.title === original.title && task.writes.join("\n") === original.writes.join("\n");
  const highRisk = task.enabled !== false && (!!riskReason(spec, task) || !!(same && original.highRisk));
  return highRisk === !!task.highRisk ? task : { ...task, highRisk };
}

function suggest(tasks: Task[]): CaseTest {
  for (const task of tasks) {
    for (const file of [...(task.criteria ?? []).map(c => c.source), ...task.writes]) {
      if (/\.rs$/i.test(file)) return "cargo";
      if (/\.py$/i.test(file)) return "python";
      if (/\.(?:[cm]?js|jsx|ts|tsx)$/i.test(file)) return "node";
    }
  }
  return "node";
}

export function casePlan(spec: Spec, tasks: Task[], selected?: CaseTest) {
  const active = tasks.filter(t => t.enabled !== false);
  const paths = new Set(active.flatMap(t => [...t.reads, ...t.writes]).map(p => p.replace(/\\/g, "/")));
  const names = new Set<string>();
  const runners = new Set<CaseTest>();
  const missing: number[] = [];
  const required: number[] = [];
  const tests = active.filter(t => spec.stages[t.stage - 1]?.kind === "test");
  const reviews = active.filter(t => spec.stages[t.stage - 1]?.kind === "review");
  let problem = "";
  tasks.forEach((task, i) => {
    if (task.enabled === false) return;
    const cases = task.criteria ?? [];
    const risky = task.highRisk && task.writes.some(p => p.trim());
    const mustTest = risky || cases.some(c => c.required);
    if (mustTest) required.push(i);
    let incomplete = (risky && !cases.length) || cases.length > 4;
    for (const c of cases) {
      const source = c.source?.replace(/\\/g, "/") ?? "";
      if ([c.input, c.expected, c.source, c.caseName].some(s => !s?.trim() || [...s].length > 250 ||
          /\p{Cc}/u.test(s)) || !paths.has(source) || /^(?:\/|[a-z]:)/i.test(source) || names.has(c.caseName)) {
        incomplete = true;
        continue;
      }
      names.add(c.caseName);
      const runner = knownTest(source);
      if ((risky || c.required) && runner) runners.add(runner);
    }
    if (incomplete) missing.push(i);
    if (mustTest && !tests.some(t => t.stage > task.stage))
      problem ||= "任务 #" + (i + 1) + " 之后需要运行检查。请启用对应阶段或让主控重新规划。";
    if ((task.highRisk || task.independentRequired) && !reviews.some(t => t.stage >= task.stage))
      problem ||= "任务 #" + (i + 1) + " 需要独立审查。请启用对应阶段或让主控重新规划。";
  });
  if (required.length && tests.some(t => {
    const member = spec.members[t.model - 1];
    return !member || taskAccess(spec, t, member) !== "full";
  })) {
    problem ||= spec.permission !== "full"
      ? "运行测试需要完全权限。请先暂存计划，在“权限与测试”中授权后恢复。"
      : "运行检查需要完全权限。请核对测试阶段和该任务的成员权限。";
  }
  const choose = required.length > 0 && !supported(spec.test);
  const [matched] = runners;
  if (runners.size > 1 || (matched && supported(spec.test) && matched !== spec.test))
    problem ||= "本轮测试方式无法覆盖所有必测文件，请让主控重新规划。";
  const suggested = supported(spec.test) ? spec.test : matched ?? suggest(required.map(i => tasks[i]));
  const planned = required.flatMap(i => (tasks[i].criteria ?? [])
    .filter(c => tasks[i].highRisk || c.required).map(c => ({ task: i + 1, ...c })));
  const files = [...new Set(planned.map(c => c.source))];
  return { missing, required, files, planned, problem, choose, matched, suggested,
    blocked: !!problem || choose || missing.length > 0 || (!!selected && !required.length) };
}

// A successful command can still have run the wrong tests. Only compare
// the current receipt with work delivered before its own test stage.
export function caseCoverage(view: View, proof: Proof) {
  const skipped = skippedCheck(proof);
  const applicable = proof.current ? view.cells
    .filter(t => t.enabled !== false && t.stage < proof.stage)
    .flatMap(t => t.criteria ?? []) : [];
  const matches = proof.evidence && proof.evidence.runId === view.id &&
    proof.evidence.specVersion === view.specVersion && proof.evidence.snapshotId === view.snapshotId;
  const verified = !skipped && proof.ok && (!proof.current || matches) ? proof.verifiedCases ?? [] : [];
  const failed = !skipped && !proof.ok && matches
    ? applicable.filter(c => proof.failedCases?.includes(c.caseName)) : [];
  const missing = applicable.filter(c => !verified.includes(c.caseName) && !failed.includes(c));
  const required = applicable.filter(c => c.required).length;
  const pending = missing.filter(c => c.required).length;
  const state = skipped ? "skipped" : !proof.ok ? "failed" : pending ? "unverified" : "done";
  const label = skipped ? "未执行" : !proof.ok ? "失败" : required
    ? "必测 " + (required - pending) + "/" + required : "通过";
  return { state, label, verified, missing, failed };
}
