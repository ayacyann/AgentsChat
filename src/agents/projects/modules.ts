import type { Spec, Task } from "./schema";

export function moduleLayout(tasks: Task[]) {
  const groups = new Map<string, number[]>();
  for (const [i, t] of tasks.entries()) {
    if (!t.module) continue;
    const ids = groups.get(t.module.name) || [];
    ids.push(i);
    groups.set(t.module.name, ids);
  }
  return groups;
}

// Membership is attached to actual authorized tasks. The final task in each
// module performs coordination, so no extra model or hidden job is created.
export function assignModule(tasks: Task[], position: number, name: string) {
  const next = tasks.map((t,i) => i===position ? {
    ...t, module: name ? {name,owner:false} : undefined,
  } : t);
  const last = moduleLayout(next);
  return next.map((t,i) => {
    if (!t.module) return t;
    const ids = last.get(t.module.name)!;
    return {...t, module:{name:t.module.name,owner:ids[ids.length-1]===i}};
  });
}

// Preview the host's derived edges without modifying the explicit dependencies
// that will be submitted for validation or saved for a later recovery.
export function prerequisites(tasks: Task[], i: number) {
  const t = tasks[i];
  const sources = new Set(t.after);
  if (t.integration || t.module?.owner) {
    tasks.slice(0,i).forEach((other,n)=>{
      if (other.module && (t.integration || other.module.name===t.module?.name)) sources.add(n+1);
    });
  }
  return [...sources].sort((a,b)=>a-b);
}

export function moduleWarning(spec: Spec, tasks: Task[]) {
  const children = tasks.filter(t=>t.module);
  const reviews = tasks.filter(t=>t.integration);
  if (!children.length && !reviews.length) return "";
  if (!spec.moduleMode || spec.reportOnFailure) return "当前工作流未启用分组，请恢复平级分工。";
  if (children.length < 2) return "至少选择两项子交付，单项任务可直接派发。";
  if ([...children,...reviews].some(t=>t.enabled===false)) return "分组中有已停用的任务，请先更新分工。";
  if (reviews.length!==1 || !reviews[0].integration?.criterion.trim()) return "请指定一项独立集成审查，并填写集成判据。";
  const review = reviews[0];
  if (children.some(t=>t.model===review.model)) return "集成审查者参与了子交付，请在下方改派独立成员。";
  if (tasks.some(t=>t.enabled!==false && (t.writes.length || t.module) && t.stage>=review.stage))
    return "集成审查必须安排在全部交付之后。";
  const index = review.integration?.index;
  if (index) {
    const writer = tasks.filter(t=>t.writes.includes(index.path));
    if (!children.some(t=>t.module?.name===index.exportModule && t.writes.length) ||
      writer.length!==1 || !writer[0].module || writer[0].module.name===index.exportModule)
      return "请选择导出模块和另一模块写入的 JSON 索引。";
  }
  return "";
}
