import type { LinkedInWindow, WebsiteActions } from "./browser.js";

interface Segment {
  pageInstanceId: string;
  dwellMs: number;
  dwellSegmentId: string;
  pauseMs?: number;
  signalType: "PAGE_VISIT";
  signalSubType: "DWELL";
}

const focused = () =>
  document.visibilityState !== "hidden" && document.hasFocus();

export const dwell = (
  browser: LinkedInWindow,
  state: WebsiteActions,
  signal: AbortSignal,
  enabled: () => boolean,
  send: (segment: Segment, immediate: boolean) => void
) => {
  let index = 0;
  let start: number | undefined;
  let wallStart = 0;
  let pause: number | undefined;
  let pausedAt: number | undefined;
  let pending: Segment | undefined;
  let blurTimer: number | undefined;
  let flushTimer: number | undefined;
  const active = () => state.enableDwellTracking !== false && enabled();
  const flush = (immediate: boolean) => {
    browser.clearTimeout(flushTimer);
    if (pending && active()) {
      send(pending, immediate);
    }
    pending = undefined;
  };
  const resume = () => {
    browser.clearTimeout(blurTimer);
    if (!active() || !focused() || start !== undefined) {
      return;
    }
    start = performance.now();
    wallStart = Date.now();
    pause = pausedAt === undefined ? undefined : start - pausedAt;
    index += 1;
  };
  const reset = () => {
    index = 0;
    start = undefined;
    pausedAt = undefined;
    pending = undefined;
    resume();
  };
  const close = (source: "hide" | "blur" | "navigation") => {
    browser.clearTimeout(blurTimer);
    if (!active()) {
      return;
    }
    if (source !== "blur" || start !== undefined) {
      flush(source === "hide");
    }
    if (start === undefined || !state.pageInstanceId) {
      return;
    }
    pausedAt = performance.now();
    const elapsed = pausedAt - start;
    start = undefined;
    if (elapsed <= 0 || elapsed < (state.minDwellSegmentMs ?? 100)) {
      return;
    }
    const segment: Segment = {
      dwellMs: Math.round(elapsed),
      dwellSegmentId: `dwell:${state.pageInstanceId}:${index}`,
      pageInstanceId: state.pageInstanceId,
      signalSubType: "DWELL",
      signalType: "PAGE_VISIT",
    };
    const suspended = Date.now() - wallStart - elapsed;
    if (pause !== undefined) {
      segment.pauseMs = Math.round(pause);
    } else if (suspended >= 1000) {
      segment.pauseMs = Math.round(suspended);
    }
    if (source === "blur") {
      pending = segment;
      flushTimer = browser.setTimeout(() => flush(false), 0);
    } else {
      send(segment, source === "hide");
    }
  };
  const options = { signal };
  browser.addEventListener(
    "blur",
    () => {
      if (document.hasFocus()) {
        browser.clearTimeout(blurTimer);
        blurTimer = browser.setTimeout(() => {
          if (!document.hasFocus()) {
            close("blur");
          }
        }, 0);
      } else {
        close("blur");
      }
    },
    options
  );
  browser.addEventListener("focus", resume, options);
  browser.addEventListener("pagehide", () => close("hide"), options);
  browser.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) {
        reset();
      }
    },
    options
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        close("hide");
      } else {
        resume();
      }
    },
    options
  );
  signal.addEventListener(
    "abort",
    () => {
      browser.clearTimeout(blurTimer);
      browser.clearTimeout(flushTimer);
    },
    { once: true }
  );
  return { navigate: () => close("navigation"), reset };
};
