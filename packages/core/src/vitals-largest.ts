import { restoredVisit } from "./vitals-context.js";
import type { Context, Tracker } from "./vitals-context.js";
import { activationStart, navigationEntry } from "./vitals-entries.js";
import type {
  InteractionPaintEntry,
  LargestPaintEntry,
} from "./vitals-entries.js";
import type { LcpAttribution, Visit } from "./vitals-metrics.js";

export const trackLcp = (context: Context): Tracker => {
  const { describe, resources, schedule, signal, visibility } = context;
  const targets = new WeakMap<LargestPaintEntry, string>();
  const soft = context.soft.has("LCP");
  let done = false;
  const findResource = ({ startTime, url }: LargestPaintEntry) => {
    const matches = (item: PerformanceResourceTiming) =>
      item.name === url && (item.requestStart || item.startTime) <= startTime;
    return (
      resources.findLast(matches) ??
      // SAFETY: Entries requested by the "resource" type are resource timing entries.
      (
        performance.getEntriesByType("resource") as PerformanceResourceTiming[]
      ).findLast(matches)
    );
  };
  const attribute = (
    value: number,
    [entry]: readonly LargestPaintEntry[],
    visit: Visit
  ): LcpAttribution => {
    const result: LcpAttribution = {
      elementRenderDelay: value,
      resourceLoadDelay: 0,
      resourceLoadDuration: 0,
      timeToFirstByte: 0,
    };
    if (!entry) {
      return result;
    }
    result.lcpEntry = entry;
    result.target = targets.get(entry);
    const resource = entry.url ? findResource(entry) : undefined;
    if (entry.url) {
      result.url = entry.url;
    }
    if (resource) {
      result.lcpResourceEntry = resource;
    }
    const document = visit.entry ? undefined : navigationEntry();
    const navigation = visit.entry ?? document;
    if (!navigation) {
      return result;
    }
    const start = visit.entry
      ? visit.navigationStartTime
      : (document?.activationStart ?? 0);
    const firstByte = Math.max(0, (document?.responseStart ?? 0) - start);
    // Keep the four phases in order so they always add up to the metric value.
    const requested = Math.max(
      firstByte,
      resource ? (resource.requestStart || resource.startTime) - start : 0
    );
    const loaded = Math.min(
      value,
      Math.max(requested, resource ? resource.responseEnd - start : 0)
    );
    return {
      ...result,
      elementRenderDelay: value - loaded,
      navigationEntry: navigation,
      resourceLoadDelay: requested - firstByte,
      resourceLoadDuration: loaded - requested,
      timeToFirstByte: firstByte,
    };
  };
  const gauge = context.gauge("LCP", attribute);
  const paint = (entry: LargestPaintEntry, value: number, time: number) => {
    if (time < visibility.firstHidden) {
      if (entry.element) {
        targets.set(entry, describe(entry.element));
      } else if (entry.id) {
        targets.set(entry, `#${entry.id}`);
      }
      gauge.set(Math.max(value, 0), [entry]);
      gauge.report();
    }
  };
  const interactionPaint = (entry: InteractionPaintEntry) => {
    const { navigationId, navigationInteractionId } = gauge.visit;
    const largest = entry.largestContentfulPaint;
    if (
      largest &&
      navigationId &&
      entry.interactionId === navigationInteractionId
    ) {
      const { renderTime } = largest;
      paint(largest, renderTime - entry.startTime, renderTime);
    }
  };
  const finish = () => {
    if (!done) {
      done = true;
      gauge.report(true);
    }
  };
  const onInput = ({ isTrusted }: Event) => {
    if (isTrusted && !done) {
      const { visit } = gauge;
      schedule.idle(() => {
        // A soft navigation can replace the visit before the browser is idle.
        if (visit === gauge.visit) {
          finish();
        }
      });
    }
  };
  for (const type of ["keydown", "click"]) {
    globalThis.addEventListener(type, onInput, { capture: true, signal });
  }
  return {
    entry(entry) {
      if (entry.entryType === "largest-contentful-paint") {
        if (!(done || gauge.visit.entry)) {
          paint(entry, entry.startTime - activationStart(), entry.startTime);
        }
      } else if (entry.entryType === "interaction-contentful-paint" && soft) {
        interactionPaint(entry);
      }
    },
    finalize: finish,
    navigate(visit) {
      finish();
      done = false;
      visibility.clear();
      gauge.begin(visit);
      const largest = visit.entry?.getLargestInteractionContentfulPaint?.();
      if (largest) {
        interactionPaint(largest);
      }
    },
    restore(time) {
      done = true;
      gauge.begin(restoredVisit(gauge.visit, time));
      schedule.painted(() => {
        gauge.set(performance.now() - time);
        gauge.report(true);
      });
    },
  };
};
