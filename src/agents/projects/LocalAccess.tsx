import { FolderOpen, TerminalWindow } from "@phosphor-icons/react";
import type { Cell, LocalCommand } from "./schema";

export type ExternalScope = {
  id: string;
  entries: { task: number; member: string; reads: string[]; writes: string[]; commands: LocalCommand[] }[];
};

export function scopeFromError(error: unknown) {
  if (!error || typeof error !== "object" || !("externalScope" in error)) return;
  const scope = error.externalScope as ExternalScope;
  if (typeof scope?.id === "string" && Array.isArray(scope.entries) && scope.entries.length) return scope;
}

function CommandView({ item }: { item: LocalCommand }) {
  return <div className="local-command">
    <div><TerminalWindow size={15} /> <strong>{item.program}</strong></div>
    <span>运行目录</span><code>{item.cwd || "当前项目"}</code>
    {item.args.length > 0 && <>
      <span>参数</span>
      <div className="local-args">{item.args.map((arg, n) => <code key={n}>{arg || '""'}</code>)}</div>
    </>}
  </div>;
}

export function AccessConfirmation({ scope }: { scope: ExternalScope }) {
  const commands = scope.entries.reduce((n, row) => n + row.commands.length, 0);
  return <div className="external-scope">
    {commands > 0 && <p className="callout" role="note">
      <TerminalWindow />
      这 {commands} 条命令将以当前用户身份在真实目录运行，可直接修改文件或联网。放弃任务无法撤销命令的影响。输出经脱敏后交给执行成员，请只批准可信命令。
    </p>}
    <p className="caption">完全权限成员可按任务需要补读其他本机文件。下列写入均为候选，预览或验收时另行确认。</p>
    {scope.entries.map(row => <section className="external-entry" key={row.task}>
      <strong>任务 #{row.task} · {row.member}</strong>
      {row.reads.map(p => <div key={"r" + p}><span>外部读取</span><code>{p}</code></div>)}
      {row.writes.map(p => <div key={"w" + p}><span>候选写入</span><code>{p}</code></div>)}
      {row.commands.map((item, i) => <CommandView key={i} item={item} />)}
    </section>)}
  </div>;
}

export function LocalOperations({ cell }: { cell: Cell }) {
  return <>
    {!!cell.externalReads?.length && <details className="local-record">
      <summary><FolderOpen /> 已按需读取 {cell.externalReads.length} 项外部资料</summary>
      {cell.externalReads.map(item => <div className="mono-path" key={item.path}>
        {item.directory ? "目录" : "文件"} · {item.path}
      </div>)}
    </details>}
    {cell.commands?.map((item, i) => {
      const receipt = cell.commandResults?.[i];
      return <details className="local-record" key={i}>
        <summary><TerminalWindow /> 本机命令 {i+1} · {receipt ? receipt.ok ? "进程成功退出" : "执行失败" : "暂无执行回执"}</summary>
        <CommandView item={receipt ? { ...item, program: receipt.program, cwd: receipt.cwd } : item} />
        {receipt && <pre className="cmd">{receipt.output || "无输出"}</pre>}
      </details>;
    })}
  </>;
}

export function CommandEditor({ index, items = [], allowed, disabled, update }: {
  index: number;
  items?: LocalCommand[];
  allowed: boolean;
  disabled: boolean;
  update: (items: LocalCommand[]) => void;
}) {
  if (!allowed && !items.length) return null;
  const patch = (i: number, change: Partial<LocalCommand>) =>
    update(items.map((item, n) => i === n ? { ...item, ...change } : item));
  return <div className="local-editor">
    <div className="inline spaced">
      <b>本机命令{items.length ? " · " + items.length : ""}</b>
      {allowed && items.length < 4 && <button className="soft" type="button" disabled={disabled}
        aria-label={"添加本机命令 " + index}
        onClick={() => update([...items, {program:"", args:[], cwd:""}])}>添加命令</button>}
    </div>
    {!allowed && <small>当前权限或阶段不支持本机命令，请移除命令或调整授权。</small>}
    {items.map((item, i) => <div className="command-editor" key={i}>
      <div className="inline spaced">
        <b>命令 {i+1}</b>
        <button className="text-action" type="button" disabled={disabled}
          aria-label={"移除本机命令 " + index + "-" + (i+1)}
          onClick={() => update(items.filter((_, n) => n !== i))}>移除</button>
      </div>
      <label>程序
        <input type="text" disabled={disabled} value={item.program}
          placeholder="程序名或可执行文件的绝对路径，例如 git"
          onChange={e => patch(i, { program: e.target.value })} />
      </label>
      <label>运行目录
        <input type="text" disabled={disabled} value={item.cwd} placeholder="留空为当前项目，可填外部目录的绝对路径"
          onChange={e => patch(i, { cwd: e.target.value })} />
      </label>
      <label>参数 · 每行一个，含空格的路径无需额外引号
        <textarea disabled={disabled} rows={3} value={item.args.join("\n")} placeholder={"status\n--short"}
          onChange={e => patch(i, {args: e.target.value ? e.target.value.split("\n") : []})} />
      </label>
    </div>)}
  </div>;
}
