import { useState } from "react";
import {
  GitBranch,
  ArrowUp,
  ArrowDown,
  SortAscending,
  Code,
  TestTube,
  Joystick,
  Layout,
  Browser,
  FilmStrip,
  GameController,
  PresentationChart,
  BookOpen,
  MagicWand,
} from "@phosphor-icons/react";
import { Sheet } from "./Theme";
import { OrderGrip } from "./OrderGrip";
import { type Flow, moveInList, workflowOrderKey } from "./schema";

const icons = {
  develop: Code,
  "program-test": TestTube,
  "game-test": Joystick,
  "html-page": Layout,
  "html-game": Browser,
  "html-video": FilmStrip,
  paper: BookOpen,
  game: GameController,
  slides: PresentationChart,
  general: GitBranch,
} as Record<string, typeof Code>;
export function WorkflowChoices({
  flows,
  selected,
  choose,
}: {
  flows: Flow[];
  selected?: string;
  choose: (flow: Flow) => void;
}) {
  const compact = selected === undefined;
  return (
    <div
      className={compact ? "flow-grid compact" : "flow-grid"}
      role="group"
      aria-label="全部工作流"
    >
      {flows.map((f) => {
        const Icon = icons[f.id] || MagicWand;
        return (
          <button
            key={f.id}
            data-flow={f.id}
            aria-pressed={compact ? undefined : f.id === selected}
            className={"flow-choice " + f.id}
            onClick={() => choose(f)}
            title={f.description ? f.title + " · " + f.description : f.title}
          >
            <span className="flow-symbol">
              <Icon size={compact ? 18 : 21} weight="duotone" />
            </span>
            <span>
              <strong>{f.title}</strong>
              {!compact && (
                <small>
                  {f.id.startsWith("saved-")
                    ? "会话版本"
                    : f.stages.length + " 个阶段"}
                </small>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function SortWorkflows({ open }: { open: () => void }) {
  return (
    <button
      type="button"
      className="text-action sort-flows"
      aria-label="工作流排序"
      onClick={open}
    >
      <SortAscending size={16} /> 排序
    </button>
  );
}

export function WorkflowOrder({
  flows,
  defaults,
  save,
  close,
}: {
  flows: Flow[];
  defaults: Flow[];
  save: (ids: string[]) => void;
  close: () => void;
}) {
  const [draft, set] = useState(flows);
  const [error, fail] = useState("");
  const move = (from: number, to: number) =>
    set((items) => moveInList(items, from, to));
  function confirmOrder() {
    const ids = draft.every((flow, i) => flow.id === defaults[i].id)
      ? []
      : draft.map((f) => f.id);
    try {
      localStorage.setItem(workflowOrderKey, JSON.stringify(ids));
      save(ids);
      close();
    } catch {
      fail("无法保存排序，请先检查本机存储空间。");
    }
  }
  return (
    <Sheet
      title="工作流排序"
      hint="拖动左侧手柄或使用箭头。新建协作和新项目任务共用此顺序，已选工作流保持不变。"
      onClose={close}
      footer={
        <>
          <button className="restore-flows" onClick={() => set(defaults)}>
            恢复默认顺序
          </button>
          <button onClick={close}>取消</button>
          <button className="strong" onClick={confirmOrder}>
            保存排序
          </button>
        </>
      }
    >
      {error && <p role="alert">{error}</p>}
      <div data-order-list className="workflow-order">
        {draft.map((f, i) => {
          const Icon = icons[f.id] || MagicWand;
          return (
            <div
              className={"order-row " + f.id}
              key={f.id}
              data-order-item={f.id}
            >
              <OrderGrip
                label={f.title}
                index={i}
                total={draft.length}
                move={move}
              />
              <span className="flow-symbol">
                <Icon size={19} weight="duotone" />
              </span>
              <b title={f.title}>{f.title}</b>
              <small>
                {icons[f.id] ? f.stages.length + " 个阶段" : "自定义"}
              </small>
              <button
                aria-label={"上移 " + f.title}
                onClick={() => move(i, i - 1)}
                disabled={i === 0}
              >
                <ArrowUp />
              </button>
              <button
                aria-label={"下移 " + f.title}
                onClick={() => move(i, i + 1)}
                disabled={i === draft.length - 1}
              >
                <ArrowDown />
              </button>
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
