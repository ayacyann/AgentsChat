export type NoteRef = { id: string; version: number };
export type Selection = { refs: NoteRef[]; compact: boolean };
export type Fact = {
  runId: string; taskId: string; key: string; title: string; owner: string;
  state: string; attempt: number; version: string; evidenceIds: string[];
  accepted: boolean; filesApplied: boolean; next: string;
};
export type Draft = {
  kind: "decision" | "handoff"; module: string; source: string; constraints: string;
  decision: string; reason: string; rejected: string; shared: boolean;
  sourceRun: string; sourceKey: string; progress: string; risks: string;
  next: string; missing: string;
};
export type Note = {
  reference: NoteRef; previous?: NoteRef; time: number; draft: Draft; fact?: Fact; editable: boolean;
};
export type Notebook = { notes: Note[]; facts: Fact[] };
export function blank(kind: Draft["kind"], fact?: Fact): Draft {
  return { kind, module: fact?.title || "", source: fact ? "本机任务交接" : "用户确认",
    constraints: "", decision: "", reason: "", rejected: "", shared: false,
    sourceRun: fact?.runId || "", sourceKey: fact?.key || "", progress: "", risks: "", next: "", missing: "" };
}
export function selected(refs: NoteRef[], row: NoteRef) {
  return refs.some(r => r.id === row.id && r.version === row.version);
}
export function toggle(refs: NoteRef[], row: NoteRef) {
  const keep = refs.filter(r => r.id !== row.id);
  return selected(refs, row) ? keep : [...keep, row];
}
export function briefLabel(note: Note) {
  const d = note.draft;
  return d.module + " v" + note.reference.version + " · " +
    (note.fact ? note.fact.owner + " / 下一步 " + (d.next || "未知") : d.decision);
}
export function missingFields(d: Draft) {
  return (d.kind === "decision" ? [["限制",d.constraints],["否决方案",d.rejected]]
    : [["限制",d.constraints],["已完成部分",d.progress],["风险",d.risks],["下一步",d.next],["尚缺资料",d.missing]])
    .filter(([, v]) => !v.trim()).map(([key]) => key);
}
export function references(selection?: Selection) {
  if (!selection) return undefined;
  return { compact: selection.compact === true, refs: selection.refs.map(({id,version}) => ({id,version})) };
}
