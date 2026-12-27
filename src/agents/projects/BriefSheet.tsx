import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Sheet } from "./Theme";
import { blank, briefLabel, missingFields, selected, toggle, type Draft, type Fact,
  type Note, type Notebook, type NoteRef, type Selection } from "./brief";
import type { Spec } from "./schema";

type Props = {
  spec: Spec;
  source?: string;
  locked: boolean;
  selection?: Selection;
  update: (v?: Selection) => void;
  close: () => void;
};

const states: Record<string,string> = { done:"已交付", busy:"执行中", pending:"待执行", queued:"排队中",
  cancelled:"已停止", rejected:"已退回", checkpoint:"等待复核", failed:"失败", unverified:"待补证" };
function TaskFacts({ fact }: { fact: Fact }) {
  return <div className="handoff-facts">
    <b>{fact.title} · {fact.owner}</b>
    <span>宿主记录 · {states[fact.state] || fact.state} · 第 {fact.attempt} 次尝试 · {fact.next}</span>
    <span>{fact.accepted ? "原轮已验收" : "未确认整轮验收"} · {fact.filesApplied ? "已正式写入" : "未正式写入"}</span>
    <details><summary>核对版本和证据</summary>
      <small>任务 {fact.taskId} · 轮次 {fact.runId}</small>
      <small>快照 {fact.version || "未知"}</small>
      <small>证据 {fact.evidenceIds.join("、") || "未知"}</small>
    </details>
  </div>;
}
function Details({ note }: { note: Note }) {
  const d = note.draft;
  const unknown = missingFields(d);
  return <>
    {note.fact && <TaskFacts fact={note.fact} />}
    <p>{d.kind === "decision" ? "理由 " + d.reason + "\n否决方案 " + (d.rejected || "未知") :
      "人工补充 · 已完成部分 " + (d.progress || "未知") + "\n风险 " + (d.risks || "未知") +
      "\n下一步 " + (d.next || "未知") + "\n尚缺资料 " + (d.missing || "未知")}</p>
    <p>限制 {d.constraints || "未知"}</p>
    <small>来源 {d.source} · {d.shared ? "项目共享" : "仅本房间"}
      {note.previous && " · 已取代 v" + note.previous.version} · {new Date(note.time).toLocaleString()}</small>
    {!!unknown.length && <small className="problem">未知项 · {unknown.join("、")}</small>}
  </>;
}

