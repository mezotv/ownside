import { later } from "@ownside/core/client";

import type { PageSnapshot, PropertyValue, ScrollOptions } from "./types.js";

export const scrollEvent = "-x-scroll";
const bandCount = 20;
const settleTime = 1000;

type Report = (
  props: Record<string, PropertyValue | undefined>,
  page: PageSnapshot
) => void;

interface Viewport {
  bottom: number;
  container: Element | undefined;
  height: number;
  size: number;
  top: number;
}

interface Reading {
  /** Unsent milliseconds for each twentieth of the page. */
  bands: number[];
  bottom: number;
  engaged: number;
  id: string;
  page: PageSnapshot;
  sentBottom: number;
  sentTop: number;
  top: number;
}

const visitId = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(2)), (part) =>
    part.toString(36)
  ).join("");

const findContainer = (selector: string | undefined) => {
  if (!selector) {
    return;
  }
  try {
    return [...document.querySelectorAll(selector)].find(
      (element) =>
        element.clientHeight > 0 &&
        /auto|scroll|overlay/u.test(getComputedStyle(element).overflowY)
    );
  } catch {
    // An invalid selector falls back to the window.
  }
};

const readViewport = (selector: string | undefined): Viewport => {
  const root = document.documentElement;
  const screenHeight = innerHeight || root.clientHeight;
  const container = findContainer(selector);
  if (!container) {
    const top = scrollY || root.scrollTop;
    const height = Math.max(
      root.scrollHeight,
      document.body?.scrollHeight ?? 0,
      1
    );
    const bottom = top + screenHeight;
    return { bottom, container, height, size: screenHeight, top };
  }
  const { clientHeight, clientTop, scrollHeight, scrollTop } = container;
  const offset = container.getBoundingClientRect().top + clientTop;
  const within = (value: number) =>
    scrollTop + Math.min(clientHeight, Math.max(0, value));
  return {
    bottom: within(screenHeight - offset),
    container,
    height: Math.max(scrollHeight, 1),
    size: Math.min(clientHeight, screenHeight),
    top: within(-offset),
  };
};

const percent = (part: number, whole: number) => (part / whole) * 100;

