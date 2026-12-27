import type {
  AttributionSession,
  ClsAttributionHook,
  InpAttributionHook,
  LcpAttributionHook,
} from "./vitals-context.js";
import {
  describeNode,
  loadStateAt,
  navigationEntry,
} from "./vitals-entries.js";
import type {
  AnimationFrameEntry,
  AnimationFrameScript,
  EventEntry,
  LargestPaintEntry,
  LayoutShiftEntry,
  LayoutShiftSource,
  NavigationEntry,
  PaintEntry,
  SoftNavigationEntry,
} from "./vitals-entries.js";
import { rateVital } from "./vitals-metrics.js";
import type {
  ClsAttribution,
  FcpAttribution,
  InpAttribution,
  InpSubpart,
  LcpAttribution,
  TtfbAttribution,
  Visit,
} from "./vitals-metrics.js";

const recentLimit = 10;
const resourceLimit = 50;
// Events presented in the same frame report render times that are rounded to 8 ms.
const frameTolerance = 8;

interface Frame {
  readonly events: EventEntry[];
  processingEnd: number;
  processingStart: number;
  readonly renderTime: number;
  startTime: number;
}
interface InteractionDetail {
  frame: Frame;
  latency: number;
  target?: string | undefined;
}

export interface AttributionOptions {
  generateTarget?: ((node: Node) => string | undefined) | undefined;
  includeProcessedEvents?: boolean | undefined;
}

const endOf = (entry: PerformanceEntry) => entry.startTime + entry.duration;

const shiftSource = (sources: readonly LayoutShiftSource[] = []) =>
  sources.find(({ node }) => node?.nodeType === Node.ELEMENT_NODE) ??
  sources[0];

const breakDown = (
  attribution: InpAttribution,
  start: number,
  paint: number
) => {
  const frames = attribution.longAnimationFrameEntries;
  const last = frames.at(-1);
  if (!last || paint <= start) {
    return attribution;
  }
  const processing = start + attribution.inputDelay;
  const presentation = processing + attribution.processingDuration;
  const subpartAt = (time: number): InpSubpart => {
    if (time < processing) {
      return "input-delay";
    }
    return time < presentation ? "processing-duration" : "presentation-delay";
  };
  // The browser rounds event timing independently of animation frame timing.
  const withinInteraction = (from: number, to: number) =>
    Math.max(0, Math.min(to, paint) - Math.max(from, start));
  let script = 0;
  let layout = 0;
  let longest: AnimationFrameScript | undefined;
  let longestDuration = 0;
  for (const frame of frames) {
    if (frame.styleAndLayoutStart > 0) {
      layout += withinInteraction(frame.styleAndLayoutStart, endOf(frame));
    }
    for (const item of frame.scripts) {
      const overlap = withinInteraction(item.startTime, endOf(item));
      if (overlap === 0) {
        continue;
      }
      // Attribute forced layout in proportion to the part of the script inside the interaction.
      const forced = Math.min(
        overlap,
        (overlap / item.duration) * item.forcedStyleAndLayoutDuration
      );
      script += overlap - forced;
      layout += forced;
      if (overlap > longestDuration) {
        longest = item;
        longestDuration = overlap;
      }
    }
  }
  const settled = endOf(last);
  const painting = settled >= presentation ? Math.max(0, paint - settled) : 0;
  const totals: InpAttribution = {
    ...attribution,
    totalPaintDuration: painting,
    totalScriptDuration: script,
    totalStyleAndLayoutDuration: layout,
    totalUnattributedDuration: Math.max(
      0,
      paint - start - script - layout - painting
    ),
  };
  if (longest) {
    totals.longestScript = {
      entry: longest,
      intersectingDuration: longestDuration,
      subpart: subpartAt(longest.startTime),
    };
  }
  return totals;
};

