import { later } from "@ownside/core/client";
import type { ReplayEvent } from "@ownside/replay/protocol";

import { createStore } from "./database.js";
import { shortId } from "./encoding.js";

export const replayDatabase = {
  database: "mixpanelBrowserDb",
  stores: ["mixpanelRecordingEvents", "mixpanelRecordingRegistry"],
};
interface Item {
  flushAfter: number;
  id: string;
  payload: ReplayEvent;
}
interface Stored {
  items: Item[];
}
export interface Delivery {
  /** The batch cannot be sent. Remove it from the queue. */
  error?: string;
  /** Nothing was sent. The batch waits for the next page. */
  postponed?: boolean;
  retryAfter?: string | null;
  /** Zero means that the network failed. */
  status?: number | undefined;
}
interface QueueOptions {
  mayStore: () => boolean;
  report: (message: string) => void;
  send: (events: ReplayEvent[]) => Promise<Delivery>;
  signal: AbortSignal;
}
const batchSize = 1000;
const flushInterval = 10_000;
const writeDelay = 250;
const longestDelay = 600_000;

/** Collect replay events and send them every ten seconds. Unsent ones survive a page change. */
export class ReplayQueue {
  stopped = true;
  readonly #key: string;
  readonly #options: QueueOptions;
  readonly #store = createStore<Stored>({
    ...replayDatabase,
    store: "mixpanelRecordingEvents",
  });
  #cancel: (() => void) | undefined;
  #flushing: Promise<void> | undefined;
  #interval = flushInterval;
  #items: Item[] = [];
  #size = batchSize;
  #unsaved: Item[] = [];
  #writing: Promise<void> | undefined;

  constructor(key: string, options: QueueOptions) {
    this.#key = key;
    this.#options = options;
  }

  add(payload: ReplayEvent) {
    const item = {
      flushAfter: Date.now() + this.#interval * 2,
      id: shortId(),
      payload,
    };
    this.#items.push(item);
    if (!this.#options.mayStore()) {
      return;
    }
    this.#unsaved.push(item);
    if (this.#unsaved.length === 1) {
      later(this.#options.signal, writeDelay, () => {
        this.#save();
      });
    }
  }
  /** Write the waiting items in one transaction. */
  #save() {
    const items = this.#unsaved;
    this.#unsaved = [];
    if (items.length > 0 && this.#options.mayStore()) {
      this.#writing = this.#change((stored) => [...stored, ...items]);
    }
    return this.#writing;
  }
  async #change(update: (items: Item[]) => Item[]) {
    if (!this.#options.mayStore()) {
      return;
    }
    try {
      await this.#store.update(this.#key, (stored) => ({
        items: update(stored?.items ?? []),
      }));
    } catch (error) {
      this.#options.report(`Error saving the recording: ${String(error)}`);
    }
  }

  start() {
    this.stopped = false;
    return this.flush();
  }
  stop() {
    this.stopped = true;
    this.#cancel?.();
  }
  /** Forget every event of this recording. */
  async clear() {
    this.#items = [];
    this.#unsaved = [];
    await this.#writing;
    try {
      await this.#store.remove(this.#key);
    } catch (error) {
      this.#options.report(`Error removing the recording: ${String(error)}`);
    }
  }
  async close() {
    await this.#save();
    await this.#store.close();
  }

  #schedule(delay = flushInterval) {
    this.#interval = delay;
    if (!this.stopped) {
      this.#cancel?.();
      this.#cancel = later(this.#options.signal, delay, () => {
        if (!this.stopped) {
          this.flush();
        }
      });
    }
  }
  /** Send what waits. Full batches follow each other at once. */
  flush() {
    this.#flushing ??= this.#run();
    return this.#flushing;
  }
  async #run() {
    try {
      let again = true;
      while (again) {
        // oxlint-disable-next-line no-await-in-loop -- Batches are numbered, so they must follow each other.
        again = await this.#deliver();
      }
    } catch (error) {
      this.#options.report(`Error sending the recording: ${String(error)}`);
      this.#schedule();
    } finally {
      this.#flushing = undefined;
    }
  }
  async #next() {
    const own = this.#items.slice(0, this.#size);
    if (own.length === this.#size || !this.#options.mayStore()) {
      return own;
    }
    const known = new Set(this.#items.map(({ id }) => id));
    const stored = await this.#store.get(this.#key);
    const earlier = (stored?.items ?? [])
      .filter(({ flushAfter, id }) => Date.now() > flushAfter && !known.has(id))
      .slice(0, this.#size - own.length);
    return [...own, ...earlier];
  }
  async #deliver() {
    const size = this.#size;
    const batch = await this.#next();
    if (batch.length === 0) {
      this.#schedule();
      return false;
    }
    const { postponed, retryAfter, status } = await this.#options.send(
      batch.map(({ payload }) => payload)
    );
    if (postponed) {
      return false;
    }
    const offline = status === 0 && !navigator.onLine;
    if (status !== undefined && (status >= 500 || status === 429 || offline)) {
      const requested = Number(retryAfter) * 1000;
      const delay = Math.min(longestDelay, requested || this.#interval * 2);
      this.#options.report(`Error; retry in ${delay} ms`);
      this.#schedule(delay);
      return false;
    }
    if (status === 413) {
      if (batch.length > 1) {
        const half = Math.max(1, Math.floor(size / 2));
        this.#size = Math.min(half, batch.length - 1);
        this.#options.report(
          `413 response; reducing batch size to ${this.#size}`
        );
        this.#schedule();
        return false;
      }
      this.#options.report("Single-event request too large; dropping");
      this.#size = batchSize;
    }
    await this.#remove(batch);
    if (batch.length === size) {
      return true;
    }
    this.#schedule();
    return false;
  }
  async #remove(batch: Item[]) {
    const ids = new Set(batch.map(({ id }) => id));
    const isLeft = ({ id }: Item) => !ids.has(id);
    this.#items = this.#items.filter(isLeft);
    this.#unsaved = this.#unsaved.filter(isLeft);
    if (this.#options.mayStore()) {
      await this.#writing;
      await this.#change((items) => items.filter(isLeft));
    }
  }
}
