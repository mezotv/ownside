import type { Fields } from "@ownside/core/values";

/**
 * Answer calls of functions that the page has kept. They resolve with `{}` once
 * consent ends, because few players and pages handle a rejection.
 */
export const untilStopped = async <Result>(
  signal: AbortSignal,
  work: () => Promise<Result>
): Promise<Result | Fields> => {
  if (signal.aborted) {
    return {};
  }
  const { promise, resolve } = Promise.withResolvers<Fields>();
  const stop = () => resolve({});
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([work(), promise]);
  } catch (error) {
    if (signal.aborted) {
      return {};
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
  }
};
