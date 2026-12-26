import { every, later } from "@ownside/core/client";
import type { Value } from "@ownside/core/values";

import type { RecordedEvent } from "./events.js";
import { kinds } from "./kinds.js";
import { joinPaths } from "./paths.js";
import { nextTask } from "./schedule.js";

const collectInterval = 250;
const sampleDelay = 142;
const sampled = new Set<number>([
  kinds.mouseMove,
  kinds.touchMove,
  kinds.scroll,
  kinds.visualOffset,
  kinds.viewport,
]);

/** The place of a frame. The page itself has none. */
export type FramePlace = Pick<RecordedEvent, "FId" | "PIds">;
type Deliver = (events: RecordedEvent[]) => void;

interface QueueStart {
  /** No event may seem older than this. */
  earliest?: number;
  startedAt?: number;
}

/** Events in the order in which they happened, until the bundler takes them. */
export class EventQueue {
  /** When the page view started. Frames count from the start of the page around them. */
  readonly startedAt: number;
  readonly #started: number;
  readonly #collectors = new Set<() => void>();
  readonly #deliver: Deliver;
  readonly #onEvent: (event: RecordedEvent) => void;
  readonly #signal: AbortSignal;
  #events: RecordedEvent[] = [];
  /** Changes that are collected together get one time. */
  #together: number | undefined;
  #latest = 0;
  #running = false;
  #cancelSample: (() => void) | undefined;

  constructor(
    signal: AbortSignal,
    deliver: Deliver,
    onEvent: (event: RecordedEvent) => void,
    { earliest = 0, startedAt = Date.now() }: QueueStart = {}
  ) {
    this.startedAt = startedAt;
    this.#started = performance.now() - (Date.now() - startedAt);
    this.#latest = earliest;
    this.#signal = signal;
    this.#deliver = deliver;
    this.#onEvent = onEvent;
  }

  /** Milliseconds since the start. It never goes back, even if the clock does. */
  get now() {
    this.#latest = Math.max(
      this.#latest,
      this.#together ?? Math.floor(performance.now() - this.#started)
    );
    return this.#latest;
  }

  record(
    kind: number,
    args: Value[],
    place: FramePlace = {},
    resolve?: () => Value[]
  ) {
    if (this.#signal.aborted) {
      return;
    }
    const event: RecordedEvent = {
      Args: args,
      Kind: kind,
      When: this.now,
      ...place,
      ...(resolve && { resolve }),
    };
    this.#onEvent(event);
    this.#events.push(event);
    if (this.#running && sampled.has(kind) && !this.#cancelSample) {
      this.#cancelSample = later(this.#signal, sampleDelay, () => {
        this.#cancelSample = undefined;
        this.#process();
      });
    }
  }

  /** Pass on events of a recorder in a frame, which already have a time and a place. */
  forward(events: RecordedEvent[]) {
    if (this.#signal.aborted || events.length === 0) {
      return;
    }
    for (const event of events) {
      this.#onEvent(event);
    }
    this.#deliver(events);
  }

  /** Put events in front of everything that was recorded before. */
  recordFirst(events: [kind: number, args: Value[]][]) {
    const When = this.#events[0]?.When ?? this.now;
    this.#events.unshift(
      ...events.map(([Kind, Args]) => ({ Args, Kind, When }))
    );
  }

  /** Ask a watcher for its changes before each batch. */
  collect(collector: () => void) {
    this.#collectors.add(collector);
    return () => {
      this.#collectors.delete(collector);
    };
  }

  start(onRunning: () => void) {
    nextTask(this.#signal, () => {
      this.#running = true;
      this.flush();
      nextTask(this.#signal, () => {
        this.flush();
        every(this.#signal, collectInterval, this.flush);
        onRunning();
      });
    });
  }

  readonly flush = () => {
    if (!this.#running) {
      return;
    }
    this.#together = this.now;
    // oxlint-disable-next-line unicorn/no-useless-spread -- Collectors can add others, which run next time.
    for (const collector of [...this.#collectors]) {
      collector();
    }
    this.#together = undefined;
    this.#process();
  };

  #process() {
    this.#cancelSample?.();
    this.#cancelSample = undefined;
    const events = this.#events;
    this.#events = [];
    for (const event of events) {
      if (event.resolve) {
        event.Args = event.resolve();
        delete event.resolve;
      }
    }
    if (events.length > 0) {
      this.#deliver(joinPaths(events));
    }
  }
}
