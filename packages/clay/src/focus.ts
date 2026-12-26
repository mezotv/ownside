import { later } from "@ownside/core/client";

export const activity = [
  "mousedown",
  "mousemove",
  "keypress",
  "scroll",
  "touchstart",
] as const;
export const seconds = (duration: number) => Math.round(duration / 1000);

// A type alias, because interfaces do not qualify as JSON records.
// oxlint-disable-next-line typescript/consistent-type-definitions
export type Segment = {
  end: number;
  location: string;
  start: number;
};
export const longestHistory = 200;
const idleAfter = 60_000;

/** Measure how long the visitor uses the page. Time counts from the first activity. */
export const focusTimer = (parent: AbortSignal) => {
  const controller = new AbortController();
  const signal = AbortSignal.any([parent, controller.signal]);
  let segments: Segment[] = [];
  let total = 0;
  let since: number | undefined;
  let last = Date.now();
  let isIdle = false;
  let isWatching = false;

  const current = (): Segment[] =>
    since === undefined
      ? []
      : [{ end: Date.now(), location: location.href, start: since }];
  const update = () => {
    const isFocused = document.visibilityState === "visible" && !isIdle;
    if (isFocused) {
      since ??= Date.now();
    } else if (since !== undefined) {
      segments = [...segments, ...current()].slice(-longestHistory);
      total += Date.now() - since;
      since = undefined;
    }
  };
  const watch = () => {
    isWatching = true;
    later(signal, Math.max(0, last + idleAfter - Date.now()) + 1, () => {
      isWatching = false;
      if (Date.now() - last > idleAfter) {
        isIdle = true;
        update();
      } else {
        watch();
      }
    });
  };
  const touch = () => {
    last = Date.now();
    isIdle = false;
    update();
    if (!isWatching) {
      watch();
    }
  };
  document.addEventListener("visibilitychange", update, { signal });
  for (const name of activity) {
    window.addEventListener(name, touch, { passive: true, signal });
  }
  watch();
  return {
    reset() {
      segments = [];
      total = 0;
      since = undefined;
      last = Date.now();
      isIdle = false;
    },
    seconds: () =>
      seconds(total + (since === undefined ? 0 : Date.now() - since)),
    segments: () => [...segments, ...current()],
    stop: () => controller.abort(),
    touch,
  };
};
