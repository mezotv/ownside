import type { EventEntry } from "./vitals-entries.js";

const candidateLimit = 10;
// The shortest duration the Event Timing API can report.
const minimumLatency = 8;

interface Interaction {
  entries: EventEntry[];
  readonly id: number;
  latency: number;
}

const extendInteraction = (known: Interaction, entry: EventEntry) => {
  if (entry.duration > known.latency) {
    known.entries = [entry];
    known.latency = entry.duration;
  } else if (
    entry.duration === known.latency &&
    entry.startTime === known.entries[0]?.startTime
  ) {
    known.entries.push(entry);
  }
};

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

/** Keep the slowest interactions of a visit. */
export class InteractionLog {
  readonly #counter: InteractionCounter;
  #baseline = 0;
  #slowest: Interaction[] = [];
  constructor(counter: InteractionCounter) {
    this.#counter = counter;
  }
  /** Start a visit. Only interactions after this point count toward its percentile. */
  reset() {
    this.#baseline = this.#counter.count();
    this.#slowest = [];
  }
  ids() {
    return new Set(this.#slowest.map(({ id }) => id));
  }
  add(entry: EventEntry) {
    if (!entry.interactionId) {
      return;
    }
    const known = this.#slowest.find(({ id }) => id === entry.interactionId);
    if (known) {
      extendInteraction(known, entry);
    } else {
      this.#slowest.push({
        entries: [entry],
        id: entry.interactionId,
        latency: entry.duration,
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
}
