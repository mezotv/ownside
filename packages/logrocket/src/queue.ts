import { later } from "@ownside/core/client";

import { clean } from "./clean.js";
import type {
  EncodedEvent,
  Encoder,
  EventSession,
  RecordedEvent,
} from "./encoder.js";
import { guarded } from "./items.js";
import type { Items } from "./items.js";
import type { MessageName } from "./schema.js";

const sliceTime = 5;
const samples = 5;

interface QueueOptions {
  encoder: Encoder;
  onEncoded: (encoded: EncodedEvent) => void;
  signal: AbortSignal;
}

/** The average of recent sizes predicts what an event of the same type will need. */
const createEstimate = (start: number) => {
  let sizes = [start];
  return {
    add(size: number) {
      sizes = [...sizes, size].slice(-samples);
    },
    average: () => sizes.reduce((sum, size) => sum + size, 0) / sizes.length,
  };
};

/** Encode events in short slices, so that recording never blocks the page for long. */
export const createQueue = ({ encoder, onEncoded, signal }: QueueOptions) => {
  let tasks: (() => void)[] = [];
  let isScheduled = false;
  let bytes = 0;
  /** What the events held when the last one was added. */
  let reportedBytes = 0;
  const streams = new Map<string, number>();
  const estimates = new Map<string, ReturnType<typeof createEstimate>>();
  const runNext = () => {
    const task = tasks.shift();
    if (task) {
      guarded(task);
    }
    return task !== undefined;
  };
  const schedule = () => {
    if (isScheduled) {
      return;
    }
    isScheduled = true;
    later(signal, 0, () => {
      isScheduled = false;
      const end = performance.now() + sliceTime;
      while (runNext() && performance.now() < end) {
        // The next task starts within the same slice.
      }
      if (tasks.length > 0) {
        schedule();
      }
    });
  };
  const account = (type: string, change: number) => {
    bytes += change;
    streams.set(type, (streams.get(type) ?? 0) + change);
  };
  /** Count an estimate until the task runs. The task returns the actual size. */
  const defer = (type: string, task: () => number, knownSize?: number) => {
    const estimate = estimates.get(type) ?? createEstimate(knownSize ?? 0);
    estimates.set(type, estimate);
    const expected = knownSize || estimate.average();
    account(type, expected);
    tasks.push(() => {
      account(type, -expected);
      estimate.add(task());
    });
    schedule();
  };
  return {
    add(event: RecordedEvent, session: EventSession, knownSize?: number) {
      defer(
        `lr.${event.type}`,
        () => {
          const { data, size } = encoder.prepare(event, session);
          onEncoded(encoder.encode({ ...event, data }, session));
          return size;
        },
        knownSize
      );
      reportedBytes = bytes;
    },
    /** Estimated memory that waiting events hold. */
    get bytes() {
      return reportedBytes;
    },
    bytesOf: (type: MessageName) => streams.get(`lr.${type}`) ?? 0,
    clear() {
      tasks = [];
      bytes = 0;
      reportedBytes = 0;
      streams.clear();
    },
    /** Run a change of the settings after the events that came before it. */
    configure(type: string, details: Items, task?: () => void) {
      defer(type, () => {
        task?.();
        return clean({ ...details, type }).size;
      });
    },
    /** Encode everything now, before the page goes away. */
    drain() {
      while (runNext()) {
        // Every task is synchronous.
      }
    },
    /** Estimated memory of each event type, and of the changes to the settings. */
    streams: () => Object.fromEntries(streams),
  };
};
export type Queue = ReturnType<typeof createQueue>;
