import { later } from "@ownside/core/client";

/** Run a task now, and once more when the calls have stopped for a while. */
export const createDebounce = (
  signal: AbortSignal,
  delay: number,
  task: () => void
) => {
  let cancel: (() => void) | undefined;
  let isDue = false;
  return () => {
    if (cancel) {
      isDue = true;
      cancel();
    } else {
      task();
    }
    cancel = later(signal, delay, () => {
      cancel = undefined;
      if (isDue) {
        isDue = false;
        task();
      }
    });
  };
};
