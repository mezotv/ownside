import type { Fields } from "@ownside/core/values";

import { isPageWanted } from "./element-rules.js";
import type { PerformanceOptions } from "./options.js";
import type { EventPlugin } from "./plugin.js";
import { labeled, named } from "./properties.js";

interface FrameScript {
  invoker?: string;
  invokerType?: string;
  sourceCharPosition?: number;
  sourceFunctionName?: string;
  sourceURL?: string;
}
interface LongEntry extends PerformanceEntry {
  attribution?: { name: string }[];
  blockingDuration?: number;
  renderStart?: number;
  scripts?: FrameScript[];
  styleAndLayoutStart?: number;
}
const defaultThreshold = 100;
const measureLifetime = 10_000;
const frameType = "long-animation-frame";

const withoutEmptyLists = (properties: Fields) =>
  Object.fromEntries(
    Object.entries(properties).filter(
      ([, value]) => !Array.isArray(value) || value.length > 0
    )
  );
const describeScripts = (scripts: FrameScript[]) => ({
  "Invoker Types": scripts.flatMap(({ invokerType }) => invokerType || []),
  Invokers: scripts.flatMap(({ invoker }) => invoker || []),
  "Script Count": scripts.length,
  "Script Functions": scripts.flatMap(
    ({ sourceFunctionName }) => sourceFunctionName || []
  ),
  "Script Positions": scripts.flatMap(({ sourceCharPosition = -1 }) =>
    sourceCharPosition >= 0 ? sourceCharPosition : []
  ),
  "Script URLs": scripts.flatMap(({ sourceURL }) => sourceURL || []),
});
const describe = (entry: LongEntry, measures: PerformanceEntry[]): Fields => {
  const end = entry.startTime + entry.duration;
  const during = measures.filter(
    ({ duration, startTime }) =>
      startTime < end && startTime + duration > entry.startTime
  );
  const isFrame = entry.entryType === frameType;
  const details = {
    "Blocking Duration": isFrame ? entry.blockingDuration : entry.duration,
    Duration: entry.duration,
    Measures: during.map(({ name }) => name),
    Source: isFrame ? frameType : "long-task",
    "Start Time": entry.startTime,
    ...(isFrame
      ? {
          "Render Start": entry.renderStart,
          "Style And Layout Start": entry.styleAndLayoutStart,
          ...describeScripts(entry.scripts ?? []),
        }
      : { Attribution: (entry.attribution ?? []).map(({ name }) => name) }),
  };
  return labeled(
    Object.fromEntries(
      Object.entries(withoutEmptyLists(details)).map(([name, value]) => [
        `Main Thread Block ${name}`,
        value,
      ])
    )
  );
};
const supportedType = () => {
  const types = PerformanceObserver.supportedEntryTypes;
  return [frameType, "longtask"].find((type) => types.includes(type));
};

/** Reports work that kept the page from responding. */
export const performancePlugin = (
  options: PerformanceOptions = {}
): EventPlugin => {
  const observers: PerformanceObserver[] = [];
  const { mainThreadBlock } = options;
  return {
    name: "@amplitude/plugin-performance-browser",
    setup(_settings, client) {
      const type = supportedType();
      if (!type || !mainThreadBlock) {
        return;
      }
      const threshold =
        (mainThreadBlock === true
          ? undefined
          : mainThreadBlock.durationThreshold) ?? defaultThreshold;
      let measures: PerformanceEntry[] = [];
      const measured = new PerformanceObserver((list) => {
        const oldest = performance.now() - measureLifetime;
        measures = [...measures, ...list.getEntries()].filter(
          ({ startTime }) => startTime >= oldest
        );
      });
      const blocked = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration >= threshold && isPageWanted(options)) {
            client.track(named("Main Thread Block"), describe(entry, measures));
          }
        }
      });
      measured.observe({ entryTypes: ["measure"] });
      blocked.observe({ entryTypes: [type] });
      observers.push(measured, blocked);
    },
    teardown() {
      for (const observer of observers.splice(0)) {
        observer.disconnect();
      }
    },
  };
};
