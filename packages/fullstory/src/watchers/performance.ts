import { kinds } from "../kinds.js";
import type { CreateWatcher } from "../scope.js";
import { EntryWriter } from "./performance-entries.js";
import type { Source } from "./performance-entries.js";
import {
  interactionsType,
  memoryFormat,
  originType,
  timingFormat,
} from "./performance-fields.js";

const feature = 0;
/** Types that not every browser has, by the number of their feature. */
const optional: [type: string, feature: number][] = [
  ["first-input", 10],
  ["largest-contentful-paint", 11],
  ["layout-shift", 9],
  ["longtask", 12],
];
const observed = [
  "event",
  "first-input",
  "largest-contentful-paint",
  "layout-shift",
  "longtask",
  "mark",
  "measure",
  "navigation",
  "paint",
  "resource",
  "long-animation-frame",
];
const shortestEvent = 40;
const mostAtEnd = 300;
const relevantGrowth = 0.2;

/** Fields that only Chrome has. */
interface ChromePerformance {
  interactionCount?: number;
  memory?: Source & { usedJSHeapSize: number };
}

/** Record how long the page, its resources and its reactions to the visitor take. */
export const watchPerformance: CreateWatcher = (scope) => {
  const { cleanup, collect, isTop, page, record, signal, view } = scope;
  const { performance, PerformanceObserver } = view;
  // SAFETY: Both fields are checked before they are used.
  const chrome = performance as Performance & ChromePerformance;
  const writer = new EntryWriter(scope);
  const observers: PerformanceObserver[] = [];
  let countsInteractions = false;

  const write = (entry: PerformanceEntry) => {
    if (entry.entryType === "event" && !countsInteractions) {
      countsInteractions = true;
      page.idle.add(() => {
        countsInteractions = false;
        record(kinds.performance, [
          interactionsType,
          chrome.interactionCount ?? 0,
        ]);
      });
    }
    writer.writeEntry(entry);
  };
  const add = (entries: PerformanceEntry[]) => {
    for (const entry of entries) {
      page.idle.add(() => write(entry));
    }
  };

  add(performance.getEntries());
  const works = new Set<string>();
  for (const type of observed) {
    if (PerformanceObserver.supportedEntryTypes.includes(type)) {
      const observer = new PerformanceObserver((list) =>
        add(list.getEntries())
      );
      observer.observe({
        buffered: true,
        type,
        ...(type === "event" && { durationThreshold: shortestEvent }),
      });
      observers.push(observer);
      works.add(type);
    }
  }
  record(kinds.features, [
    feature,
    "timing" in performance,
    1,
    true,
    2,
    Boolean(chrome.memory),
    5,
    true,
    7,
    Boolean(performance.timeOrigin),
    ...optional.flatMap(([type, number]) => [number, works.has(type)]),
  ]);

  let lastMemory = 0;
  const checkMemory = () => {
    const { memory } = chrome;
    if (!isTop || !memory) {
      return;
    }
    const used = memory.usedJSHeapSize;
    if (
      lastMemory === 0 ||
      Math.abs(used - lastMemory) / lastMemory > relevantGrowth
    ) {
      lastMemory = used;
      writer.write(memoryFormat, memory);
    }
  };
  performance.addEventListener(
    "resourcetimingbufferfull",
    () => record(kinds.performanceFull, []),
    { signal }
  );
  checkMemory();
  record(kinds.performance, [originType, Math.floor(performance.timeOrigin)]);
  collect(checkMemory);
  cleanup(() => {
    for (const observer of observers) {
      observer.disconnect();
    }
  });

  return {
    finish() {
      const rest = observers.flatMap((observer) => observer.takeRecords());
      if (rest.length > mostAtEnd) {
        record(kinds.performanceFull, []);
      }
      checkMemory();
      add(rest.slice(0, mostAtEnd));
      page.idle.flush();
    },
    onLoad() {
      // SAFETY: This old interface has the same fields in every browser.
      const timing = performance.timing as PerformanceTiming & Source;
      writer.write(timingFormat, timing);
    },
  };
};
