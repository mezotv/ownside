import { loadStateAt } from "./vitals-entries.js";
import type {
  AnimationFrameEntry,
  AnimationFrameScript,
  EventEntry,
} from "./vitals-entries.js";
import type { InpAttribution, InpSubpart } from "./vitals-metrics.js";

const candidateLimit = 10;
const recentLimit = 10;
// Events presented in the same frame report render times that are rounded to 8 ms.
const frameTolerance = 8;
// The shortest duration the Event Timing API can report.
const minimumLatency = 8;

interface Frame {
  readonly events: EventEntry[];
  processingEnd: number;
  processingStart: number;
  readonly renderTime: number;
  startTime: number;
}
interface Interaction {
  entries: EventEntry[];
  frame: Frame;
  readonly id: number;
  latency: number;
  target?: string | undefined;
}

const endOf = (entry: PerformanceEntry) => entry.startTime + entry.duration;

/** Estimate the interaction count from IDs in browsers without `performance.interactionCount`. */
export const createInteractionCounter = () => {
  const native = "interactionCount" in performance;
  let lowest = Infinity;
  let highest = 0;
  return {
    count() {
      if (native) {
        return performance.interactionCount;
      }
      // Browsers increase the ID by 7 for each interaction.
      return highest ? (highest - lowest) / 7 + 1 : 0;
    },
    native,
    observe({ interactionId }: EventEntry) {
      if (interactionId) {
        lowest = Math.min(lowest, interactionId);
        highest = Math.max(highest, interactionId);
      }
    },
  };
};
export type InteractionCounter = ReturnType<typeof createInteractionCounter>;

const breakDown = (
  attribution: InpAttribution,
  start: number,
  paint: number
) => {
  const frames = attribution.longAnimationFrameEntries;
  const last = frames.at(-1);
  if (!last || !start || !paint) {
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
  let script = 0;
  let layout = 0;
  let longest: AnimationFrameScript | undefined;
  let longestDuration = 0;
  for (const frame of frames) {
    layout += endOf(frame) - frame.styleAndLayoutStart;
    for (const item of frame.scripts) {
      const overlap = endOf(item) - Math.max(start, item.startTime);
      if (overlap < 0) {
        continue;
      }
      // Attribute forced layout in proportion to the part of the script inside the interaction.
      const forced = item.duration
        ? (overlap / item.duration) * item.forcedStyleAndLayoutDuration
        : 0;
      script += overlap - forced;
      layout += forced;
      if (overlap > longestDuration) {
        longest = item;
        longestDuration = overlap;
      }
    }
  }
  const settled = endOf(last);
  const painting = settled >= presentation ? paint - settled : 0;
  const totals: InpAttribution = {
    ...attribution,
    totalPaintDuration: painting,
    totalScriptDuration: script,
    totalStyleAndLayoutDuration: layout,
    totalUnattributedDuration: paint - start - script - layout - painting,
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

/** Keep the slowest interactions of a visit and the frames needed to explain them. */
export class InteractionLog {
  readonly #counter: InteractionCounter;
  readonly #describe: (node: Node) => string;
  readonly #keepEvents: boolean;
  #baseline = 0;
  #frames: Frame[] = [];
  #longFrames: AnimationFrameEntry[] = [];
  #slowest: Interaction[] = [];
  constructor(
    counter: InteractionCounter,
    describe: (node: Node) => string,
    keepEvents: boolean
  ) {
    this.#counter = counter;
    this.#describe = describe;
    this.#keepEvents = keepEvents;
  }
  /** Start a visit. Only interactions after this point count toward its percentile. */
  reset() {
    this.#baseline = this.#counter.count();
    this.#slowest = [];
  }
  addLongFrame(entry: AnimationFrameEntry) {
    this.#longFrames.push(entry);
  }
  add(entry: EventEntry) {
    const frame = this.#frameFor(entry);
    if (!entry.interactionId) {
      return;
    }
    const known = this.#slowest.find(({ id }) => id === entry.interactionId);
    if (known) {
      this.#extend(known, entry, frame);
    } else {
      this.#slowest.push({
        entries: [entry],
        frame,
        id: entry.interactionId,
        latency: entry.duration,
        target: this.#targetOf(entry),
      });
    }
    this.#slowest = this.#slowest
      .toSorted((left, right) => right.latency - left.latency)
      .slice(0, candidateLimit);
  }
  /** The 98th percentile latency: one of every 50 interactions is ignored. */
  estimate(isDocumentLoad: boolean) {
    const count = this.#counter.count() - this.#baseline;
    if (!this.#slowest.length) {
      // A later visit had interactions, but all were below the reporting threshold.
      return count && !isDocumentLoad
        ? { entries: [], latency: minimumLatency }
        : undefined;
    }
    const index = Math.min(this.#slowest.length - 1, Math.floor(count / 50));
    return this.#slowest[index];
  }
  /** Drop frames that can no longer explain a candidate. */
  prune() {
    const needed = new Set(this.#slowest.map(({ frame }) => frame));
    const recent = this.#frames.length - recentLimit;
    this.#frames = this.#frames.filter(
      (frame, index) => index >= recent || needed.has(frame)
    );
    const latest = Math.max(
      0,
      ...this.#frames.map((frame) => frame.processingEnd)
    );
    const oldest = this.#longFrames.length - recentLimit;
    this.#longFrames = this.#longFrames.filter(
      (entry, index) =>
        (index >= oldest && entry.startTime > latest) ||
        this.#frames.some(
          (frame) =>
            endOf(entry) >= frame.startTime &&
            entry.startTime <= frame.processingEnd
        )
    );
  }
  attribute(
    value: number,
    [entry]: readonly EventEntry[],
    visitStart: number
  ): InpAttribution {
    const interaction = this.#slowest.find(
      ({ id }) => id === entry?.interactionId
    );
    if (!entry || !interaction) {
      return {
        inputDelay: 0,
        loadState: loadStateAt(visitStart),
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
      interactionType: entry.name.startsWith("key") ? "keyboard" : "pointer",
      loadState: loadStateAt(start),
      longAnimationFrameEntries: this.#longFrames.filter(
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
  }
  #targetOf({ target, targetSelector }: EventEntry) {
    return target ? this.#describe(target) : targetSelector;
  }
  #extend(known: Interaction, entry: EventEntry, frame: Frame) {
    if (entry.duration > known.latency) {
      known.frame = frame;
      known.entries = [entry];
      known.latency = entry.duration;
    } else if (
      entry.duration === known.latency &&
      entry.startTime === known.entries[0]?.startTime
    ) {
      known.entries.push(entry);
    }
    known.target ??= this.#targetOf(entry);
  }
  #frameFor(entry: EventEntry) {
    const renderTime = endOf(entry);
    let frame = this.#frames.findLast(
      (item) => Math.abs(item.renderTime - renderTime) <= frameTolerance
    );
    if (frame) {
      frame.startTime = Math.min(frame.startTime, entry.startTime);
      frame.processingStart = Math.min(
        frame.processingStart,
        entry.processingStart
      );
      frame.processingEnd = Math.max(frame.processingEnd, entry.processingEnd);
    } else {
      frame = {
        events: [],
        processingEnd: entry.processingEnd,
        processingStart: entry.processingStart,
        renderTime,
        startTime: entry.startTime,
      };
      this.#frames.push(frame);
    }
    if (this.#keepEvents) {
      frame.events.push(entry);
    }
    return frame;
  }
}
