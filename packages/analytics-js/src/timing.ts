import { later } from "@ownside/core/client";

/** Resolve after a delay, or as soon as the signal aborts. */
export const pause = async (signal: AbortSignal, delay: number) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const abort = () => resolve(false);
  later(signal, delay, () => {
    signal.removeEventListener("abort", abort);
    resolve(true);
  });
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) {
    abort();
  }
  return await promise;
};

/** Settle with the task, or with null as soon as the signal aborts. */
export const untilAborted = async <Result>(
  signal: AbortSignal,
  task: Promise<Result>
): Promise<Result | null> => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const settled = new AbortController();
  const stop = () => resolve(null);
  signal.addEventListener("abort", stop, {
    once: true,
    signal: settled.signal,
  });
  if (signal.aborted) {
    stop();
  }
  try {
    return await Promise.race([task, promise]);
  } finally {
    settled.abort();
  }
};

/** Reject when a promise takes longer than the limit. */
export const within = async <Result>(task: Promise<Result>, limit: number) => {
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new Error("Promise timed out")), limit);
  try {
    return await Promise.race([task, promise]);
  } finally {
    clearTimeout(timer);
  }
};

export const isOffline = () => !navigator.onLine;
