import { sameConnection } from "../engines.ts";
import { absolutePath, type Job, type Spec, type Stage, type Task, type View } from "./schema.ts";

export function canRecheckWritten(view: View) {
  const deferred = view.status === "partial" && view.deferredDelivery &&
    (view.filesApplied || view.deferredDelivery.disposition === "disk") && !view.acceptedSnapshot;
  return (deferred || (view.status === "interrupted" && view.previewWritten && !view.filesApplied)) &&
    !!view.changes?.length && view.offlineFrom !== "applying" && view.offlineFrom !== "stopping";
}

// A lost native overlay cannot be approved or rolled back. Create an editable
// read-only checklist over current project files. The archived job is kept in
// history, never passed to the host as an approval, a diff, or a test report.
export function writtenRecheck(job: Job, base: Spec): { spec: Spec; tasks: Task[] } {
  const { view, spec: previous } = job;
  if (!canRecheckWritten(view) || previous.root !== base.root ||
      previous.projectId !== base.projectId || previous.roomId !== base.roomId)
    throw Error("无法确认原项目和会话，未读取文件。请带入原目标重新规划。");

  const paths = new Set(view.changes.map(c => c.path));
  const projectFile = (path: string) => path && !absolutePath(path) && !path.includes(":") &&
    !path.split(/[/\\]/).some(p => !p || p === "." || p === "..");
  if (view.changes.some(c => c.binary || c.nature === "delete" || !projectFile(c.path)))
    throw Error("复验仅支持项目内已写入的文本文件。请核对其他文件后带入原目标重新规划。");
  const authors = new Set(view.changes.map(c => c.author));
  for (const c of view.contributions ?? []) if (paths.has(c.path)) authors.add(c.member);
  if ([...authors].some(n => !previous.members[n - 1]?.route))
    throw Error("原文件作者记录不完整，请先核对分工，再带入原目标重新规划。");
  const eligible = (model: number) => {
    const member = base.members[model - 1];
    return member && model !== base.main && [...authors].every(n => {
      const old = previous.members[n - 1].route;
      return old.id !== member.route.id && !sameConnection(old, member.route);
    });
  };
  const oldReviewer = view.cells.find(c => c.enabled !== false &&
    previous.stages[c.stage - 1]?.kind === "review");
  const preferred = oldReviewer && previous.members[oldReviewer.model - 1]?.route;
  const reviewer = base.stages.find(s => s.kind === "review")?.pinned ||
    (preferred && base.members.findIndex((m, i) => eligible(i + 1) && sameConnection(m.route, preferred)) + 1) ||
    base.members.findIndex((_, i) => eligible(i + 1)) + 1;
  if (!eligible(reviewer))
    throw Error("复验需要一位未参与原文件实现的审查成员。请检查项目模型池和审查阶段的固定分工。");

  const inputs = view.cells.filter(c => c.enabled !== false &&
    (c.writes.some(path => paths.has(path)) || c.criteria?.some(k => k.required)));
  if (![...paths].every(p => inputs.some(c => c.writes.includes(p))))
    throw Error("部分写入文件无法对应原任务，请带入原目标重新规划。");
  const stages: Stage[] = [];
  const tasks: Task[] = [];
  const stage = (kind: Stage["kind"], title: string, pinned: number, instruction: string) =>
    stages.push({ kind, title, pinned, instruction, parallel: kind === "analysis" || kind === "review",
      access: kind === "test" ? "full" : "read" });
  const task = (model: number, title: string, goal: string, accept: string, reads: string[], after: number[]): Task =>
    ({ enabled: true, model, stage: stages.length, title, goal, accept, reads, after,
      why: "按当前项目授权重新核验磁盘内容", writes: [], commands: [] });
  stage("analysis", "核对已写入文件", 0, "依据当前磁盘文件和原验收条件核对。旧轮结果不能作为本轮证据。");
  for (const cell of inputs) {
    const criteria = (cell.criteria ?? []).filter(c => c.required).map(c => ({ ...c }));
    const reads = [...new Set([...cell.writes.filter(p => paths.has(p)), ...criteria.map(c => c.source)])];
    if (reads.some(p => !projectFile(p) || (!paths.has(p) && !view.cells.some(c =>
      c.enabled !== false && [...c.reads, ...c.writes].includes(p)))))
      throw Error("测试文件超出原项目清单，请带入原目标重新规划。");
    tasks.push({ ...task(base.main, [...("核对 · " + cell.title)].slice(0, 100).join(""),
      "逐项核对所列文件是否满足原验收标准，列出可定位的证据和缺口。", cell.accept, reads, []),
      criteria, independentRequired: true });
  }
  const sources = tasks.map((_, i) => i + 1);
  const required = tasks.some(t => t.criteria?.length);
  if (required || base.test !== "static") {
    const pinned = base.stages.find(s => s.kind === "test")?.pinned ?? 0;
    const tester = pinned || (base.members[base.main - 1]?.access === "full" ? base.main
      : base.members.findIndex(m => m.access === "full") + 1);
    if (!tester || base.members[tester - 1]?.access !== "full" || base.permission !== "full")
      throw Error("复验测试需要有运行权限的项目和测试成员。原权限没有继承，请核对项目设置。");
    stage("test", "复验测试", pinned, "仅根据本轮授权运行的测试结果核对覆盖与失败。");
    tasks.push(task(tester, "核对测试证据", "逐项说明本轮测试结果和未覆盖项。", "仅采信新测试回执。", [], [...sources]));
    sources.push(tasks.length);
  }
  stage("review", "独立复验", reviewer, "只复核当前项目文件。引用本轮证据，列出实际未完成项。");
  const files = [...paths];
  const reports: number[] = [];
  while (files.length) {
    tasks.push({ ...task(reviewer, "独立核对当前文件", "按本轮证据独立判断所列文件是否符合要求。",
      "明确引用本轮任务和测试证据，如实说明缺口。", files.splice(0, 10), [...sources]), independentRequired: true });
    reports.push(tasks.length);
  }
  stage("summary", "主控汇总", base.main, "仅报告当前磁盘内容的复验结论，不替代原轮验收。");
  tasks.push(task(base.main, "汇总复验交付", "按原目标交付本次核验结果和仍需处理的内容。",
    "区分已核对、未覆盖与未通过项，不能宣称原轮已验收。", [], reports));
  if (tasks.length > 16) throw Error("复验任务超过 16 项，请拆分后重新规划。");
  const spec: Spec = {
    ...base, title: "已写入文件复验", stages, moduleMode: false, reportOnFailure: false,
    goal: "本次复验仅限项目内已写入的文件。交付核验报告，旧版差异已离线，不推定当前内容等同原候选，不写入或撤回文件。\n原目标：" + previous.goal,
    agentContext: {}, detectEntry: false, deliveryMode: undefined, deliveryStageMap: undefined,
    brief: undefined, reportSourceId: undefined,
  };
  return { spec, tasks };
}
