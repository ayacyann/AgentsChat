import { useState } from "react";
import type { Change, View } from "./schema";
import { Sheet } from "./Theme";
import "./delivery-choices.css";

export function fileOutcome(v: View) {
  const d = v.deferredDelivery;
  if (!d) return "";
  switch (d.disposition) {
    case "written": return d.previous ? "已写入返工前的修改 · 未验收" : "已写入当前修改 · 未验收";
    case "kept": return "已保留当前写入 · 未验收";
    case "disk": return "仅交付报告 · 已保留磁盘现状，文件需核对";
    case "report": return "仅交付报告 · 未写入候选文件";
  }
}

const numbers = (ids: number[]) => ids.map(id => "#" + id).join("、");

export function DeliveryChoices({ view, hidden, disabled, error, close, inspect, act, lead }: {
  view: View;
  hidden: boolean;
  disabled: boolean;
  error: string;
  close: () => void;
  inspect: (path: string) => void;
  act: (action: string, snapshot?: string) => void;
  lead: (action: string) => void;
}) {
  const [useLead, summarize] = useState(true);
  const options = view.deliveryOptions;
  if (!options || hidden) return null;
  const failed = view.tests.filter(t => t.current && !t.ok && !t.skipped);
  const previous = options.previous;
  const choice = (action: string, id?: string) => act(action + (useLead ? "" : "_local"), id);
  const versions = (changes: Change[], older: boolean) => (
    <div className="delivery-option">
      <div>
        <b>{older ? "返工前的完整快照" : view.previewWritten ? "保留项目里的改动" : "把现有改动写入项目"}</b>
        <small>{older ? "整组写入，不混入返工后的内容。" : "保留写入权限与磁盘冲突检查。"}未通过项会列入报告。</small>
        <details>
          <summary>核对 {changes.length} 个文件的差异</summary>
          {changes.map(c => <button type="button" disabled={disabled} key={c.path}
            onClick={() => inspect((older ? ":before-repair:" : "") + c.path)}>{c.path}</button>)}
        </details>
      </div>
      <button type="button" className="strong" disabled={disabled}
        onClick={() => older ? choice("deliver_previous", previous?.snapshotId) : choice("deliver_write")}>
        {older ? "写入返工前版本" : view.previewWritten ? "保留当前写入" : "写入当前修改"}
      </button>
    </div>
  );
  return <Sheet
    title="交付与继续"
    hint={view.status === "testApproval" ? "本次测试尚未运行。可以现在交付，之后再决定是否复验。" :
      failed.length ? "有 " + failed.length + " 项检查未通过。可以先交付，也可以继续修订。" : "仍有未核验项，请选择本轮如何结束或继续。"}
    onClose={() => { if (!disabled) close(); }}
    footer={<>
      {error && <small className="delivery-problem" role="alert">{error}</small>}
      <button type="button" className="soft" disabled={disabled} onClick={close}>返回</button>
    </>}
  >
    <div className="delivery-choices">
      <div className="delivery-head">
        <b>现在交付</b>
        <small>暂缓后续测试和审查，保留记录，标记为“部分交付 · 未验收”。</small>
      </div>
      {options.writeCurrent && versions(view.changes, false)}
      {previous && versions(previous.changes, true)}
      <div className="delivery-option">
        <div>
          <b>{view.previewWritten ? "保留磁盘现状" : "不写入文件"}</b>
          <small>{view.previewWritten ? "不撤回已写入的文件，不再写入其他候选。" :
            !options.writeCurrent && !previous ? "没有可直接写入的项目修改。可保留失败原因和未完成清单。" :
              "保存报告和差异记录。结束后如需写入，需重新生成候选。"}</small>
        </div>
        <button type="button" className="soft" onClick={() => choice("deliver_report")} disabled={disabled}>仅交付报告</button>
      </div>
      <label className="delivery-summary">
        <input type="checkbox" checked={useLead} disabled={disabled} onChange={e => summarize(e.target.checked)} />
        <span>交付时由主控补充未通过项摘要
          <small>最多额外请求 1 次，可能计费。取消勾选或主控不可用时，直接使用本机报告。</small>
        </span>
      </label>
      {options.leadTasks.length > 0 && <>
        <div className="delivery-head"><b>继续完成</b></div>
        <div className="delivery-option">
          <div>
            <b>主控负责 {numbers(options.leadTasks)}</b>
            <small>{options.independent.length > 0 && numbers(options.independent) + " 仍由独立审查者执行。"}
              按原授权修订，运行测试前仍会确认。{view.previewWritten && "涉及重做的写入会先撤回预览。"}
              {options.leadBudget ? "本次确认后最多再请求 64 次。" : "沿用本轮剩余额度。"}模型调用可能计费。</small>
          </div>
          <button type="button" className="strong" disabled={disabled}
            onClick={() => lead(options.leadBudget ? "leadBudget" : "lead")}>授权主控继续</button>
        </div>
      </>}
    </div>
  </Sheet>;
}
