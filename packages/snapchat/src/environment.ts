import { every, later } from "@ownside/core/client";

import { channel } from "./signals.js";

/** The outermost window that this page may read. Frames report their parent page. */
const outermost = () => {
  let result: Window = window;
  let current: Window = window;
  while (current.parent && current.parent !== current) {
    current = current.parent;
    try {
      if (current.document.body) {
        result = current;
      }
    } catch {
      // Another origin owns this window.
    }
  }
  return result;
};

const appOf = (agent: string) => {
  if (!/snapchat/iu.test(agent)) {
    return 0;
  }
  if (/iphone|ipad|ipod/iu.test(agent)) {
    return 2;
  }
  return /android/iu.test(agent) ? 1 : 0;
};

const rounded = (value: number | undefined) =>
  value === undefined || Number.isNaN(value) ? null : Math.floor(value);

/** What the page looked like when the pixel started, with a clock that starts then. */
export const environment = (signal: AbortSignal) => {
  const owner = outermost();
  const framed = window.top !== window;
  const started = Date.now();
  const mark = owner.performance?.now?.() ?? 0;
  const address = () =>
    (framed && owner === window && document.referrer) || owner.location.href;
  const changes = channel<string>();
  changes.send(address());
  const check = () => {
    const current = address();
    if (current && current !== changes.latest) {
      changes.send(current);
    }
  };
  for (const name of ["hashchange", "locationchange", "popstate"]) {
    window.addEventListener(name, check, { signal });
  }
  every(signal, 250, check);
  const now = () =>
    Math.floor(owner.performance?.now?.() ?? Date.now() - started + mark);
  const measure = () => {
    const { performance: timer } = owner;
    const [entry] = timer?.getEntriesByType?.("navigation") ?? [];
    // SAFETY: Entries of this type are navigation timings.
    const visit = entry as PerformanceNavigationTiming | undefined;
    const paint = timer
      ?.getEntriesByType?.("paint")
      .find(({ name }) => name === "first-contentful-paint");
    return [
      visit?.domInteractive,
      visit?.domContentLoadedEventEnd,
      paint?.startTime,
      visit?.loadEventEnd,
      mark,
    ].map(rounded);
  };
  // Snap reads these once, and again after the page has loaded.
  let loading = measure();
  if (loading[3] === 0) {
    window.addEventListener(
      "load",
      () =>
        later(signal, 1, () => {
          loading = measure();
        }),
      { once: true, signal }
    );
  }
  return {
    address,
    app: appOf(navigator.userAgent),
    changes,
    document: owner.document,
    elapsed: () => now() - Math.floor(mark),
    framed,
    /** The page load timings, followed by the start of the pixel. */
    get loading() {
      return loading;
    },
    location: owner.location,
    now,
    restricted: framed && owner === window,
    started,
  };
};
export type Environment = ReturnType<typeof environment>;
