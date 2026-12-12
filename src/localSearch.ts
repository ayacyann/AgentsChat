// Leave room for native I/O and a paint within the interaction budget.
export const LOCAL_SEARCH_DELAY_MS = 32;

/** One independent queue per search box. Let a new query overtake one slow
 * IPC request, then coalesce further input until either operation returns.
 * Returning the cleanup directly to useEffect also covers unmount and reset.
 */
export function createLocalSearch() {
  let running = 0;
  let ready: (() => void) | undefined;
  let cancelPrevious: (() => void) | undefined;

  return function schedule<T>(
    read: () => Promise<T>,
    accept: (value: T) => void,
    reject: (error: unknown) => void,
    delay = LOCAL_SEARCH_DELAY_MS,
  ) {
    cancelPrevious?.();
    let cancelled = false;
    const run = async () => {
      ++running;
      try {
        const value = await read();
        if (!cancelled) accept(value);
      } catch (error) {
        if (!cancelled) reject(error);
      } finally {
        --running;
        const next = ready;
        ready = undefined;
        next?.();
      }
    };
    const timer = setTimeout(() => {
      if (running >= 2) ready = run;
      else void run();
    }, delay);
    const cancel = () => {
      clearTimeout(timer);
      cancelled = true;
      if (ready === run) ready = undefined;
      if (cancelPrevious === cancel) cancelPrevious = undefined;
    };
    cancelPrevious = cancel;
    return cancel;
  };
}
