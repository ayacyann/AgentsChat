/** 结构相等；对象键顺序无关——Rust 的 HashMap 每次序列化的键顺序都可能不同。 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((item, index) => sameValue(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every((key) => key in right && sameValue(left[key], right[key]));
}

/** 轮询结果与当前状态内容相同就沿用旧引用，React 会跳过这次整棵 App 的重渲染。 */
export function keepIfUnchanged<T>(current: T, next: T): T {
  return sameValue(current, next) ? current : next;
}

/**
 * Display-only reads. Never use for PTY output or background schedulers.
 * Leave a full interval after settlement, and refresh immediately on return.
 * Each reader owns its error feedback and checks whether it is still mounted.
 */
export function pollWhileVisible(read: () => Promise<void>, intervalMs: number): () => void {
  let disposed = false;
  let running = false;
  let timer: number | undefined;
  const poll = async () => {
    if (disposed || running || document.hidden) return;
    running = true;
    try {
      await read();
    } catch (error) {
      console.error("页面刷新失败", error);
    } finally {
      running = false;
      if (!disposed && !document.hidden) timer = window.setTimeout(poll, intervalMs);
    }
  };
  const onVisibility = () => {
    window.clearTimeout(timer);
    if (!document.hidden) void poll();
  };
  document.addEventListener("visibilitychange", onVisibility);
  void poll();
  return () => {
    disposed = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
