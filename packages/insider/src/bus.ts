import { later } from "@ownside/core/client";

/** Insider's modules and the page talk through custom events on the document. */
export const createBus = (report: (error: Error) => void) => ({
  dispatch<Detail>(name: string, detail?: Detail) {
    const event = new CustomEvent(name, { detail });
    document.dispatchEvent(event);
    window.dispatchEvent(event);
  },
  on<Detail>(
    signal: AbortSignal,
    name: string,
    listener: (detail: Detail) => void
  ) {
    document.addEventListener(
      name,
      (event) => {
        try {
          // SAFETY: Every name has one kind of detail, which its listener states.
          listener((event as CustomEvent<Detail>).detail);
        } catch (error) {
          report(error instanceof Error ? error : new Error(String(error)));
        }
      },
      { signal }
    );
  },
});
export type Bus = ReturnType<typeof createBus>;

/** Wait for an event, but not longer than a limit. */
export const eventOrDelay = (
  signal: AbortSignal,
  bus: Bus,
  name: string,
  delay: number,
  task: () => void
) => {
  const waiting = new AbortController();
  const finish = () => {
    if (!waiting.signal.aborted) {
      waiting.abort();
      task();
    }
  };
  bus.on(AbortSignal.any([signal, waiting.signal]), name, finish);
  later(signal, delay, finish);
};
