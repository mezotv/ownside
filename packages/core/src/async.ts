/** Wait for work whose failure must not reach the page as an unhandled rejection. */
export const quietly = async <Result>(
  work: Promise<Result>,
  failed?: (error: Error) => void
) => {
  try {
    return await work;
  } catch (error) {
    failed?.(error instanceof Error ? error : new Error(String(error)));
  }
};

/** Wait for a delay. The promise rejects as soon as the signal aborts. */
export const pause = (signal: AbortSignal, delay: number) => {
  const { promise, reject, resolve } = Promise.withResolvers<null>();
  if (signal.aborted) {
    reject(signal.reason);
    return promise;
  }
  const settled = new AbortController();
  const timer = setTimeout(() => {
    settled.abort();
    resolve(null);
  }, delay);
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      reject(signal.reason);
    },
    { once: true, signal: settled.signal }
  );
  return promise;
};