const attributeFcp = (
  value: number,
  entries: readonly PaintEntry[],
  visit: Visit
): FcpAttribution => {
  if (visit.entry) {
    return {
      firstByteToFCP: value,
      loadState: "complete",
      navigationEntry: visit.entry,
      timeToFirstByte: 0,
    };
  }
  const [entry] = entries;
  const navigation = entry && navigationEntry();
  if (!navigation) {
    return {
      firstByteToFCP: value,
      loadState: loadStateAt(visit.navigationStartTime),
      timeToFirstByte: 0,
    };
  }
  const firstByte = Math.max(
    0,
    navigation.responseStart - (navigation.activationStart ?? 0)
  );
  return {
    fcpEntry: entry,
    firstByteToFCP: value - firstByte,
    loadState: loadStateAt(entry.startTime),
    navigationEntry: navigation,
    timeToFirstByte: firstByte,
  };
};

const attributeTtfb = (
  value: number,
  [entry]: readonly (NavigationEntry | SoftNavigationEntry)[],
  visit: Visit
): TtfbAttribution => {
  const phases = {
    cacheDuration: 0,
    connectionDuration: 0,
    dnsDuration: 0,
    requestDuration: 0,
    waitingDuration: 0,
  };
  if (!entry || visit.entry || entry.entryType !== "navigation") {
    return entry ? { ...phases, navigationEntry: entry } : phases;
  }
  const navigation = navigationEntry();
  if (!navigation) {
    return phases;
  }
  const start = navigation.activationStart ?? 0;
  const since = (time: number) => Math.max(time - start, 0);
  const waiting = since(navigation.workerStart || navigation.fetchStart);
  const lookup = since(navigation.domainLookupStart);
  const connect = since(navigation.connectStart);
  const connected = since(navigation.connectEnd);
  return {
    cacheDuration: lookup - waiting,
    connectionDuration: connected - connect,
    dnsDuration: connect - lookup,
    navigationEntry: navigation,
    requestDuration: value - connected,
    waitingDuration: waiting,
  };
};

