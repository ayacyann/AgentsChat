import {
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { DotsSixVertical, LockSimple } from "@phosphor-icons/react";

type GripProps = {
  index: number;
  total: number;
  label: string;
  move: (from: number, to: number) => void;
};

export function MemberGrip(props: GripProps) {
  if (props.index === 0)
    return (
      <span
        className="lead-lock"
        role="img"
        aria-label="主控固定在第一位"
        title="主控固定在第一位，选择其他成员设为主控即可更换"
      >
        <LockSimple size={15} weight="duotone" />1
      </span>
    );
  return <OrderGrip {...props} firstMovable={1} />;
}

// Drag only the handle. Inputs, permission selectors and scrolling the card
// stay native in both WebView2 and browsers. Keep the actual array unchanged
// until release so that Escape, lost capture and pointercancel are reversible.
export function OrderGrip({
  index,
  total,
  label,
  move,
  firstMovable = 0,
}: GripProps & { firstMovable?: number }) {
  const stop = useRef<null | (() => void)>(null);
  useEffect(() => () => stop.current?.(), []);
  const fixed = index < firstMovable || total - firstMovable < 2;
  const title = fixed
    ? "添加更多成员后可调整顺序"
    : firstMovable
      ? "仅成员可排序 · ↑ ↓ 移动，Home / End 移到成员首位或末位"
      : "拖动排序 · 也可按 ↑ ↓ 移动，Home / End 置顶或置底";
  function start(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button || !e.isPrimary || fixed || stop.current) return;
    const grip = e.currentTarget;
    const group = grip.closest<HTMLElement>("[data-order-list]");
    const scroller = group?.closest<HTMLElement>(
      ".sheet-content, .project-aside, .quick-pins",
    );
    if (!group || !scroller) return;
    const cards = Array.from(
      group.querySelectorAll<HTMLElement>(":scope > [data-order-item]"),
    );
    const card = cards[index];
    if (cards.length !== total || !card?.contains(grip)) return;
    e.preventDefault();
    const { pointerId, clientY: startY } = e;
    let x = e.clientX,
      y = startY,
      target = index,
      dragging = false,
      frame = 0;
    const rects = cards.map((c) => c.getBoundingClientRect());
    const bounds = scroller.getBoundingClientRect();
    const top = Math.max(
      bounds.top,
      scroller
        .querySelector(".sticky-tabs, :scope > header")
        ?.getBoundingClientRect().bottom || 0,
    );
    const scrollStart = scroller.scrollTop;
    const base = rects[index];
    const gap = rects[firstMovable + 1].top - rects[firstMovable].bottom;
    const inBounds = () =>
      x >= bounds.left - 10 &&
      x <= bounds.right + 10 &&
      y >= bounds.top - 12 &&
      // The sheet footer can cover the lower edge at short heights. Keep a
      // handle whose target is still inside the viewport draggable instead of
      // cancelling the reorder merely because the overlay owns that strip.
      y <= Math.max(bounds.bottom + 12, window.innerHeight - 2);
    const draw = () => {
      const delta = y - startY + scroller.scrollTop - scrollStart;
      const shift = Math.max(
        rects[firstMovable].top - base.top,
        Math.min(delta, rects[total - 1].bottom - base.bottom),
      );
      const center = base.top + base.height / 2 + shift;
      target = index;
      let best = Number.POSITIVE_INFINITY;
      rects.forEach((rect, i) => {
        if (i < firstMovable) return;
        const dist = Math.abs(rect.top + rect.height / 2 - center);
        if (dist < best) {
          target = i;
          best = dist;
        }
      });
      if (!inBounds()) target = index;
      cards.forEach((c, i) => {
        if (i < firstMovable) return;
        const step =
          i > index && i <= target ? -1 : i < index && i >= target ? 1 : 0;
        c.style.setProperty(
          "--order-shift",
          (i === index ? shift : step * (base.height + gap)) + "px",
        );
      });
      grip.dataset.position = String(target + 1);
    };
    const autoScroll = () => {
      frame = 0;
      if (!dragging || !inBounds()) return;
      const pace = Math.max(
        -14,
        Math.min(
          14,
          y < top + 28
            ? y - top - 28
            : y > bounds.bottom - 28
              ? y - bounds.bottom + 28
              : 0,
        ),
      );
      if (!pace) return;
      const old = scroller.scrollTop;
      scroller.scrollTop += pace;
      draw();
      if (old !== scroller.scrollTop) frame = requestAnimationFrame(autoScroll);
    };
    const track = (p: PointerEvent) => {
      if (p.pointerId !== pointerId) return;
      x = p.clientX;
      y = p.clientY;
      if (!dragging && Math.abs(y - startY) < 4) return;
      if (!dragging) {
        dragging = true;
        group.classList.add("sorting");
        card.classList.add("dragged");
      }
      draw();
      if (!frame) frame = requestAnimationFrame(autoScroll);
    };
    const finish = (p: PointerEvent) => {
      if (p.pointerId !== pointerId) return;
      track(p);
      const commit = dragging && target !== index && inBounds();
      cancel();
      if (commit) move(index, target);
      else grip.focus({ preventScroll: true });
    };
    const escape = (k: KeyboardEvent) => {
      if (k.key === "Escape") {
        k.preventDefault();
        k.stopPropagation();
        cancel();
      }
    };
    const cancel = () => {
      cancelAnimationFrame(frame);
      grip.removeEventListener("pointermove", track);
      grip.removeEventListener("pointerup", finish);
      grip.removeEventListener("pointercancel", cancel);
      grip.removeEventListener("lostpointercapture", cancel);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
      if (grip.hasPointerCapture(pointerId))
        grip.releasePointerCapture(pointerId);
      group.classList.remove("sorting");
      card.classList.remove("dragged");
      cards.forEach((c) => c.style.removeProperty("--order-shift"));
      grip.dataset.position = String(index + 1);
      stop.current = null;
    };
    grip.setPointerCapture(pointerId);
    grip.addEventListener("pointermove", track);
    grip.addEventListener("pointerup", finish);
    grip.addEventListener("pointercancel", cancel);
    grip.addEventListener("lostpointercapture", cancel);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
    stop.current = cancel;
  }
  return (
    <button
      type="button"
      className="order-grip"
      data-position={index + 1}
      disabled={fixed}
      title={title}
      aria-label={
        "排序 " + label + "，第 " + (index + 1) + " 位，共 " + total + " 位"
      }
      aria-keyshortcuts="ArrowUp ArrowDown Home End"
      onPointerDown={start}
      onKeyDown={(e) => {
        if (stop.current) return;
        const to = (
          {
            ArrowUp: index - 1,
            ArrowDown: index + 1,
            Home: firstMovable,
            End: total - 1,
          } as Record<string, number>
        )[e.key];
        if (to === undefined) return;
        e.preventDefault();
        if (to >= firstMovable && to < total && to !== index) {
          const grip = e.currentTarget;
          move(index, to);
          requestAnimationFrame(() => {
            grip.focus({ preventScroll: true });
            grip.scrollIntoView({ block: "nearest" });
          });
        }
      }}
    >
      <DotsSixVertical weight="bold" size={17} />
    </button>
  );
}
