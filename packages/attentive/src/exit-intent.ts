import { later } from "@ownside/core/client";

/** Run at once, and then at most once per delay while calls keep coming. */
export const throttle = (
  signal: AbortSignal,
  delay: number,
  task: () => void
) => {
  let waiting = false;
  let again = false;
  const run = () => {
    waiting = true;
    task();
    later(signal, delay, () => {
      waiting = false;
      if (again) {
        again = false;
        run();
      }
    });
  };
  return () => {
    if (waiting) {
      again = true;
    } else {
      run();
    }
  };
};

/** Run once calls have stopped for the length of the delay. */
export const debounce = (
  signal: AbortSignal,
  delay: number,
  task: () => void
) => {
  let cancel: (() => void) | undefined;
  return () => {
    cancel?.();
    cancel = later(signal, delay, task);
  };
};

export const scrollState = (element?: Element | null) => {
  const root = element ?? document.documentElement;
  return {
    documentHeight: root.scrollHeight || document.body.scrollHeight,
    innerHeight: window.innerHeight,
    top: root.scrollTop || document.body.scrollTop || window.scrollY,
  };
};

/** The mouse moves towards the top edge of the window. */
export const watchPointer = (signal: AbortSignal, leave: () => void) => {
  later(signal, 3000, () => {
    const done = new AbortController();
    document.addEventListener(
      "mousemove",
      ({ clientY }) => {
        if (clientY <= 50) {
          done.abort();
          leave();
        }
      },
      { signal: AbortSignal.any([signal, done.signal]) }
    );
  });
};

/** The visitor read more than half of the page and scrolls back up. */
export const watchTouch = (
  signal: AbortSignal,
  selector: string | undefined,
  leave: () => void
) => {
  const done = new AbortController();
  const active = AbortSignal.any([signal, done.signal]);
  const element = selector ? document.querySelector(selector) : null;
  let furthest = 0;
  const check = throttle(active, 120, () => {
    const { documentHeight, innerHeight, top } = scrollState(element);
    const share = (distance: number) =>
      (Math.abs(distance) / (documentHeight - innerHeight)) * 100;
    if (share(top) <= 50) {
      return;
    }
    if (top > furthest) {
      furthest = top;
    } else if (share(top - furthest) > 3) {
      done.abort();
      leave();
    }
  });
  document.addEventListener("touchmove", check, {
    passive: true,
    signal: active,
  });
};