/** Build per-visit attribution collectors for all five Core Web Vitals metrics. */
export const createAttributionSession = (
  { generateTarget, includeProcessedEvents = false }: AttributionOptions,
  since = 0
): AttributionSession => {
  const describe = (node: Node) => generateTarget?.(node) ?? describeNode(node);
  const resources: PerformanceResourceTiming[] = [];
  const findResource = ({ startTime, url }: LargestPaintEntry) => {
    const matches = (item: PerformanceResourceTiming) =>
      item.startTime >= since &&
      item.name === url &&
      (item.requestStart || item.startTime) <= startTime;
    return (
      resources.findLast(matches) ??
      // SAFETY: Entries requested by the "resource" type are resource timing entries.
      (
        performance.getEntriesByType("resource") as PerformanceResourceTiming[]
      ).findLast(matches)
    );
  };
  const targetOf = ({ target, targetSelector }: EventEntry) =>
    target ? describe(target) : targetSelector;

  const createCls = (): ClsAttributionHook => {
    // Nodes can leave the page before the report, so describe them on arrival.
    const targets = new WeakMap<LayoutShiftEntry, string>();
    return {
      attribute(_, entries): ClsAttribution {
        const [first, ...rest] = entries;
        if (!first) {
          return {};
        }
        let largest = first;
        for (const entry of rest) {
          if (entry.value >= largest.value) {
            largest = entry;
          }
        }
        const source = shiftSource(largest.sources);
        return source
          ? {
              largestShiftEntry: largest,
              largestShiftSource: source,
              largestShiftTarget: targets.get(largest),
              largestShiftTime: largest.startTime,
              largestShiftValue: largest.value,
              loadState: loadStateAt(largest.startTime),
            }
          : {};
      },
      onEntry(entry) {
        const node = shiftSource(entry.sources)?.node;
        if (node) {
          targets.set(entry, describe(node));
        }
      },
    };
  };

  const createLcp = (): LcpAttributionHook => {
    const targets = new WeakMap<LargestPaintEntry, string>();
    return {
      attribute(value, [entry], visit): LcpAttribution {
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
      },
      onPaint(entry) {
        if (entry.element) {
          targets.set(entry, describe(entry.element));
        } else if (entry.id) {
          targets.set(entry, `#${entry.id}`);
        }
      },
    };
  };

  const createInp = (): InpAttributionHook => {
    const details = new Map<number, InteractionDetail>();
    let frames: Frame[] = [];
    let longFrames: AnimationFrameEntry[] = [];
    const frameFor = (entry: EventEntry) => {
      const renderTime = endOf(entry);
      let frame = frames.findLast(
        (item) => Math.abs(item.renderTime - renderTime) <= frameTolerance
      );
      if (frame) {
        frame.startTime = Math.min(frame.startTime, entry.startTime);
        frame.processingStart = Math.min(
          frame.processingStart,
          entry.processingStart
        );
        frame.processingEnd = Math.max(
          frame.processingEnd,
          entry.processingEnd
        );
      } else {
        frame = {
          events: [],
          processingEnd: entry.processingEnd,
          processingStart: entry.processingStart,
          renderTime,
          startTime: entry.startTime,
        };
        frames.push(frame);
      }
      if (includeProcessedEvents) {
        frame.events.push(entry);
      }
      return frame;
    };
    return {
      attribute(value, [entry], visit): InpAttribution {
        const interaction = entry
          ? details.get(entry.interactionId)
          : undefined;
        if (!entry || !interaction) {
          return {
            inputDelay: 0,
            loadState: loadStateAt(visit.navigationStartTime),
            longAnimationFrameEntries: [],
            presentationDelay: value,
            processedEventEntries: [],
            processingDuration: 0,
          };
        }
        const { frame, target } = interaction;
        const start = entry.startTime;
        // Event timestamps can precede the frame, so clamp each boundary to the previous one.
        const processing = Math.max(frame.processingStart, start);
        const paint = Math.max(endOf(entry), processing);
        const processed = Math.min(frame.processingEnd, paint);
        const attribution: InpAttribution = {
          inputDelay: processing - start,
          interactionTarget: target,
          interactionTime: start,
          interactionType: entry.name.startsWith("key")
            ? "keyboard"
            : "pointer",
          loadState: loadStateAt(start),
          longAnimationFrameEntries: longFrames.filter(
            (item) => endOf(item) >= start && item.startTime <= processed
          ),
          nextPaintTime: paint,
          presentationDelay: paint - processed,
          processedEventEntries: frame.events.toSorted(
            (left, right) => left.processingStart - right.processingStart
          ),
          processingDuration: processed - processing,
        };
        return breakDown(attribution, start, paint);
      },
      onEntry(entry) {
        const frame = frameFor(entry);
        if (!entry.interactionId) {
          return;
        }
        const known = details.get(entry.interactionId);
        if (known) {
          if (entry.duration > known.latency) {
            known.frame = frame;
            known.latency = entry.duration;
          }
          known.target ??= targetOf(entry);
        } else {
          details.set(entry.interactionId, {
            frame,
            latency: entry.duration,
            target: targetOf(entry),
          });
        }
      },
      onLongFrame(entry) {
        longFrames.push(entry);
      },
      onPrune(ids) {
        for (const id of details.keys()) {
          if (!ids.has(id)) {
            details.delete(id);
          }
        }
        const needed = new Set([...details.values()].map(({ frame }) => frame));
        const recent = frames.length - recentLimit;
        frames = frames.filter(
          (frame, index) => index >= recent || needed.has(frame)
        );
        const latest = Math.max(
          0,
          ...frames.map((frame) => frame.processingEnd)
        );
        const oldest = longFrames.length - recentLimit;
        longFrames = longFrames.filter(
          (entry, index) =>
            (index >= oldest && entry.startTime > latest) ||
            frames.some(
              (frame) =>
                endOf(entry) >= frame.startTime &&
                entry.startTime <= frame.processingEnd
            )
        );
      },
      onReset() {
        details.clear();
      },
    };
  };

  return {
    createCls,
    createInp,
    createLcp,
    fcp: attributeFcp,
    onResource(entry) {
      resources.push(entry);
      if (resources.length > resourceLimit) {
        resources.shift();
      }
    },
    rate: rateVital,
    ttfb: attributeTtfb,
  };
};
