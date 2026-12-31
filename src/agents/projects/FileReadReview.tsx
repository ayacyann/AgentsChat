import { useEffect, useRef } from "react";
import { Check, Crosshair, ShieldCheck, Warning, X } from "@phosphor-icons/react";
import type { FileChoice, FileReview, RequestedFile } from "./fileAccess";

export function FileReadReview({ review, disabled, locate, choose, direct }: {
  review: FileReview;
  disabled: boolean;
  direct: boolean;
  locate: (index: number, access: "reads" | "writes", path: string) => void;
  choose: (file: RequestedFile, choice: FileChoice, task?: number) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    const scroller = node.closest<HTMLElement>(".continuation-info");
    if (scroller) scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }, [review.original]);

  return <div className="scope-review" ref={panel} tabIndex={-1} role="region" aria-label="确认文件读取范围">
    {review.files.map((file, index) => {
      const pending = file.items.filter(item => !item.choice).length;
      const grantable = file.items.every(item => item.grant);
      const many = file.items.length > 1;
      return <section className="scope-blocked" key={file.path} aria-label={file.path}>
        <div className="scope-top">
          <strong>
            {grantable ? <ShieldCheck size={16} /> : <Warning size={16} />}
            {review.files.length > 1 && <small>{index + 1}/{review.files.length}</small>}
            <span>{file.path} · 第 {file.line} 行</span>
          </strong>
          <span className="scope-count" role="status" data-done={!pending}>
            {pending ? "待处理 " + pending + " 项" : "已处理 " + file.items.length + " 项"}
          </span>
          {many && <div className="scope-batch">
            {grantable && <button type="button" disabled={disabled || file.items.every(item => item.choice === "allow")}
              onClick={() => choose(file, "allow")}>全部授权</button>}
            <button type="button" disabled={disabled || file.items.every(item => item.choice === "remove")}
              onClick={() => choose(file, "remove")}>全部移除</button>
          </div>}
        </div>
        <p>{file.changed && !!pending && <b>文件或权限已变化，请重新选择。</b>}{file.reason}。{grantable
          ? "授权仅限本轮读取脱敏副本。"
          : "请改用已脱敏的 UTF-8 文本，或移除引用。"}
          移除只改任务清单，保留原文件。{direct && (review.action === "approve_write" ? "批准后直接实施。" : "本次仅生成候选。")}
        </p>
        <div className="scope-options">
          {file.items.map(({ task, choice, reads, writes, grant }) => {
            const mode = reads && writes ? "读写" : writes ? "写入" : "读取";
            const title = review.original[task - 1].title;
            const target = "任务 #" + task + " · " + mode;
            return <div className="scope-choice" key={task} role="group" aria-label={target} data-choice={choice}>
              <button type="button" className="scope-locate" aria-label={"定位" + target}
                title={"定位" + target + " · " + title} disabled={disabled || choice === "remove"}
                onClick={() => locate(task - 1, writes ? "writes" : "reads", file.path)}>
                <Crosshair size={14} /><b>#{task} · {mode}</b><span>{title}</span>
              </button>
              <div className="scope-buttons">
                {grant && <button type="button" aria-pressed={choice === "allow"}
                  disabled={disabled} onClick={() => choose(file, "allow", task)}
                  title={choice === "allow" ? "再次点击可撤销授权" : "仅允许此任务读取本轮脱敏副本"}>
                  {choice === "allow" ? <><Check />已授权</> : <><ShieldCheck />授权读取</>}
                </button>}
                <button type="button" aria-pressed={choice === "remove"} disabled={disabled}
                  onClick={() => choose(file, "remove", task)}
                  title={choice === "remove" ? "再次点击可恢复原路径" : "从此任务的" + mode + "清单移除，保留磁盘文件"}>
                  {choice === "remove" ? <><Check />已移除</> : <><X />移除</>}
                </button>
              </div>
            </div>;
          })}
        </div>
      </section>;
    })}
  </div>;
}
