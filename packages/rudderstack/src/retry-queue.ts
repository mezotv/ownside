import { later } from "@ownside/core/client";

import {
  isUsable,
  localEngine,
  memoryEngine,
  sessionEngine,
  whileActive,
} from "./engines.js";
import type { Engine } from "./engines.js";
import { onPageLeave } from "./leave.js";
import { errorOf } from "./logger.js";
import type { ErrorReport, Logger } from "./logger.js";
import { Store } from "./store.js";
import { fieldsOf, isNumber, isText } from "./values.js";
import type { Fields, Value } from "./values.js";

interface Entry {
  attemptNumber: number;
  firstAttemptedAt?: number | undefined;
  id: string;
  /** One item, or a list of items for a batch. */
  item: Value;
  lastAttemptedAt?: number | undefined;
  reclaimed?: boolean | undefined;
  retryReason?: string | undefined;
  time: number;
  type: "Batch" | "Single";
}
export interface Attempt {
  /** False once the page unloads. */
  isPageAccessible: boolean;
  maxRetryAttempts: number;
  reclaimed: boolean;
  retryAttemptNumber: number;
  retryReason: string;
  timeSinceFirstAttempt: number;
  timeSinceLastAttempt: number;
  willBeRetried: boolean;
}
export type Done = (failure?: { reason?: string }) => void;
export interface QueueSetup {
  engine: Engine;
  logger: Logger;
  name: string;
  options: Fields;
  process: (item: Value, done: Done, attempt: Attempt) => void;
  report: ErrorReport;
  signal: AbortSignal;
  /** Size of a batch in bytes. */
  sizeOf?: (items: Value[]) => number;
}

const names = [
  "inProgress",
  "queue",
  "reclaimStart",
  "reclaimEnd",
  "ack",
  "batchQueue",
] as const;
type Name = (typeof names)[number];
const networkFailure = "client-network";
const byTime = (first: Entry, second: Entry) => first.time - second.time;
const numberOr = (value: Value, fallback: number) =>
  isNumber(value) ? value : fallback;

const parseEntry = (value: Value): Entry | undefined => {
  const raw = fieldsOf(value);
  if (raw.item === undefined) {
    return;
  }
  return {
    attemptNumber: numberOr(raw.attemptNumber, 0),
    id: isText(raw.id) ? raw.id : crypto.randomUUID(),
    item: raw.item,
    time: numberOr(raw.time, 0),
    type: Array.isArray(raw.item) ? "Batch" : "Single",
    ...(isNumber(raw.firstAttemptedAt) && {
      firstAttemptedAt: raw.firstAttemptedAt,
    }),
    ...(isNumber(raw.lastAttemptedAt) && {
      lastAttemptedAt: raw.lastAttemptedAt,
    }),
    ...(raw.reclaimed === true && { reclaimed: true }),
    ...(isText(raw.retryReason) && { retryReason: raw.retryReason }),
  };
};
const parseEntries = (value: Value) =>
  (Array.isArray(value) ? value : Object.values(fieldsOf(value))).flatMap(
    (item) => parseEntry(item) ?? []
  );
/** Entries of another page are due at once. */
const renew = (entry: Entry, attempts = 0): Entry => ({
  ...entry,
  attemptNumber: entry.attemptNumber + attempts,
  reclaimed: true,
  time: Date.now(),
});
const groupEntries = (entries: Entry[]): Entry => ({
  attemptNumber: 0,
  id: crypto.randomUUID(),
  item: entries.map(({ item }) => item),
  time: Date.now(),
  type: "Batch",
  ...(entries.every(({ reclaimed }) => reclaimed) && { reclaimed: true }),
});
const toValue = (entry: Entry): Fields => ({ ...entry });

/**
 * A queue in storage. It retries with a growing delay, groups items in batches
 * and takes over the items of pages that stopped without finishing.
 */