/** Measure how long each twentieth of the page stays on screen while it is being read. */
export const scrollTracker = (
  signal: AbortSignal,
  { container: selector, idleSeconds = 30 }: ScrollOptions,
  report: Report
) => {
  const idle =
    Number.isInteger(idleSeconds) && idleSeconds >= 10 && idleSeconds <= 120
      ? idleSeconds
      : 30;
  let reading: Reading | undefined;
  let viewport: Viewport = {
    bottom: 0,
    container: undefined,
    height: 1,
    size: 0,
    top: 0,
  };
  // The part of the page on screen since the last time it was counted.
  let shown = { bottom: 0, since: 0, top: 0, visible: false };
  let measuredAt = 0;
  let activeAt = 0;
  let startedAt = 0;
  let startTop = 0;
  let moved = false;

  const measure = (next = readViewport(selector)) => {
    if (reading && next.container !== viewport.container) {
      reading.top = Infinity;
      reading.bottom = 0;
      reading.sentTop = 100;
      reading.sentBottom = 0;
      reading.bands.fill(0);
      shown = { ...shown, bottom: next.bottom, top: next.top };
      startTop = next.top;
    }
    viewport = next;
    measuredAt = performance.now();
  };
  const show = (now: number) => {
    const { bottom, top } = viewport;
    const visible = document.visibilityState !== "hidden";
    shown = { bottom, since: now, top, visible };
  };
  const count = (next?: Viewport) => {
    if (!reading) {
      return;
    }
    const now = performance.now();
    measure(next);
    const { height, top } = viewport;
    const onScreen = shown.visible && shown.bottom > shown.top;
    const elapsed = Math.min(now, activeAt + idle * 1000) - shown.since;
    if (shown.visible && elapsed > 0) {
      reading.engaged += elapsed;
      if (onScreen) {
        const first = Math.max(0, Math.floor((shown.top / height) * bandCount));
        const last = Math.min(
          bandCount,
          Math.ceil((shown.bottom / height) * bandCount)
        );
        for (let band = first; band < last; band += 1) {
          reading.bands[band] = (reading.bands[band] ?? 0) + elapsed;
        }
      }
    }
    // Ignore the initial position until the visitor stays on it or scrolls.
    if (onScreen && (moved || now - startedAt >= settleTime)) {
      reading.top = Math.min(reading.top, shown.top);
      reading.bottom = Math.max(reading.bottom, shown.bottom);
    }
    if (top !== startTop) {
      moved = true;
    }
    show(now);
  };
  const send = (next: Viewport) => {
    count(next);
    if (!reading || reading.top > reading.bottom) {
      return;
    }
    const { height, size } = viewport;
    const seconds = reading.bands.map((time) => Math.floor(time / 1000));
    const bottom = Math.min(100, Math.round(percent(reading.bottom, height)));
    const top = Math.min(
      bottom,
      Math.max(0, Math.floor(percent(reading.top, height)))
    );
    const unchanged =
      bottom <= reading.sentBottom &&
      top >= reading.sentTop &&
      seconds.every((time) => time <= 0);
    if (unchanged) {
      return;
    }
    reading.bands = reading.bands.map(
      (time, band) => time - (seconds[band] ?? 0) * 1000
    );
    const engaged = Math.floor(reading.engaged / 1000);
    reading.engaged -= engaged * 1000;
    reading.sentBottom = bottom;
    reading.sentTop = top;
    const share = Math.round(percent(size, height));
    report(
      {
        pv: reading.id,
        sa: seconds.join(","),
        sc: viewport.container ? 1 : undefined,
        sd: bottom,
        sf: Math.min(100, Math.max(1, share)),
        si: idle,
        st: engaged,
        su: top,
      },
      reading.page
    );
  };
  const resume = () => {
    count();
    activeAt = performance.now();
  };
  const interact = () => {
    if (!reading) {
      return;
    }
    const now = performance.now();
    if (now - activeAt > idle * 1000) {
      count();
    } else if (now - measuredAt >= settleTime) {
      measure();
    }
    activeAt = now;
  };
  let frame: number | undefined;
  const scroll = ({ target }: Event) => {
    if (
      frame !== undefined ||
      (target !== document && target !== findContainer(selector))
    ) {
      return;
    }
    frame = requestAnimationFrame(() => {
      frame = undefined;
      resume();
    });
  };
  const leave = () => {
    if (reading) {
      send(readViewport(selector));
    }
  };
  const passive = { passive: true, signal };
  addEventListener("scroll", scroll, { ...passive, capture: true });
  addEventListener("mousemove", interact, passive);
  addEventListener("keydown", interact, passive);
  addEventListener("touchstart", interact, passive);
  addEventListener("wheel", interact, { ...passive, capture: true });
  addEventListener("resize", () => count(), passive);
  addEventListener("pagehide", leave, passive);
  addEventListener(
    "pageshow",
    ({ persisted }) => {
      if (persisted) {
        resume();
      }
    },
    passive
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        leave();
      } else {
        resume();
      }
    },
    passive
  );
  signal.addEventListener(
    "abort",
    () => {
      reading = undefined;
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }
    },
    { once: true }
  );
  return {
    /** Send the previous page before its URL is replaced by the next one. */
    finish() {
      send(viewport);
      reading = undefined;
    },
    start(page: PageSnapshot) {
      reading = undefined;
      measure();
      const next: Reading = {
        bands: Array.from({ length: bandCount }, () => 0),
        bottom: 0,
        engaged: 0,
        id: visitId(),
        page,
        sentBottom: 0,
        sentTop: 100,
        top: Infinity,
      };
      reading = next;
      startedAt = performance.now();
      activeAt = startedAt;
      moved = false;
      startTop = viewport.top;
      show(startedAt);
      later(signal, settleTime, () => {
        if (reading === next) {
          measure();
        }
      });
    },
  };
};
