import type { RecordedEvent } from "./encoder.js";
import { guarded } from "./items.js";
import type { EventObserver, Sink } from "./sink.js";

const longestQueue = 1000;

interface Entry {
  isDisabled: boolean;
  isStarted: boolean;
  observer: EventObserver;
}

/** Hand events to observers. Those that wait for their configuration get them later. */
export const createObservers = (sink: Sink) => {
  const entries: Entry[] = [];
  let waiting: RecordedEvent[] = [];
  return {
    add(observer: EventObserver) {
      entries.push({
        isDisabled: false,
        isStarted: observer.isReady(),
        observer,
      });
    },
    observe(event: RecordedEvent) {
      let isDelivered = true;
      for (const { isDisabled, isStarted, observer } of entries) {
        if (isDisabled) {
          continue;
        }
        if (isStarted) {
          guarded(() => observer.observe(event));
        } else {
          isDelivered = false;
        }
      }
      if (isDelivered) {
        return;
      }
      if (waiting.length < longestQueue) {
        waiting.push(event);
        return;
      }
      for (const entry of entries) {
        entry.isDisabled ||= !entry.isStarted;
      }
      waiting = [];
      sink.log(
        "warn",
        "LogRocket buffered too many events while loading configuration. Disabling features that were still loading."
      );
    },
    reset() {
      waiting = [];
      for (const entry of entries) {
        entry.isDisabled = false;
        entry.isStarted = false;
      }
    },
    /** Start the observers whose configuration has arrived. */
    start() {
      let isComplete = true;
      for (const entry of entries) {
        if (entry.isStarted || entry.isDisabled) {
          continue;
        }
        if (!entry.observer.isReady()) {
          isComplete = false;
          continue;
        }
        entry.isStarted = true;
        for (const event of waiting) {
          guarded(() => entry.observer.observe(event));
        }
      }
      if (isComplete) {
        waiting = [];
      }
    },
  };
};
export type Observers = ReturnType<typeof createObservers>;
