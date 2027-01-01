import { memo, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowsClockwise,
  CaretDown,
  Plus,
  PushPin,
  X,
} from "@phosphor-icons/react";
import { describeRoute, isAntigravityOrchestrator, labels, orchestratorOptions, routeModelLabel, sameConnection, type Route } from "./engines";
import { ModelPicker, routeName } from "./ModelPicker";
import { Portrait } from "./Portrait";
import { Sheet } from "./projects/Theme";
import { readStorage, moveInList } from "./projects/schema";
import { OrderGrip } from "./projects/OrderGrip";

import { pinStorage as key } from "./pool";
const matches = (a: Route, b: Route) =>
  (a.id === b.id && sameConnection(a, b)) || (isAntigravityOrchestrator(a) && isAntigravityOrchestrator(b));
function load() {
  const stored = readStorage<unknown>(key, null);
  if (!Array.isArray(stored)) return null;
  return stored.filter(
    (r): r is Route =>
      !!r &&
      typeof r.id === "string" &&
      typeof r.model === "string" &&
      typeof r.base === "string" &&
      Object.prototype.hasOwnProperty.call(labels, r.engine) &&
      typeof r.provider === "string",
  );
}

type Props = {
  routes: Route[];
  current?: Route;
  start: (route: Route) => void;
  reason: (route: Route) => string;
  disabled: boolean;
  configure?: () => void;
  refresh: () => void;
  checking: boolean;
  revision: number;
  onDelete?: (route: Route, label: string) => Promise<boolean>;
};
export const SoloShortcuts = memo(function SoloShortcuts({
  routes,
  current,
  start,
  reason,
  disabled,
  configure,
  refresh,
  checking,
  revision,
  onDelete,
}: Props) {
  // Keep only route descriptors (credentials are stored in the OS keychain).
  // Never resolve a saved selection by model name alone or across endpoints.
  const [localRevision, changed] = useState(0);
  const [editing, lock] = useState(false);
  // A pool deletion updates persisted pins as a single transaction. Reload
  // the pins in place so the dialog, search and active filter stay open.
  const saved = useMemo(load, [revision, localRevision]);
  const [picker, open] = useState<number | null>(null);
  const [error, warn] = useState("");
  const heading = useRef<HTMLDivElement>(null);
  // Pins belong to the user. A gateway scan must not create shortcuts.
  const pins = orchestratorOptions(saved ?? []).map(
    (r) => routes.find((entry) => entry.id === r.id && sameConnection(entry, r)) ?? r,
  );
  const save = (values: Route[]) => {
    if (editing) return false;
    try {
      localStorage.setItem(key, JSON.stringify(values));
      changed((n) => n + 1);
      warn("");
      return true;
    } catch {
      warn("无法保存常用模型，请检查本机存储空间。");
      return false;
    }
  };
  const remove = (i: number) => save(pins.filter((_, j) => j !== i));
  const pinned = (r: Route) => pins.some((o) => matches(o, r));
  const toggle = (r: Route) => {
    if (pinned(r)) save(pins.filter((o) => !matches(o, r)));
    else save([...pins.filter((o) => o.id !== r.id), r]);
  };
  const replacing = picker !== null && picker >= 0;
  const choose = (r: Route) => {
    if (disabled || reason(r)) return;
    if (picker !== null && picker >= 0) {
      const next = pins.slice();
      const found = next.findIndex((o) => matches(o, r));
      if (found !== -1) next[found] = pins[picker];
      next[picker] = r;
      if (!save(next.filter((o, i) => o.id !== r.id || i === picker))) return;
    } else start(r);
    open(null);
  };
  async function deleteChoice(r: Route) {
    if (editing || !onDelete) return;
    lock(true);
    warn("");
    try {
      await onDelete(r, routeName(r));
    } catch (err) {
      warn(String(err));
    } finally {
      lock(false);
    }
  }
  const close = () => {
    if (editing) return;
    open(null);
    warn("");
  };
  return (
    <>
      <div className="solo-heading" ref={heading}>
        <small>单独对话</small>
        <button
          type="button"
          aria-label="选择单聊模型"
          className="text-action"
          disabled={disabled}
          onClick={() => open(-1)}
          title="选择单聊模型或编辑常用列表"
        >
          <Plus size={14} />
          选择
        </button>
      </div>
      {pins.length > 0 ? (
        <div className="solo-list" aria-label="常用单聊模型">
          {pins.map((r, i) => {
            const why = reason(r);
            const label = routeName(r);
            const sameName = pins.some(
              (o, n) => n !== i && routeName(o) === label,
            );
            const selected = current && matches(current, r);
            return (
              <div
                className={"solo-row" + (selected ? " chosen" : "")}
                key={r.id}
                data-route={r.id}
              >
                <button
                  type="button"
                  className="solo-start"
                  disabled={disabled}
                  title={[label, describeRoute(r), routeModelLabel(r), why]
                    .filter(Boolean)
                    .join("\n")}
                  aria-label={"单聊 " + label + " · " + describeRoute(r)}
                  aria-current={selected ? "true" : undefined}
                  onClick={() => (why ? open(i) : start(r))}
                >
                  <Portrait route={r} size={28} />
                  <span>
                    <b>{label}</b>
                    {why ? (
                      <small className="unavailable">{why}</small>
                    ) : sameName ? (
                      <small>{describeRoute(r)}</small>
                    ) : null}
                  </span>
                </button>
                <button
                  className="solo-replace"
                  title={"更换 " + label}
                  aria-label={"更换常用模型 " + label}
                  disabled={disabled}
                  onClick={() => open(i)}
                >
                  <CaretDown size={14} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <button
          className="solo-empty"
          disabled={disabled}
          onClick={() => open(-1)}
        >
          <PushPin size={17} />
          添加常用模型
        </button>
      )}
      {picker !== null &&
        heading.current &&
        createPortal(
          <Sheet
            title={replacing ? "更换常用模型" : "选择单聊模型"}
            hint={
              replacing
                ? "选择通道替换「" +
                  routeName(pins[picker]) +
                  "」。选择其他常用模型会交换位置，已有对话保持原通道。"
                : "点模型开始单聊。图钉管理常用列表，垃圾桶从模型池删除通道。"
            }
            onClose={close}
            wide
            footer={
              <>
                {error && (
                  <small className="problem" role="alert">
                    {error}
                  </small>
                )}
                {configure && (
                  <button
                    className="text-action go-configure"
                    disabled={editing}
                    onClick={() => {
                      close();
                      configure();
                    }}
                  >
                    配置供应商
                  </button>
                )}
                <button
                  disabled={checking || editing}
                  onClick={refresh}
                  className="soft"
                >
                  <ArrowsClockwise className={checking ? "turn" : ""} />
                  {checking ? "检测中" : "重新检测"}
                </button>
                <button className="strong" onClick={close}>
                  {replacing ? "取消" : "完成"}
                </button>
              </>
            }
          >
            {!replacing && pins.length > 0 && (
              <>
                <div className="pin-caption">
                  <b>左侧常用 · {pins.length}</b>
                  <small>拖动排序，修改自动保存</small>
                </div>
                <div className="quick-pins" data-order-list>
                  {pins.map((r, i) => (
                    <div data-order-item={r.id} key={r.id} className="pin-row">
                      <OrderGrip
                        index={i}
                        total={pins.length}
                        label={routeName(r)}
                        move={(from, to) => save(moveInList(pins, from, to))}
                      />
                      <Portrait route={r} size={25} />
                      <strong>{routeName(r)}</strong>
                      <small>{describeRoute(r)}</small>
                      <button
                        aria-label={"移除常用 " + routeName(r)}
                        title="从常用列表移除"
                        onClick={() => remove(i)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
            <ModelPicker
              routes={routes}
              context={replacing ? "replace" : "solo"}
              select={choose}
              pin={replacing ? undefined : toggle}
              pinned={pinned}
              editing={editing}
              remove={!replacing && onDelete ? deleteChoice : undefined}
              issue={reason}
            />
          </Sheet>,
          heading.current.closest(".shell")!,
        )}
    </>
  );
});
