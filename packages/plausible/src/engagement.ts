import { documentHeight } from "@ownside/core/page";

import type { EventPayload } from "./types.js";

const minimumTime = 3000;

export interface Engagement {
  /** Milliseconds in the foreground since the last report. */
  duration: number;
  /** Deepest visible point as a percentage of the page height. */
  depth: number;
  page: EventPayload;
}

const visibleDepth = (height: number) =>
  height <= innerHeight ? height : scrollY + innerHeight;

/** Measure scroll depth and foreground time for the current page view. */
export const engagementTracker = (
  signal: AbortSignal,
  report: (engagement: Engagement) => void
) => {
  let height = documentHeight();
  let deepest = visibleDepth(height);
  let reported = -1;
  let elapsed = 0;
  let resumedAt: number | undefined;
  let page: EventPayload | undefined;

  const duration = () =>
    resumedAt === undefined ? elapsed : elapsed + (Date.now() - resumedAt);
  const flush = () => {
    const time = duration();
    if (!page || (reported >= deepest && time < minimumTime)) {
      return;
    }
    reported = deepest;
    elapsed = 0;
    resumedAt = undefined;
    const depth = Math.round((deepest / height) * 100);
    report({ depth, duration: time, page });
  };
  const change = () => {
    const visible = document.visibilityState === "visible";
    if (visible && document.hasFocus()) {
      resumedAt ??= Date.now();
    } else {
      elapsed = duration();
      resumedAt = undefined;
      flush();
    }
  };

  const observer = new ResizeObserver(() => {
    height = documentHeight();
  });
  observer.observe(document.documentElement);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  document.addEventListener(
    "scroll",
    () => {
      deepest = Math.max(deepest, visibleDepth(height));
    },
    { signal }
  );
  document.addEventListener("visibilitychange", change, { signal });
  window.addEventListener("blur", change, { signal });
  window.addEventListener("focus", change, { signal });

  return {
    /** Report the previous page and measure the new one from the top. */
    leave() {
      if (page) {
        flush();
        height = documentHeight();
        deepest = visibleDepth(height);
      }
    },
    /** Stop measuring because the current page view was skipped. */
    skip() {
      page = undefined;
    },
    view(next: EventPayload) {
      page = next;
      reported = -1;
      elapsed = 0;
      resumedAt = Date.now();
    },
  };
};
