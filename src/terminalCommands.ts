/** PTY commands run off the window thread. Serialize writes only within the
 * same PTY so a delayed paste cannot be overtaken by Enter, including when
 * two panes share a terminal. An unsuccessful write rejects dependent input.
 */
export function orderedTerminalCommands() {
  const pending = new Map<number, Promise<void>>();
  return (id: number, send: () => Promise<void>): Promise<void> => {
    const previous = pending.get(id);
    const result = previous ? previous.then(send) : send();
    pending.set(id, result);
    const done = () => {
      if (pending.get(id) === result) pending.delete(id);
    };
    result.then(done, done);
    return result;
  };
}

/** While a resize is in flight only its latest successor is relevant. */
export function terminalResizeQueue(resize: (id: number, rows: number, cols: number) => Promise<void>) {
  const pending = new Map<number, { rows: number; cols: number }>();
  return async (id: number, rows: number, cols: number) => {
    const current = pending.get(id);
    if (current) {
      current.rows = rows;
      current.cols = cols;
      return;
    }
    const desired = { rows, cols };
    pending.set(id, desired);
    try {
      do {
        ({ rows, cols } = desired);
        try {
          await resize(id, rows, cols);
        } catch (error) {
          if (rows === desired.rows && cols === desired.cols) throw error;
          // A newer size is waiting. Try it even if the older request failed.
        }
      } while (rows !== desired.rows || cols !== desired.cols);
    } finally {
      pending.delete(id);
    }
  };
}
