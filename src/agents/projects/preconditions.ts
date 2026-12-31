import type { PreconditionEvidence } from "./schema.ts";

export function checkLabel(status: string) {
  switch (status) {
    case "passed": return "通过";
    case "candidate": return "待生成";
    case "failed": return "未通过";
    case "blocked": return "受阻";
    default: return "未知";
  }
}

/** Keep every task and operation. Only the display is grouped by the host's full path. */
export function checksByFile(items: PreconditionEvidence[]) {
  const files = new Map<string, PreconditionEvidence[]>();
  for (const item of items) {
    const checks = files.get(item.path);
    if (checks) checks.push(item);
    else files.set(item.path, [item]);
  }
  return Array.from(files, ([path, checks]) => {
    const primary = checks.find(c => c.status === "failed")
      ?? checks.find(c => c.status !== "passed" && c.status !== "candidate")
      ?? checks.find(c => c.status === "candidate")
      ?? checks[0];
    const counts = new Map<string, number>();
    for (const { operation } of checks) counts.set(operation, (counts.get(operation) ?? 0) + 1);
    const operations = Array.from(counts, ([name, n]) => `${name} ${n} 项`).join(" · ");
    return { path, primary, operations, checks };
  });
}
