import { later } from "@ownside/core/client";

const first = [10_000, 30_000, 90_000] as const;
const interval = 120_000;
const dueAt = (index: number) =>
  first[index] ?? first[2] + interval * (index - 2);

/** Beat after 10, 30 and 90 seconds, then every two minutes. Missed beats are skipped. */
export const heartbeat = (
  signal: AbortSignal,
  beat: (sequence: number) => void
) => {
  let started: number | undefined;
  let isPaused = false;
  let cancel: (() => void) | undefined;
  const elapsed = () => Date.now() - (started ?? Date.now());
  const nextIndex = (from = 0) => {
    let index = from;
    while (dueAt(index) <= elapsed()) {
      index += 1;
    }
    return index;
  };
  const schedule = (index: number) => {
    cancel = later(signal, Math.max(0, dueAt(index) - elapsed()), () => {
      const current = Math.max(index, nextIndex(index) - 1);
      beat(current + 1);
      if (started !== undefined && !isPaused) {
        cancel?.();
        schedule(current + 1);
      }
    });
  };
  const stop = () => {
    cancel?.();
    started = undefined;
    isPaused = false;
  };
  return {
    pause() {
      cancel?.();
      isPaused = true;
    },
    resume() {
      if (started !== undefined && isPaused) {
        isPaused = false;
        schedule(nextIndex());
      }
    },
    start() {
      stop();
      started = Date.now();
      schedule(0);
    },
    stop,
  };
};
export type Heartbeat = ReturnType<typeof heartbeat>;
