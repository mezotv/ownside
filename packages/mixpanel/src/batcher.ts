import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isFields,
  isText,
  numberOf,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { shortId } from "./encoding.js";
import type { Logger } from "./logger.js";
import { libraryVersion } from "./options.js";
import { failureOf, isTimeout } from "./transport.js";
import type { RequestOptions } from "./transport.js";

interface Item {
  flushAfter: number;
  id: string;
  payload: Fields;
}
export interface BatchConfig {
  batch_autostart: boolean;
  batch_flush_interval_ms: number;
  batch_request_timeout_ms: number;
  batch_size: number;
}
export interface BatcherOptions {
  config: BatchConfig;
  /** Turn batching off after repeated storage failures. */
  disable: () => void;
  logger: Logger;
  mayStore: () => boolean;
  /** Run the hook for an outgoing item. Null drops it. */
  prepare: (payload: Fields) => Fields | null;
  report: (message: string) => void;
  send: (
    batch: Fields[],
    options: RequestOptions,
    done: (result: Value) => void
  ) => void;
  signal: AbortSignal;
}
const maximumSends = 5;
const maximumFailures = 5;
const longestDelay = 600_000;

const readItems = (key: string) => {
  const items: Item[] = [];
  const stored = parseValue(readStorage("localStorage", key));
  for (const entry of Array.isArray(stored) ? stored : []) {
    if (isFields(entry) && isText(entry.id)) {
      items.push({
        flushAfter: numberOf(entry.flushAfter) ?? 0,
        id: entry.id,
        payload: fieldsOf(entry.payload),
      });
    }
  }
  return items;
};

/** Collect items in storage, so that a later page or another tab can deliver the rest. */
export class Batcher {
  readonly key: string;
  stopped: boolean;
  readonly #options: BatcherOptions;
  readonly #sent = new Map<string, number>();
  #cancel: (() => void) | undefined;
  #failures = 0;
  #flushing: Promise<void> | undefined;
  #interval: number;
  #items: Item[] = [];
  #size: number;

  constructor(key: string, options: BatcherOptions) {
    this.key = key;
    this.#options = options;
    this.#interval = options.config.batch_flush_interval_ms;
    this.#size = options.config.batch_size;
    this.stopped = !options.config.batch_autostart;
  }

  /** Store an item. False means that the caller must send it at once. */
  enqueue(payload: Fields) {
    const item: Item = {
      flushAfter: Date.now() + this.#interval * 2,
      id: shortId(),
      payload,
    };
    if (this.#options.mayStore()) {
      const items = [...readItems(this.key), item];
      if (!writeStorage("localStorage", this.key, JSON.stringify(items))) {
        this.#options.report("Error saving queue");
        return false;
      }
    }
    this.#items.push(item);
    return true;
  }

  start() {
    this.stopped = false;
    this.#failures = 0;
    return this.flush();
  }

  stop() {
    this.stopped = true;
    this.#cancel?.();
  }

  clear() {
    this.#items = [];
    writeStorage("localStorage", this.key, null);
  }

  resetSize() {
    this.#size = this.#options.config.batch_size;
  }

