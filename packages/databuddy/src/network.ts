import { randomId } from "@ownside/core/crypto";
import type { Fields } from "@ownside/core/values";

/** How long to wait for the page view that a navigation leads to. */
const navigationLimit = 1000;

interface PageSpan {
  href: string;
  id: string;
  path: string;
  start: number;
}
export interface NetworkOptions {
  allowed: () => boolean;
  /** Addresses of Databuddy itself. */
  ignored: string[];
  maskedPath: () => string;
  onReset: (listener: (isNewVisitor: boolean) => void) => void;
  onRoute: (listener: () => void) => void;
  send: (span: Fields, address: string) => void;
}

const round = (value: number) => Math.round(value * 10) / 10;
const between = (start: number, end: number) =>
  start > 0 && end > start ? round(end - start) : 0;
const count = (value: number) =>
  Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

const describe = (
  entry: PerformanceResourceTiming,
  { id, path, start }: PageSpan
): Fields => ({
  cached: entry.transferSize === 0 && entry.decodedBodySize > 0,
  connectMs: between(entry.connectStart, entry.connectEnd),
  decodedBytes: count(entry.decodedBodySize),
  dnsMs: between(entry.domainLookupStart, entry.domainLookupEnd),
  downloadMs: between(entry.responseStart, entry.responseEnd),
  durationMs: round(Math.max(0, entry.duration)),
  encodedBytes: count(entry.encodedBodySize),
  eventId: randomId(),
  initiatorType: entry.initiatorType || "other",
  pageId: id,
  path,
  protocol: entry.nextHopProtocol || "",
  renderBlocking:
    "renderBlockingStatus" in entry &&
    entry.renderBlockingStatus === "blocking",
  startMs: round(Math.max(0, entry.startTime - start)),
  status: count(entry.responseStatus),
  timestamp: Math.round(performance.timeOrigin + entry.startTime),
  transferBytes: count(entry.transferSize),
  ttfbMs: between(entry.requestStart, entry.responseStart),
  url: entry.name,
});

/** Report the timing of every request, with the page that made it. */
export const observeNetwork = (
  signal: AbortSignal,
  { allowed, ignored, maskedPath, onReset, onRoute, send }: NetworkOptions
) => {
  const beginPage = (start: number): PageSpan => ({
    href: location.href,
    id: randomId(),
    path: maskedPath(),
    start,
  });
  const pages = [beginPage(0)];
  let held: PerformanceResourceTiming[] = [];
  let navigatedAt: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const report = (entry: PerformanceResourceTiming) => {
    const page =
      pages.findLast(({ start }) => entry.startTime >= start) ?? pages[0];
    if (page) {
      send(describe(entry, page), page.href);
    }
  };
  /** Report the requests that waited to learn their page. */
  const release = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const entry of held.splice(0)) {
      report(entry);
    }
  };
  const discard = () => {
    clearTimeout(timer);
    timer = undefined;
    held = [];
    navigatedAt = undefined;
  };
  const pageStart = () => pages.at(-1)?.start ?? 0;
  const read = (entry: PerformanceEntry) => {
    const isOwn = ignored.some(
      (address) =>
        entry.name === address ||
        entry.name.startsWith(`${address}/`) ||
        entry.name.startsWith(`${address}?`)
    );
    if (isOwn || !(entry instanceof PerformanceResourceTiming)) {
      return;
    }
    const mayBelongToNextPage =
      navigatedAt !== undefined &&
      navigatedAt > pageStart() &&
      entry.startTime >= navigatedAt;
    if (!mayBelongToNextPage) {
      report(entry);
    } else if (allowed()) {
      held.push(entry);
      timer ??= setTimeout(() => {
        navigatedAt = undefined;
        release();
      }, navigationLimit);
    }
  };

  const supported = PerformanceObserver.supportedEntryTypes;
  const observers = ["navigation", "resource"]
    .filter((type) => supported?.includes(type) ?? true)
    .map((type) => {
      const current = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          read(entry);
        }
      });
      current.observe({ buffered: true, type });
      return current;
    });

  window.navigation?.addEventListener(
    "navigate",
    ({ timeStamp }) => {
      navigatedAt = timeStamp;
    },
    { signal }
  );
  onRoute(() => {
    const now = performance.now();
    const isKnown =
      navigatedAt !== undefined &&
      navigatedAt > pageStart() &&
      navigatedAt <= now;
    pages.push(beginPage(isKnown && navigatedAt ? navigatedAt : now));
    release();
  });
  onReset((isNewVisitor) => {
    if (isNewVisitor) {
      discard();
    }
    pages.push(beginPage(performance.now()));
    release();
  });
  window.addEventListener("pagehide", release, { capture: true, signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") {
        release();
      }
    },
    { capture: true, signal }
  );
  signal.addEventListener("abort", () => {
    discard();
    for (const current of observers) {
      current.disconnect();
    }
  });
  return { discard, release };
};
