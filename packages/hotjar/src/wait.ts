import { every } from "@ownside/core/client";

/** Check a condition up to `tries` times and report whether it came true. */
export const waitUntil = (
  signal: AbortSignal,
  ready: () => boolean,
  interval: number,
  tries: number,
  done: (found: boolean) => void
) => {
  if (ready()) {
    done(true);
    return;
  }
  let count = 1;
  const stop = every(signal, interval, () => {
    count += 1;
    const found = ready();
    if (found || count >= tries) {
      stop();
      done(found);
    }
  });
};
