import { every, later } from "@ownside/core/client";

import type { Items } from "./items.js";
import type { Sink } from "./sink.js";

const interval = 10_000;
const second = 1000;
const slow = 100;
const mostEntries = 100;
const mostScripts = 10;
const busyBatch = 10;
const memoryBatch = 6;
const expectedFrames = 60;

interface LongScript {
  duration: number;
  invoker: string;
  invokerType: string;
  sourceCharPosition: number;
  sourceFunctionName: string;
  sourceURL: string;
}
interface LongFrame extends PerformanceEntry {
  blockingDuration: number;
  renderStart: number;
  scripts: readonly LongScript[];
  styleAndLayoutStart: number;
}
interface LongTask extends PerformanceEntry {
  attribution: readonly {
    containerId: string;
    containerName: string;
    containerSrc: string;
    containerType: string;
  }[];
}
interface MeasuredPerformance extends Performance {
  memory?: { usedJSHeapSize: number };
}

const timeOrigin = () => Date.now() - performance.now();

const observeBusyFrames = (sink: Sink, signal: AbortSignal) => {
  let start = performance.now();
  let batchStart = start;
  let idleFrames = 0;
  let { href } = location;
  let measurements: Items[] = [];
  const check = () => {
    if (signal.aborted) {
      return;
    }
    const now = performance.now();
    const elapsed = now - start;
    idleFrames += 1;
    if (elapsed >= second) {
      const busyFrames = Math.max(
        0,
        Math.round(expectedFrames - idleFrames / (elapsed / second))
      );
      start = now;
      idleFrames = 0;
      if (busyFrames > 5 && !document.hidden) {
        measurements.push({ busyFrames, timestamp: Date.now() });
      }
    }
    const elapsedTime = now - batchStart;
    if (
      measurements.length >= busyBatch ||
      elapsedTime >= interval ||
      location.href !== href
    ) {
      const batch = measurements;
      const url = sink.sanitizeUrl(href);
      if (batch.length > 0) {
        sink.add("performance.BusyFrames", () => ({
          elapsedTime,
          measurements: batch,
          url,
        }));
      }
      measurements = [];
      batchStart = now;
      start = now;
    }
    ({ href } = location);
    requestIdleCallback(check, { timeout: second });
  };
  requestIdleCallback(check, { timeout: second });
};

/** Collect entries and send them every ten seconds, or when there are many. */
const createBatches = (
  signal: AbortSignal,
  send: (entries: Items[], origin: number) => void
) => {
  let entries: Items[] = [];
  let start = Date.now();
  const flush = () => {
    if (entries.length > 0) {
      send(entries, timeOrigin());
      entries = [];
      start = Date.now();
    }
  };
  every(signal, interval, () => {
    if (Date.now() - start >= interval) {
      flush();
    }
  });
  return (entry: Items) => {
    entries.push(entry);
    if (entries.length >= mostEntries) {
      flush();
    }
  };
};

const observeLongFrames = (sink: Sink, signal: AbortSignal) => {
  const add = createBatches(signal, (longAnimationFrames, origin) =>
    sink.add("performance.LongAnimationFrames", () => ({
      longAnimationFrames,
      timeOrigin: origin,
    }))
  );
  const describeScript = (script: LongScript): Items => {
    const isScript =
      script.invokerType === "classic-script" ||
      script.invokerType === "module-script";
    return {
      duration: script.duration,
      invoker:
        isScript && script.invoker
          ? sink.sanitizeUrl(script.invoker)
          : script.invoker,
      invokerType: script.invokerType,
      sourceCharPosition: script.sourceCharPosition,
      sourceFunctionName: script.sourceFunctionName,
      sourceURL: script.sourceURL ? sink.sanitizeUrl(script.sourceURL) : "",
    };
  };
  return new PerformanceObserver((list) => {
    // SAFETY: The observer below asks for long animation frames only.
    for (const frame of list.getEntries() as LongFrame[]) {
      if (frame.duration < slow) {
        continue;
      }
      add({
        blockingDuration: frame.blockingDuration,
        duration: frame.duration,
        renderStart: frame.renderStart,
        scripts: frame.scripts
          .toSorted((left, right) => right.duration - left.duration)
          .slice(0, mostScripts)
          .map(describeScript),
        startTime: frame.startTime,
        styleAndLayoutStart: frame.styleAndLayoutStart,
      });
    }
  });
};
const observeLongTasks = (sink: Sink, signal: AbortSignal) => {
  const add = createBatches(signal, (longTasks, origin) =>
    sink.add("performance.LongTasks", () => ({ longTasks, timeOrigin: origin }))
  );
  return new PerformanceObserver((list) => {
    // SAFETY: The observer below asks for long tasks only.
    for (const task of list.getEntries() as LongTask[]) {
      if (task.duration < slow) {
        continue;
      }
      const [source] = task.attribution;
      add({
        attribution: [
          {
            containerId: source?.containerId,
            containerName: source?.containerName,
            containerSrc: source?.containerSrc,
            containerType: source?.containerType,
          },
        ],
        duration: task.duration,
        name: task.name,
        startTime: task.startTime,
      });
    }
  });
};

const observeMemory = (sink: Sink, signal: AbortSignal) => {
  // SAFETY: Chromium offers memory data that is not part of the standard.
  const measured = performance as MeasuredPerformance;
  if (!measured.memory) {
    return;
  }
  let { href } = location;
  let measurements: Items[] = [];
  const measure = () => {
    measurements.push({
      timestamp: Date.now(),
      usedHeap: measured.memory?.usedJSHeapSize,
    });
    if (measurements.length >= memoryBatch || location.href !== href) {
      const batch = measurements;
      const url = sink.sanitizeUrl(href);
      measurements = [];
      sink.add("performance.Memory", () => ({ measurements: batch, url }));
    }
    ({ href } = location);
    later(signal, interval, measure);
  };
  later(signal, 0, measure);
};

/** Watch frames, long tasks and memory until the signal aborts. */
export const observePerformance = (
  sink: Sink,
  signal: AbortSignal,
  { busyFrames }: { busyFrames: boolean }
) => {
  if (busyFrames && "requestIdleCallback" in window) {
    observeBusyFrames(sink, signal);
  }
  const types = globalThis.PerformanceObserver?.supportedEntryTypes ?? [];
  const type = ["long-animation-frame", "longtask"].find((candidate) =>
    types.includes(candidate)
  );
  if (type) {
    const observer =
      type === "longtask"
        ? observeLongTasks(sink, signal)
        : observeLongFrames(sink, signal);
    observer.observe({ type });
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  }
  observeMemory(sink, signal);
};
