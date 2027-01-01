import { useRef, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";

type Side = "left" | "right";

/** A keyboard and pointer accessible column divider for the two app rails. */
export function SidebarResize({
  side,
  width,
  min,
  max,
  onResize,
}: {
  side: Side;
  width: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  function finish() {
    start.current = null;
    document.body.classList.remove("resizing-sidebar");
  }
  function begin(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);
    const shell = handle.closest<HTMLElement>(".shell");
    const cssVar = side === "left" ? "--nav-width" : "--pool-width";
    let latestWidth = width;
    start.current = { x: event.clientX, width };
    document.body.classList.add("resizing-sidebar");
    const move = (next: PointerEvent) => {
      if (!start.current) return;
      const delta = next.clientX - start.current.x;
      latestWidth = clamp(start.current.width + (side === "left" ? delta : -delta));
      if (shell) {
        const value =
          side === "left"
            ? shell.classList.contains("open")
              ? `min(${latestWidth}px, max(180px, 100vw - 640px))`
              : `${latestWidth}px`
            : `min(${latestWidth}px, max(260px, 100vw - var(--nav-width) - 330px))`;
        shell.style.setProperty(cssVar, value);
      }
    };
    const cancel = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", cancel);
      window.removeEventListener("pointercancel", cancel);
      finish();
      if (latestWidth !== width) onResize(latestWidth);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", cancel, { once: true });
    window.addEventListener("pointercancel", cancel, { once: true });
  }
  function key(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 16 : -16;
    onResize(clamp(width + (side === "left" ? delta : -delta)));
  }
  return (
    <div
      className={`sidebar-resize ${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "left" ? "调整左侧栏宽度" : "调整右侧栏宽度"}
      tabIndex={0}
      onPointerDown={begin}
      onKeyDown={key}
    />
  );
}