export function BriefSheet({ spec, source, locked, selection, update, close }: Props) {
  const [book, load] = useState<Notebook>();
  const [chosen, choose] = useState<NoteRef[]>(selection?.refs || []);
  const [compact, setCompact] = useState(!!selection?.compact);
  const [tab, show] = useState<Draft["kind"]>("decision");
  const [draft, edit] = useState<Draft>();
  const [previous, replace] = useState<NoteRef>();
  const [problem, warn] = useState("");
  const [busy, wait] = useState(false);
  const [revokeConfirmation, setRevokeConfirmation] = useState<NoteRef | null>(null);
  const query = () => invoke<Notebook>("flow_notebook", { spec: { ...spec, agentContext: {} }, source });
  useEffect(() => {
    let live = true;
    void query().then(b => { if (live) load(b); }).catch(e => { if (live) warn(String(e)); });
    return () => { live = false; };
  }, []);
  const notes = book?.notes || [];
  const checked = notes.filter(n => selected(chosen, n.reference));
  const stale = checked.length !== chosen.length;
  function reset() { edit(undefined); replace(undefined); warn(""); }
  async function submit(old?: NoteRef, change?: Draft, confirmed = false) {
    if (busy || locked) return;
    if (!change && !confirmed) {
      setRevokeConfirmation(old || null);
      return;
    }
    wait(true);
    warn("");
    try {
      const ref = await invoke<NoteRef>("flow_note", {
        spec:{ ...spec, agentContext: {} },
        edit:{ previous:old, draft:change, confirmed:true },
      });
      // A new revision is never substituted into a previous approval.
      const remain = chosen.filter(r => r.id !== ref.id);
      choose(remain);
      if (selection?.refs.some(r => r.id === ref.id)) {
        const refs = selection.refs.filter(r => r.id !== ref.id);
        update(refs.length ? { refs, compact:selection.compact } : undefined);
      }
      reset();
      load(await query());
    } catch (e) { warn(String(e)); } finally { wait(false); }
  }
  function field(key: Exclude<keyof Draft,"shared"|"kind">, label: string, short=false) {
    if (!draft) return null;
    const attrs = { value:draft[key], maxLength:800,
      onChange:(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        edit({ ...draft, [key]:e.target.value }) };
    return <label>{label}{short ? <input {...attrs}/> : <textarea {...attrs} rows={2}/>}</label>;
  }
  const canUse = !busy && !draft && (!chosen.length || !!book && !stale && chosen.length<=16);
  return <>
  <Sheet title="决定与交接" wide hint="保存在本机应用数据中。仅已勾选且确认的版本会发给获准的项目成员。"
    onClose={close} footer={locked ? <button onClick={close}>关闭</button> : <>
      <button disabled={busy} onClick={() => { update(undefined); close(); }}>本轮不带入</button>
      <button className="primary" disabled={!canUse} onClick={() => {
        update(chosen.length ? { refs:chosen, compact } : undefined); close();
      }}>确认带入 {chosen.length} 条</button>
    </>}>
    <section className="brief-sheet">
      {locked && <p>执行中使用已确认的版本，结束后可修订。下方显示最近的宿主记录。</p>}
      <div className="inline">
        {(["decision","handoff"] as const).map(t => <button key={t} aria-pressed={tab === t}
          disabled={busy} onClick={() => { show(t); reset(); }}>
          {t === "decision" ? "已确认决定" : "当前交接"}</button>)}
      </div>
      {!!problem && <p role="alert" className="problem">{problem}</p>}
      {!book && !problem && <p>正在核对本机记录…</p>}
      {book && !draft && <>{tab === "decision" && !locked &&
        <button className="dash-button" onClick={() => edit(blank(tab))}>新增决定</button>}
        {tab === "handoff" && <>
          <p>完成状态以宿主记录为准。中断前的最后状态仅供核对，后续任务仍需重新验收。</p>
          {!book.facts.length && <p>暂无当前授权范围内的任务交接。批准执行后会在此更新。</p>}
          {book.facts.map(f => <article key={f.key}>
            <TaskFacts fact={f} />
            {!locked && <button onClick={() => edit(blank("handoff", f))}>补充交接</button>}
          </article>)}
        </>}
        {notes.filter(n => n.draft.kind === tab).map(n => <article key={n.reference.id}>
          <label className="brief-check"><input type="checkbox" disabled={locked || busy}
            checked={selected(chosen,n.reference)} onChange={() => choose(toggle(chosen,n.reference))}/>
            <b>{briefLabel(n)}</b></label>
          <Details note={n}/>
          {!locked && n.editable && <div className="inline">
            <button disabled={busy} onClick={() => {replace(n.reference);edit(n.draft);}}>修订</button>
            <button disabled={busy} onClick={() => void submit(n.reference)}>撤销记录</button>
          </div>}
        </article>)}
        {!locked && stale && <p role="alert" className="problem">部分记录已变更或当前通道不可见，请重新选择。
          <button onClick={() => choose(checked.map(n=>n.reference))}>移除失效引用</button></p>}
      </>}
      {draft && <div className="brief-edit">
        <h3>{previous ? "修订 v" + previous.version : tab === "decision" ? "确认项目决定" : "人工补充交接"}</h3>
        <div className="form-row">{field("module","适用模块",true)}{field("source","公开来源",true)}</div>
        {tab === "decision" ? <>
          {field("decision","决定")}{field("reason","理由")}{field("rejected","明确否决的方案")}
          <label className="brief-check"><input type="checkbox" checked={draft.shared}
            onChange={e => edit({...draft,shared:e.target.checked})} />作为项目级决定共享给其他房间</label>
        </> : <>
          {field("progress","已完成部分（人工说明）")}{field("risks","未决风险")}
          {field("next","下一步")}{field("missing","尚缺资料")}
        </>}
        {field("constraints","关键限制")}
        {!!missingFields(draft).length && <p>留空将标为未知 · {missingFields(draft).join("、")}</p>}
        <div className="inline"><button disabled={busy} onClick={reset}>取消编辑</button>
          <button className="primary" disabled={busy} onClick={() => void submit(previous,draft)}>确认保存</button>
        </div>
      </div>}
      {!draft && !!checked.length && <div className="brief-preview">
        <h3>将带入的记录</h3>{checked.map(n => <p key={n.reference.id}>{briefLabel(n)}</p>)}
        <label className="brief-check"><input type="checkbox" disabled={locked}
          checked={compact} onChange={e=>setCompact(e.target.checked)}/>使用短交接</label>
        <small>开启后仅带入所选记录和本轮材料。保留原公开历史、本轮完整任务、交付和证据。默认沿用完整历史。</small>
      </div>}
    </section>
  </Sheet>
  {revokeConfirmation && <Sheet
    title="撤销记录"
    onClose={() => setRevokeConfirmation(null)}
    footer={<>
      <button onClick={() => setRevokeConfirmation(null)}>取消</button>
      <button className="strong" onClick={() => { const old = revokeConfirmation; setRevokeConfirmation(null); void submit(old, undefined, true); }}>确定撤销</button>
    </>}
  >
    <p>撤销本条记录？引用此版本的后续计划需要重新选择。</p>
  </Sheet>}
  </>;
}