  #schedule(delay = this.#options.config.batch_flush_interval_ms) {
    this.#interval = delay;
    this.#cancel?.();
    if (!this.stopped) {
      this.#cancel = later(this.#options.signal, delay, () => {
        if (!this.stopped) {
          this.flush();
        }
      });
    }
  }

  /** The next items. Items that another tab left behind fill the rest of the batch. */
  #next() {
    const own = this.#items.slice(0, this.#size);
    if (own.length === this.#size) {
      return { batch: own, orphans: new Set<Item>() };
    }
    const known = new Set(own.map(({ id }) => id));
    const orphans = readItems(this.key)
      .filter(({ flushAfter, id }) => Date.now() > flushAfter && !known.has(id))
      .slice(0, this.#size - own.length);
    return { batch: [...own, ...orphans], orphans: new Set(orphans) };
  }

  #prepare(batch: Item[], orphans: Set<Item>) {
    const outgoing: Fields[] = [];
    const prepared = new Map<string, Fields | null>();
    for (const item of batch) {
      // The tab that stored an orphan had already run its own hooks.
      const payload = orphans.has(item)
        ? item.payload
        : this.#options.prepare(item.payload);
      const { properties } = payload ?? {};
      if (payload?.event && isFields(properties)) {
        payload.properties = {
          ...properties,
          mp_sent_by_lib_version: libraryVersion,
        };
      }
      prepared.set(item.id, payload);
      if (payload && (this.#sent.get(item.id) ?? 0) > maximumSends) {
        this.#options.report("[dupe] item ID sent too many times, not sending");
      } else if (payload) {
        outgoing.push(payload);
      }
    }
    return { outgoing, prepared };
  }

  /** Send the waiting items. Only one delivery runs at a time. */
  flush() {
    this.#flushing ??= this.#run();
    return this.#flushing;
  }

  /** Send every item that waits now, also when a delivery is under way. */
  async drain() {
    await this.#flushing;
    await this.flush();
  }

  async #run() {
    try {
      let again = true;
      while (again) {
        // Deliveries must follow each other, because each one empties the queue further.
        // oxlint-disable-next-line no-await-in-loop -- The next batch depends on the reply.
        again = await this.#deliver();
      }
    } finally {
      this.#flushing = undefined;
    }
  }

  async #deliver() {
    const { config, signal } = this.#options;
    if (signal.aborted) {
      return false;
    }
    const size = this.#size;
    const { batch, orphans } = this.#next();
    const { outgoing } = this.#prepare(batch, orphans);
    if (outgoing.length === 0) {
      this.#schedule();
      return false;
    }
    const { promise, resolve } = Promise.withResolvers<Value>();
    this.#options.send(
      outgoing,
      {
        method: "POST",
        relaxed: true,
        timeout: config.batch_request_timeout_ms,
        verbose: true,
      },
      resolve
    );
    const result = await promise;
    const status = failureOf(result);
    if (isTimeout(result)) {
      this.#options.report("Network timeout; retrying");
      return !this.stopped;
    }
    const offline = status === 0 && !navigator.onLine;
    if (status !== undefined && (status >= 500 || status === 429 || offline)) {
      const delay = Math.min(longestDelay, this.#interval * 2);
      this.#options.report(`Error; retry in ${delay} ms`);
      this.#schedule(delay);
      return false;
    }
    if (status === 413) {
      if (batch.length > 1) {
        const half = Math.max(1, Math.floor(size / 2));
        this.#size = Math.min(this.#size, half, batch.length - 1);
        this.#options.report(
          `413 response; reducing batch size to ${this.#size}`
        );
        this.#schedule();
        return false;
      }
      this.#options.report("Single-event request too large; dropping");
      this.resetSize();
    }
    return this.#remove(batch);
  }

  #remove(batch: Item[]) {
    const ids = new Set(batch.map(({ id }) => id));
    this.#items = this.#items.filter(({ id }) => !ids.has(id));
    for (const id of ids) {
      this.#sent.set(id, (this.#sent.get(id) ?? 0) + 1);
    }
    const stored = readItems(this.key);
    const rest = stored.filter(({ id }) => !ids.has(id));
    if (this.#options.signal.aborted && rest.length === stored.length) {
      // A withdrawal has already emptied the storage.
      return false;
    }
    const saved =
      !this.#options.mayStore() ||
      writeStorage("localStorage", this.key, JSON.stringify(rest)) ||
      writeStorage("localStorage", this.key, null);
    if (saved) {
      this.#failures = 0;
      return true;
    }
    this.#failures += 1;
    if (this.#failures > maximumFailures) {
      this.#options.report(
        "Too many queue failures; disabling batching system."
      );
      this.#options.disable();
    } else {
      this.#schedule();
    }
    return false;
  }

  /** Send a beacon as the page is hidden. The items stay stored, because it has no reply. */
  flushOnUnload() {
    if (this.#flushing) {
      return;
    }
    const { batch, orphans } = this.#next();
    const { outgoing, prepared } = this.#prepare(batch, orphans);
    if (outgoing.length === 0) {
      return;
    }
    this.#options.send(
      outgoing,
      { method: "POST", relaxed: true, transport: "sendBeacon", verbose: true },
      () => {
        // The reply to a beacon is unknown.
      }
    );
    const update = (items: Item[]) =>
      items.flatMap((item) => {
        const payload = prepared.get(item.id);
        if (payload === null) {
          return [];
        }
        return [payload ? { ...item, payload } : item];
      });
    this.#items = update(this.#items);
    if (this.#options.mayStore()) {
      const items = update(readItems(this.key));
      writeStorage("localStorage", this.key, JSON.stringify(items));
    }
  }
}