export class RetryQueue {
  active = false;
  #accessible = true;
  readonly #backoff: {
    factor: number;
    jitter: number;
    max: number;
    min: number;
  };
  readonly #batch:
    | { flushInterval: number; maxItems: number; maxSize: number }
    | undefined;
  #engine: Engine;
  readonly #id: string = crypto.randomUUID();
  readonly #maxAttempts: number;
  readonly #maxItems: number;
  readonly #setup: QueueSetup;
  #stopFlush: (() => void) | undefined;
  #stopHead: (() => void) | undefined;
  #timers: AbortController;
  readonly #times: {
    ack: number;
    expiry: number;
    reclaim: number;
    wait: number;
  };

  constructor(setup: QueueSetup) {
    this.#setup = setup;
    this.#engine = setup.engine;
    this.#timers = new AbortController();
    const { options } = setup;
    this.#maxItems = numberOr(options.maxItems, 0) || Infinity;
    this.#maxAttempts = numberOr(options.maxAttempts, Infinity);
    this.#backoff = {
      factor: numberOr(options.backoffFactor, 0) || 2,
      jitter: Math.min(Math.max(numberOr(options.backoffJitter, 0), 0), 1),
      max: numberOr(options.maxRetryDelay, 0) || 30_000,
      min: numberOr(options.minRetryDelay, 0) || 1000,
    };
    const scale = Math.min(
      Math.max(numberOr(options.timerScaleFactor, 1), 1),
      10
    );
    this.#times = {
      ack: Math.round(1000 * scale),
      expiry: Math.round(10_000 * scale),
      reclaim: Math.round(3000 * scale),
      wait: Math.round(500 * scale),
    };
    const batch = fieldsOf(options.batch);
    if (batch.enabled === true) {
      this.#batch = {
        flushInterval: numberOr(batch.flushInterval, 60_000),
        maxItems: numberOr(batch.maxItems, 100),
        maxSize: Math.min(numberOr(batch.maxSize, 524_288), 524_288),
      };
      onPageLeave(setup.signal, (canReturn) => this.flushBatch(canReturn));
    }
    setup.signal.addEventListener("abort", () => this.stop(), { once: true });
    this.#reset();
  }

  add(item: Value) {
    this.#enqueue({
      attemptNumber: 0,
      id: crypto.randomUUID(),
      item,
      time: Date.now(),
      type: "Single",
    });
  }

  start() {
    this.stop();
    if (this.#setup.signal.aborted) {
      return;
    }
    this.#timers = new AbortController();
    this.active = true;
    this.#scheduleFlush();
    this.#acknowledge();
    this.#checkReclaim();
    this.#processHead();
  }

  stop() {
    this.#timers.abort();
    this.active = false;
  }

  /** Drop every waiting item. */
  clear() {
    this.stop();
    this.#reset();
  }

  /** Remove the storage of this queue. */
  forget() {
    this.stop();
    for (const name of names) {
      this.#engine.remove(this.#key(name));
    }
  }

  flushBatch(canReturn = true) {
    this.#accessible = canReturn;
    const items = this.#read("batchQueue");
    if (items.length > 0) {
      this.#write("batchQueue", []);
      this.#push(groupEntries(items));
    }
    this.#scheduleFlush();
  }

  #key(name: Name, id = this.#id) {
    return `${this.#setup.name}.${id}.${name}`;
  }
  #store(engine = this.#engine) {
    return new Store(engine, this.#setup.report);
  }
  #read(name: Name, id?: string): Entry[] {
    return parseEntries(this.#store().get(this.#key(name, id)));
  }
  #write(name: Name, entries: Entry[]) {
    this.#save(
      name,
      entries.map((entry) => toValue(entry))
    );
  }
  #save(name: Name, value: Value) {
    if (this.#store().set(this.#key(name), value)) {
      return;
    }
    this.#setup.logger.warn(
      `Store ${this.#id}:: The storage is either full or unavailable, so the data will not be persisted. Switching to in-memory storage.`
    );
    const previous = this.#engine;
    this.#engine = memoryEngine();
    for (const key of names) {
      const stored = this.#store(previous).get(this.#key(key));
      if (stored !== null) {
        this.#store().set(this.#key(key), stored);
        previous.remove(this.#key(key));
      }
    }
    this.#store().set(this.#key(name), value);
  }
  #running() {
    const running = fieldsOf(this.#store().get(this.#key("inProgress")));
    return new Map(
      Object.entries(running).flatMap(([id, value]) => {
        const entry = parseEntry(value);
        return entry ? [[id, entry]] : [];
      })
    );
  }
  #saveRunning(running: Map<string, Entry>) {
    this.#save(
      "inProgress",
      Object.fromEntries(
        [...running].map(([id, entry]) => [id, toValue(entry)])
      )
    );
  }
  #reset() {
    this.#save("inProgress", {});
    this.#save("queue", []);
    this.#save("batchQueue", []);
  }

  #scheduleFlush() {
    this.#stopFlush?.();
    if (this.#batch?.flushInterval) {
      this.#stopFlush = later(
        this.#timers.signal,
        this.#batch.flushInterval,
        () => this.flushBatch()
      );
    }
  }

  #enqueue(entry: Entry) {
    if (!this.#batch || entry.type === "Batch") {
      this.#push(entry);
      return;
    }
    const waiting = [...this.#read("batchQueue"), entry];
    const size = this.#setup.sizeOf?.(waiting.map(({ item }) => item)) ?? 0;
    const full =
      waiting.length === this.#batch.maxItems || size === this.#batch.maxSize;
    const over =
      waiting.length > this.#batch.maxItems || size > this.#batch.maxSize;
    if (!full && !over) {
      this.#write("batchQueue", waiting);
      return;
    }
    // An item that does not fit starts the next batch.
    const ready = over ? waiting.slice(0, -1) : waiting;
    this.#scheduleFlush();
    this.#write("batchQueue", over ? [entry] : []);
    if (ready.length > 0) {
      this.#push(groupEntries(ready));
    }
  }

  #push(entry: Entry) {
    const kept =
      this.#maxItems > 1 ? this.#read("queue").slice(1 - this.#maxItems) : [];
    this.#write("queue", [...kept, entry].toSorted(byTime));
    if (this.active) {
      this.#processHead();
    }
  }

  #delay(attempt: number) {
    const { factor, jitter, max, min } = this.#backoff;
    const plain = Math.min(
      Number((min * factor ** (attempt - 1)).toPrecision(1)),
      Math.floor(max / (1 + jitter))
    );
    const spread = Math.floor(Math.random() * jitter * plain);
    return Math.min(plain + (Math.random() < 0.5 ? -spread : spread), max);
  }

  #retry(entry: Entry, reason: string) {
    const attemptNumber = entry.attemptNumber + 1;
    if (attemptNumber <= this.#maxAttempts) {
      this.#enqueue({
        ...entry,
        attemptNumber,
        retryReason: reason,
        time: Date.now() + this.#delay(attemptNumber),
      });
    }
  }

  #processHead() {
    this.#stopHead?.();
    const now = Date.now();
    const waiting = this.#read("queue");
    const running = this.#running();
    const started: string[] = [];
    while (
      waiting[0] &&
      waiting[0].time <= now &&
      running.size < this.#maxItems
    ) {
      const entry = waiting.shift();
      if (entry) {
        const id = crypto.randomUUID();
        // The vendor loses the reason here and always reports a network failure.
        running.set(id, { ...entry, retryReason: undefined });
        started.push(id);
      }
    }
    this.#write("queue", waiting);
    this.#saveRunning(running);
    for (const id of started) {
      this.#process(id);
    }
    this.#stopHead?.();
    const [next] = this.#read("queue");
    if (next && this.active) {
      this.#stopHead = later(
        this.#timers.signal,
        Math.max(next.time - now, 0),
        () => this.#processHead()
      );
    }
  }

  #process(id: string) {
    const running = this.#running();
    const entry = running.get(id);
    if (!entry || this.#setup.signal.aborted) {
      return;
    }
    const now = Date.now();
    const {
      attemptNumber,
      firstAttemptedAt = now,
      lastAttemptedAt = now,
    } = entry;
    const current = { ...entry, firstAttemptedAt, lastAttemptedAt: now };
    running.set(id, current);
    this.#saveRunning(running);
    const { signal } = this.#timers;
    const done: Done = (failure) => {
      if (signal.aborted) {
        return;
      }
      const rest = this.#running();
      rest.delete(id);
      this.#saveRunning(rest);
      if (failure) {
        this.#retry(current, failure.reason ?? networkFailure);
      }
    };
    try {
      this.#setup.process(entry.item, done, {
        isPageAccessible: this.#accessible,
        maxRetryAttempts: this.#maxAttempts,
        reclaimed: entry.reclaimed ?? false,
        retryAttemptNumber: attemptNumber,
        retryReason: entry.retryReason ?? networkFailure,
        timeSinceFirstAttempt: now - firstAttemptedAt,
        timeSinceLastAttempt: now - lastAttemptedAt,
        willBeRetried: attemptNumber < this.#maxAttempts,
      });
    } catch (error) {
      const retry = attemptNumber < this.#maxAttempts;
      this.#setup.logger.error(
        `RetryQueue:: An unknown error occurred while processing the queue item. ${
          retry
            ? "The item will be requeued."
            : `Retries exhausted (${this.#maxAttempts}). The item will be dropped.`
        }`,
        errorOf(error)
      );
      done(retry ? {} : undefined);
    }
  }

  /** Tell other pages that this one still works on its items. */
  #acknowledge() {
    this.#save("ack", Date.now());
    this.#store().remove(this.#key("reclaimStart"));
    this.#store().remove(this.#key("reclaimEnd"));
    later(this.#timers.signal, this.#times.ack, () => this.#acknowledge());
  }

  /** Look for queues of the same name whose page is gone. */
  #checkReclaim() {
    const { engine, name } = this.#setup;
    const shared = this.#store(engine);
    for (const key of engine.keys()) {
      const [queue, id = "", field] = key.split(".");
      const expired =
        queue === name && field === "ack" && id && id !== this.#id;
      const seen = expired ? shared.get(key) : undefined;
      if (expired && !(Date.now() - Number(seen) < this.#times.expiry)) {
        this.#claim(shared, id);
      }
    }
    later(this.#timers.signal, this.#times.reclaim, () => this.#checkReclaim());
  }

  /** Two pages can find the same queue. The one whose mark survives gets it. */
  #claim(shared: Store, id: string) {
    const { signal } = this.#timers;
    const begin = this.#key("reclaimStart", id);
    const end = this.#key("reclaimEnd", id);
    const owns = (key: string) => shared.get(key) === this.#id;
    const planned = Date.now();
    const late = (steps: number) =>
      Date.now() > planned + steps * 2 * this.#times.wait;
    shared.set(begin, this.#id);
    shared.set(this.#key("ack", id), planned);
    later(signal, this.#times.wait, () => {
      if (late(1) || !owns(begin)) {
        return;
      }
      shared.set(end, this.#id);
      later(signal, this.#times.wait, () => {
        if (!late(2) && owns(end) && owns(begin)) {
          this.#reclaim(shared, id);
        }
      });
    });
  }

  #reclaim(shared: Store, id: string) {
    const taken = new Set<string>();
    const read = (name: Name) =>
      parseEntries(shared.get(this.#key(name, id))).filter((entry) => {
        const isNew = !taken.has(entry.id);
        taken.add(entry.id);
        return isNew;
      });
    const waiting = read("queue").map((entry) => renew(entry));
    const batch = read("batchQueue").map((entry) => renew(entry));
    // Work in progress may have reached the server, so it counts as an attempt.
    const running = read("inProgress").map((entry) => renew(entry, 1));
    if (this.#batch) {
      for (const entry of batch) {
        this.#enqueue(entry);
      }
    } else {
      waiting.push(...batch);
    }
    this.#write(
      "queue",
      [...this.#read("queue"), ...waiting, ...running].toSorted(byTime)
    );
    for (const name of names) {
      shared.remove(this.#key(name, id));
    }
    this.#processHead();
  }
}

/** The most durable storage that the browser allows. */
export const queueEngine = (signal: AbortSignal) => {
  const engine = [localEngine(), sessionEngine()].find((item) =>
    isUsable(item, "test_rudder_queue")
  );
  return engine ? whileActive(engine, signal) : memoryEngine();
};

/** Remove the queues that this source left in storage. */
export const forgetQueues = (writeKey: string) => {
  const prefixes = [`rudder_${writeKey}.`, `rudder_beacon_${writeKey}.`];
  // A queue moves to the second storage when the first one is full.
  for (const engine of [localEngine(), sessionEngine()]) {
    try {
      for (const key of engine.keys()) {
        if (prefixes.some((prefix) => key.startsWith(prefix))) {
          engine.remove(key);
        }
      }
    } catch {
      // The browser can deny storage.
    }
  }
};
