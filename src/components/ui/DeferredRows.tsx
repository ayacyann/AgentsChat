import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

interface Props<T> {
  items: readonly T[];
  scrollParent: string;
  estimatedHeight: number | ((item: T) => number);
  batchSize: number;
  newestLast?: boolean;
  /** A tbody needs a real row spacer to preserve table layout and semantics. */
  tableColumns?: number;
  /** A cheap representation for content that must remain selectable before highlighting. */
  preview?: (items: readonly T[], start: number) => ReactNode;
  /** A keyboard selection or link must exist before its parent's layout effect scrolls to it. */
  reveal?: (item: T, index: number) => boolean;
  children: (item: T, index: number) => ReactNode;
}

/**
 * Start long lists at the reading edge. Keep an estimated scroll range for
 * batches that have never been visited. Once mounted, rows stay mounted so
 * scrolling cannot discard edits, focus, open menus or a text selection.
 */
export function DeferredRows<T>({
  items, batchSize, estimatedHeight, scrollParent, newestLast, reveal, preview, tableColumns, children,
}: Props<T>) {
  const short = items.length <= batchSize * 2;
  // A new message must not reparent existing editors as the timeline crosses
  // the deferral threshold. Keep stable batch parents even for short chats.
  if ((short && !newestLast) || typeof IntersectionObserver === "undefined") {
    return <>{items.map(children)}</>;
  }
  const batches: ReactNode[] = [];
  for (let start = 0; start < items.length; start += batchSize) {
    const end = Math.min(start + batchSize, items.length);
    let eager = short || (newestLast ? end > items.length - batchSize : start === 0);
    if (reveal && !eager) {
      for (let i = start; i < end; ++i) {
        if (reveal(items[i], i)) { eager = true; break; }
      }
    }
    let height = 0;
    if (typeof estimatedHeight === "number") height = (end - start) * estimatedHeight;
    else for (let i = start; i < end; ++i) height += estimatedHeight(items[i]);
    batches.push(
      <Batch key={start} eager={eager} height={height} count={end - start} scrollParent={scrollParent} tableColumns={tableColumns}
        preview={preview && (() => preview(items.slice(start, end), start))}>
        {() => items.slice(start, end).map((item, i) => children(item, start + i))}
      </Batch>,
    );
  }
  return <>{batches}</>;
}

// Hundreds of blocks in a source file can share the same observer.
const observers = new WeakMap<Element, IntersectionObserver>();
const revealers = new WeakMap<Element, () => void>();

function watch(node: Element, root: Element | null, show: () => void) {
  let observer = root && observers.get(root);
  if (!observer) {
    observer = new IntersectionObserver((entries, source) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        source.unobserve(entry.target);
        revealers.get(entry.target)?.();
        revealers.delete(entry.target);
      }
    }, { root, rootMargin: "700px" });
    if (root) observers.set(root, observer);
  }
  revealers.set(node, show);
  observer.observe(node);
  return () => {
    observer.unobserve(node);
    revealers.delete(node);
  };
}

// Long single lines need horizontal as well as vertical deferral. Keep the
// original text in the document so select-all and horizontal scrolling work
// before syntax highlighting is needed.
export function DeferredInline({ text, scrollParent, children }: {
  text: string;
  scrollParent: string;
  children: () => ReactNode;
}) {
  const [shown, setShown] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || shown) return;
    return watch(node, node.closest(scrollParent), () => setShown(true));
  }, [scrollParent, shown]);
  return <span ref={ref} className="deferred-inline" style={{ containIntrinsicSize: `auto ${text.length}ch auto 1lh` }}>
    {shown ? children() : text}
  </span>;
}

// A measured batch can be taller than its spacer. Keep the reading edge or
// the first real row below that spacer in place, including after a search jump.
function preservePosition(node: Element, root: Element | null) {
  if (!root || root.scrollTop <= 0) return;
  const before = root.scrollTop;
  if (root.scrollHeight - before - root.clientHeight <= 1) {
    return () => {
      if (root.scrollTop === before) root.scrollTop = root.scrollHeight;
    };
  }
  let anchor = node.nextElementSibling;
  while (anchor?.hasAttribute("data-deferred-spacer")) anchor = anchor.nextElementSibling;
  if (!anchor) return;
  const top = anchor.getBoundingClientRect().top;
  if (top > root.getBoundingClientRect().bottom) return;
  return () => {
    // Respect user scrolling and any adjustment already made by the browser.
    if (root.scrollTop === before && anchor.isConnected) {
      root.scrollTop += anchor.getBoundingClientRect().top - top;
    }
  };
}

function Batch({ eager, height, count, scrollParent, preview, tableColumns, children }: {
  eager: boolean;
  height: number;
  count: number;
  scrollParent: string;
  preview?: () => ReactNode;
  tableColumns?: number;
  children: () => ReactNode;
}) {
  const [shown, setShown] = useState(eager);
  const placeholder = useRef<HTMLElement | null>(null);
  const setPlaceholder = (node: HTMLElement | null) => { placeholder.current = node; };
  const restore = useRef<() => void>();
  useLayoutEffect(() => {
    restore.current?.();
    restore.current = undefined;
  }, [shown]);
  useEffect(() => {
    if (shown) return;
    const node = placeholder.current;
    if (eager || !node) { setShown(true); return; }
    const root = node.closest(scrollParent);
    return watch(node, root, () => {
      restore.current = preservePosition(node, root);
      setShown(true);
    });
  }, [eager, shown, scrollParent]);

  if (shown || eager) return <>{children()}</>;
  if (tableColumns) return <tr ref={setPlaceholder} data-deferred-spacer="" aria-hidden="true"
    style={{ height, overflowAnchor: "none" }}><td colSpan={tableColumns} /></tr>;
  if (preview) return <div ref={setPlaceholder} className="deferred-preview"
    style={{ "--deferred-count": count } as CSSProperties}>{preview()}</div>;
  // Responsive card grids set the column count in their container queries.
  // A resize can then correct every spacer without a JS layout pass.
  return <div ref={setPlaceholder} data-deferred-spacer="" aria-hidden="true"
    style={{
      "--deferred-count": count,
      height: `var(--deferred-height, calc(${height}px / var(--deferred-columns, 1)))`,
      flexShrink: 0, overflowAnchor: "none",
    } as CSSProperties} />;
}
