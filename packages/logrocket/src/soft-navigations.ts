import type { Sink } from "./sink.js";

interface PaintTimes {
  loadTime?: number;
  renderTime?: number;
}
interface SoftNavigationEntry extends PerformanceEntry {
  getLargestInteractionContentfulPaint?: () => {
    largestContentfulPaint?: PaintTimes;
  } | null;
  hadRecentInput?: boolean;
  interactionId?: number;
  largestContentfulPaint?: PaintTimes;
  navigationId?: number | string;
  paintTime?: number;
  presentationTime?: number;
  value?: number;
}
interface SoftPage {
  interactionId: number | undefined;
  interactions: Map<number, { duration: number; time: number }>;
  isReported: { cls?: number; inp?: number; lcp?: number };
  largestPaint: number | undefined;
  marker: number;
  navigationId: string;
  shifts: { last?: number; score: number; session: number; start?: number };
  url: string;
}
export type AddMetric = (
  type: string,
  value: number,
  time: number,
  url: string
) => void;

const mostMarkers = 50;
const openPages = 2;
const slowest = 50;

/** Layout shifts within a second of each other form one session of up to five. */
export const isSameShiftSession = (
  first: number | undefined,
  last: number | undefined,
  time: number
) =>
  first !== undefined &&
  last !== undefined &&
  time - last < 1000 &&
  time - first < 5000;

/** Turn a time of the performance clock into a date. */
const toDate = (time: number | undefined) =>
  time !== undefined && time > 0
    ? Math.round(Date.now() - performance.now() + time)
    : undefined;
const paintTime = (paint: PaintTimes | undefined) =>
  toDate(paint?.renderTime || paint?.loadTime);

/** Measure pages of an app that changes its address without loading a document. */
export const createSoftNavigations = (
  sink: Sink,
  report: AddMetric,
  signal: AbortSignal
) => {
  let pages: SoftPage[] = [];
  let markers: number[] = [];
  let start = Number.POSITIVE_INFINITY;
  let isObserving = false;
  const pageOf = (id: number | string | undefined) =>
    id
      ? pages.find(({ navigationId }) => navigationId === String(id))
      : undefined;
  const add = (type: string, value: number, time: number, url: string) =>
    report(
      type,
      Math.round(value * 1000) / 1000,
      Math.round(time),
      url ? sink.sanitizeUrl(url) : ""
    );
  const close = (page: SoftPage) => {
    const { interactions, isReported, largestPaint, marker, shifts, url } =
      page;
    if (
      largestPaint !== undefined &&
      largestPaint > marker &&
      largestPaint !== isReported.lcp
    ) {
      add(
        "largestContentfulPaintTimeSoft",
        largestPaint - marker,
        largestPaint,
        url
      );
      isReported.lcp = largestPaint;
    }
    const sorted = [...interactions.values()].toSorted(
      (left, right) => left.duration - right.duration
    );
    const slow =
      sorted[sorted.length - 1 - Math.floor(sorted.length / slowest)];
    if (slow && Math.round(slow.duration) !== isReported.inp) {
      const duration = Math.round(slow.duration);
      add("interactionToNextPaintSoft", duration, slow.time, url);
      isReported.inp = duration;
    }
    const cls = Number(Math.max(shifts.score, shifts.session).toFixed(3));
    if (cls > 0 && isReported.cls !== cls) {
      add("cumulativeLayoutShiftSoft", cls, marker, url);
      isReported.cls = cls;
    }
  };
  const flush = () => {
    for (const page of pages) {
      close(page);
    }
  };
  const openPage = (entry: SoftNavigationEntry) => {
    const begin = toDate(entry.startTime);
    const paint = toDate(entry.presentationTime || entry.paintTime);
    if (entry.startTime < start || begin === undefined || paint === undefined) {
      return;
    }
    const marker = markers.find(
      (time) => time >= begin - 1 && time <= paint + 1
    );
    if (!entry.navigationId || marker === undefined) {
      return;
    }
    if (pages.length >= openPages) {
      const [oldest, ...rest] = pages;
      if (oldest) {
        close(oldest);
      }
      pages = rest;
    }
    pages.push({
      interactionId: entry.interactionId,
      interactions: new Map(),
      isReported: {},
      largestPaint: paintTime(
        entry.getLargestInteractionContentfulPaint?.()?.largestContentfulPaint
      ),
      marker,
      navigationId: String(entry.navigationId),
      shifts: { score: 0, session: 0 },
      url: entry.name,
    });
    if (paint > marker) {
      add("firstContentfulPaintTimeSoft", paint - marker, paint, entry.name);
    }
  };
  const notePaint = (entry: SoftNavigationEntry) => {
    const page = pages.find(
      ({ interactionId }) => interactionId === entry.interactionId
    );
    const time = paintTime(entry.largestContentfulPaint);
    if (page && time !== undefined && time > (page.largestPaint ?? 0)) {
      page.largestPaint = time;
    }
  };
  const noteInteraction = (entry: SoftNavigationEntry) => {
    const page = pageOf(entry.navigationId);
    const { duration, interactionId, startTime } = entry;
    if (!page || !interactionId || duration <= 0) {
      return;
    }
    const known = page.interactions.get(interactionId);
    if (!known || duration > known.duration) {
      page.interactions.set(interactionId, {
        duration,
        time: toDate(startTime) ?? page.marker,
      });
    }
  };
  const noteShift = (entry: SoftNavigationEntry) => {
    const shifts = pageOf(entry.navigationId)?.shifts;
    const { hadRecentInput, startTime, value = 0 } = entry;
    if (!shifts || hadRecentInput || value <= 0) {
      return;
    }
    if (isSameShiftSession(shifts.start, shifts.last, startTime)) {
      shifts.session += value;
    } else {
      shifts.score = Math.max(shifts.score, shifts.session);
      shifts.session = value;
      shifts.start = startTime;
    }
    shifts.last = startTime;
  };
  return {
    flush,
    observe() {
      const types = globalThis.PerformanceObserver?.supportedEntryTypes ?? [];
      if (isObserving || !types.includes("soft-navigation")) {
        return;
      }
      isObserving = true;
      start = performance.now();
      const handlers = {
        event: noteInteraction,
        "interaction-contentful-paint": notePaint,
        "layout-shift": noteShift,
        "soft-navigation": openPage,
      };
      for (const [type, handle] of Object.entries(handlers)) {
        const observer = new PerformanceObserver((list) => {
          // SAFETY: Every field beyond the standard ones is optional here.
          for (const entry of list.getEntries() as SoftNavigationEntry[]) {
            handle(entry);
          }
        });
        observer.observe({
          buffered: false,
          type,
          ...(type === "event" && { durationThreshold: 40 }),
        });
        signal.addEventListener("abort", () => observer.disconnect(), {
          once: true,
        });
      }
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState === "hidden") {
            flush();
          }
        },
        { signal }
      );
    },
    /** An address change can start a page when a paint follows it. */
    recordNavigation(time: number) {
      if (time > 0 && !markers.includes(time)) {
        markers = [...markers, time]
          .toSorted((left, right) => left - right)
          .slice(-mostMarkers);
      }
    },
  };
};
