import {
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { DotsSixVertical } from "@phosphor-icons/react";

// Drag only the handle. Inputs, permission selectors and scrolling the card
// stay native in both WebView2 and browsers. Keep the actual array unchanged
// until release so that Escape, lost capture and pointercancel are reversible.
export function OrderGrip({
  index,
  total,
  label,
  move,
}: {
  index: number;
  total: number;
  label: string;
  move: (from: number, to: number) => void;
}) {
  const stop = useRef<null | (() => void)>(null);
  useEffect(() => () => stop.current?.(), []);
  const title = "拖动排序 · 也可按 ↑ ↓ 移动，Home / End 置顶或置底";
  function start(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button || !e.isPrimary || total < 2 || stop.current) return;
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
    const gap = rects[1].top - rects[0].bottom;
    const inBounds = () =>
      x >= bounds.left - 10 &&
      x <= bounds.right + 10 &&
      y >= bounds.top - 12 &&
      y <= bounds.bottom + 12;
    const draw = () => {
      const delta = y - startY + scroller.scrollTop - scrollStart;
      const shift = Math.max(
        rects[0].top - base.top,
        Math.min(delta, rects[total - 1].bottom - base.bottom),
      );
      const center = base.top + base.height / 2 + shift;
      target = index;
      let best = Number.POSITIVE_INFINITY;
      rects.forEach((rect, i) => {
        const dist = Math.abs(rect.top + rect.height / 2 - center);
        if (dist < best) {
          target = i;
          best = dist;
        }
      });
      if (!inBounds()) target = index;
      cards.forEach((c, i) => {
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
      disabled={total < 2}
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
            Home: 0,
            End: total - 1,
          } as Record<string, number>
        )[e.key];
        if (to === undefined) return;
        e.preventDefault();
        if (to >= 0 && to < total && to !== index) {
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
