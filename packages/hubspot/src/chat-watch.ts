import { every, later } from "@ownside/core/client";

/** Something that the chat turns on and off. */
export const switchable = (
  signal: AbortSignal,
  begin: (active: AbortSignal) => void
) => {
  let current: AbortController | undefined;
  return {
    start() {
      current?.abort();
      current = new AbortController();
      begin(AbortSignal.any([signal, current.signal]));
    },
    stop() {
      current?.abort();
    },
  };
};
/** Run a task at once, and the last of the calls that follow within the delay. */
export const calmed = <Options>(
  signal: AbortSignal,
  delay: number,
  task: (options?: Options) => void
) => {
  let isResting = false;
  let last: { options: Options | undefined } | undefined;
  return (options?: Options) => {
    if (signal.aborted) {
      return;
    }
    if (isResting) {
      last = { options };
      return;
    }
    isResting = true;
    task(options);
    later(signal, delay, () => {
      isResting = false;
      if (last) {
        task(last.options);
        last = undefined;
      }
    });
  };
};

export const watchScroll = (
  signal: AbortSignal,
  task: (percentage: number) => void
) =>
  window.addEventListener(
    "scroll",
    () => {
      const { body, documentElement } = document;
      const hidden =
        Math.max(body.offsetHeight, body.scrollHeight) -
        Math.max(window.innerHeight, documentElement.clientHeight);
      if (hidden !== 0) {
        task((100 * (body.scrollTop || documentElement.scrollTop)) / hidden);
      }
    },
    { capture: true, passive: true, signal }
  );
/** The visitor moves the pointer out of the window, past its upper end. */
export const watchLeaving = (signal: AbortSignal, task: () => void) =>
  document.addEventListener(
    "mouseout",
    ({ clientY, relatedTarget }) => {
      const isOutside =
        !(relatedTarget instanceof Element) ||
        relatedTarget.nodeName === "HTML";
      if (isOutside && clientY < 100) {
        task();
      }
    },
    { signal }
  );

/** Alternate the title of the page with a note about new messages. */
export const titleNotes = (signal: AbortSignal) => {
  let own: string | undefined;
  let stop: (() => void) | undefined;
  const clear = () => {
    if (own !== undefined) {
      stop?.();
      document.title = own;
      own = undefined;
    }
  };
  signal.addEventListener("abort", clear, { once: true });
  return {
    clear,
    isRunning: () => own !== undefined,
    show(note: string) {
      if (own !== undefined || signal.aborted) {
        return;
      }
      const { title } = document;
      own = title;
      document.title = note;
      let isNote = true;
      stop = every(signal, 1250, () => {
        isNote = !isNote;
        document.title = isNote ? note : title;
      });
    },
  };
};
