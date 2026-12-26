import { later } from "@ownside/core/client";

import { messages } from "./messages.js";

/** Fail when an answer takes too long, or when consent ends. */
export const within = async <Result>(
  signal: AbortSignal,
  delay: number,
  message: string,
  work: Promise<Result>
): Promise<Result> => {
  const { promise, reject } = Promise.withResolvers<never>();
  const cancel = later(signal, delay, () => reject(new Error(message)));
  const stop = () => reject(new Error(messages.stopped));
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) {
    stop();
  }
  try {
    return await Promise.race([work, promise]);
  } finally {
    cancel();
    signal.removeEventListener("abort", stop);
  }
};
