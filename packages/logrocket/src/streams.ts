import { isItems, member, numericOf } from "./items.js";
import type { Item } from "./items.js";

export interface StreamLimit {
  /** The span over which the rate is measured. */
  maxPeriodSeconds: number;
  maxSingleItemBytes: number;
  /** Bytes per second. */
  maxThroughputBytes: number;
}
export type StreamName =
  | "console"
  | "dom-data-attribute"
  | "inline-image"
  | "network-body";

const megabytes = 2_097_152;
const defaults: Readonly<Record<StreamName, StreamLimit>> = {
  console: {
    maxPeriodSeconds: 10,
    maxSingleItemBytes: megabytes,
    maxThroughputBytes: megabytes,
  },
  "dom-data-attribute": {
    maxPeriodSeconds: 10,
    maxSingleItemBytes: 4096,
    maxThroughputBytes: 40_960,
  },
  "inline-image": {
    maxPeriodSeconds: 10,
    maxSingleItemBytes: megabytes,
    maxThroughputBytes: megabytes,
  },
  "network-body": {
    maxPeriodSeconds: 5,
    maxSingleItemBytes: megabytes,
    maxThroughputBytes: megabytes,
  },
};
const names = [
  "console",
  "dom-data-attribute",
  "inline-image",
  "network-body",
] as const;

const createStream = (initial: StreamLimit) => {
  let limit = initial;
  let seconds: { bytes: number; time: number }[] = [];
  let dropped = 0;
  const throughput = () => {
    const [first] = seconds;
    const last = seconds.at(-1);
    if (!first || !last) {
      return 0;
    }
    const total = seconds.reduce((sum, { bytes }) => sum + bytes, 0);
    return total / (last.time - first.time + 1);
  };
  return {
    /** Account for an item. False means that it exceeds a limit. */
    capture(time: number, bytes: number) {
      const second = Math.floor(time / 1000);
      seconds = seconds.filter(
        (entry) => entry.time > second - limit.maxPeriodSeconds
      );
      let current = seconds.at(-1);
      if (current?.time !== second) {
        current = { bytes: 0, time: second };
        seconds.push(current);
      }
      const accepted =
        bytes <= limit.maxSingleItemBytes &&
        throughput() <= limit.maxThroughputBytes;
      if (accepted) {
        current.bytes += bytes;
      } else {
        dropped += bytes;
      }
      return accepted;
    },
    configure(change: Partial<StreamLimit>) {
      limit = { ...limit, ...change };
    },
    get dropped() {
      return dropped;
    },
    reset() {
      seconds = [];
      dropped = 0;
    },
  };
};

const readLimit = (value: Item): Partial<StreamLimit> => {
  const change: Partial<StreamLimit> = {};
  for (const key of [
    "maxPeriodSeconds",
    "maxSingleItemBytes",
    "maxThroughputBytes",
  ] as const) {
    const limit = numericOf(member(value, key));
    if (limit !== undefined) {
      change[key] = limit;
    }
  }
  return change;
};

/** Rate limits for the parts of a recording that can grow without bound. */
export const createStreams = () => {
  const streams = {
    console: createStream(defaults.console),
    "dom-data-attribute": createStream(defaults["dom-data-attribute"]),
    "inline-image": createStream(defaults["inline-image"]),
    "network-body": createStream(defaults["network-body"]),
  };
  return {
    capture: (name: StreamName, time: number, bytes: number) =>
      streams[name].capture(time, bytes),
    /** Apply limits that the ingestion server sends. */
    configure(limits: Item) {
      if (!isItems(limits)) {
        return;
      }
      for (const name of names) {
        streams[name].configure(readLimit(limits[name]));
      }
    },
    get dropped() {
      return Object.fromEntries(
        names.map((name) => [name, streams[name].dropped])
      );
    },
    reset() {
      for (const name of names) {
        streams[name].reset();
      }
    },
  };
};
export type Streams = ReturnType<typeof createStreams>;
