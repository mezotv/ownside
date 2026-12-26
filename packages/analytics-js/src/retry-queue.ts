import { later } from "@ownside/core/client";

import { EventContext, parseEvent } from "./context.js";
import type { Meter } from "./context.js";
import { fieldsOf, isNumber, isText } from "./values.js";
import type { Value } from "./values.js";

const backoff = (attempt: number) => (Math.random() + 1) * 500 * 2 ** attempt;

/** Events that wait for delivery. Those with fewer attempts go first. */
export class RetryQueue {
  maxAttempts: number;
  onReady: (() => void) | undefined;
  /** Takes matching events out of the stored copy, once there is one. */
  removeStored:
    | ((matches: (item: EventContext) => boolean) => EventContext[])
    | undefined;
  #future: EventContext[] = [];
  #ready: EventContext[] = [];
  readonly #seen = new Map<string, number>();
  readonly #signal: AbortSignal;

  constructor(maxAttempts: number, signal: AbortSignal) {
    this.maxAttempts = maxAttempts;
    this.#signal = signal;
    signal.addEventListener("abort", () => this.clear(), { once: true });
  }

  get length() {
    return this.#ready.length;
  }
  get todo() {
    return this.#ready.length + this.#future.length;
  }

  attempts(item: EventContext) {
    return this.#seen.get(item.id) ?? 0;
  }
  countAttempt(item: EventContext) {
    const attempts = this.attempts(item) + 1;
    this.#seen.set(item.id, attempts);
    return attempts;
  }

  push(...items: EventContext[]) {
    const accepted = items.map((item) => {
      if (!this.#accept(item)) {
        return false;
      }
      this.#ready.push(item);
      return true;
    });
    this.#ready.sort(
      (first, second) => this.attempts(first) - this.attempts(second)
    );
    return accepted;
  }

  /** Retry at once the first time, then wait longer after every attempt. */
  pushWithBackoff(item: EventContext) {
    const attempts = this.attempts(item);
    return attempts
      ? this.pushWithDelay(item, backoff(attempts))
      : (this.push(item).at(0) ?? false);
  }

  pushWithDelay(item: EventContext, delay: number) {
    if (this.#signal.aborted || !this.#accept(item)) {
      return false;
    }
    this.#future.push(item);
    later(this.#signal, delay, () => {
      // The event may have been taken out in the meantime.
      if (this.#future.includes(item)) {
        this.#future = this.#future.filter((other) => other !== item);
        this.#ready.push(item);
      }
      this.onReady?.();
    });
    return true;
  }

  /** Take out the events that match, whether they are due or not. */
  remove(matches: (item: EventContext) => boolean) {
    const waiting = [...this.#ready, ...this.#future];
    this.#ready = this.#ready.filter((item) => !matches(item));
    this.#future = this.#future.filter((item) => !matches(item));
    const stored = this.removeStored?.(matches) ?? [];
    return [...waiting.filter(matches), ...stored];
  }

  pop() {
    return this.#ready.shift();
  }
  clear() {
    this.#ready = [];
    this.#future = [];
  }

  /** Every waiting event with the attempts so far. */
  snapshot() {
    return {
      items: [...this.#ready, ...this.#future],
      seen: Object.fromEntries(this.#seen),
    };
  }
  restore(items: EventContext[], seen: [string, number][]) {
    this.#ready = [...items, ...this.#ready];
    for (const [id, attempts] of seen) {
      this.#seen.set(id, this.#seen.get(id) ?? attempts);
    }
    // A lock of another tab can delay this until the consumer has looked.
    if (items.length) {
      this.onReady?.();
    }
  }

  #accept(item: EventContext) {
    const attempts = this.countAttempt(item);
    return (
      attempts <= this.maxAttempts &&
      ![...this.#ready, ...this.#future].some(({ id }) => id === item.id)
    );
  }
}

const read = (key: string): Value => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // The browser can deny storage or run out of space.
  }
};

const lockTime = 50;
/** Another tab can hold the lock for a moment. Try four times. */
const locked = (
  key: string,
  signal: AbortSignal,
  task: () => void,
  attempt = 0
) => {
  // The refusal has deleted the queue, so do not write it again.
  if (signal.aborted) {
    return;
  }
  const name = `${key}:lock`;
  const expires = read(name);
  if (!isNumber(expires) || Date.now() > expires) {
    write(name, String(Date.now() + lockTime));
    task();
    write(name, null);
  } else if (attempt < 3) {
    later(signal, lockTime, () => locked(key, signal, task, attempt + 1));
  } else {
    console.error("Unable to retrieve lock");
  }
};

const parseItems = (stored: Value, meter: Meter | undefined) =>
  (Array.isArray(stored) ? stored : []).flatMap((item) => {
    const { event: raw, id } = fieldsOf(item);
    const event = parseEvent(raw);
    return event && isText(id) ? [new EventContext(event, id, meter)] : [];
  });
const parseSeen = (stored: Value) =>
  Object.entries(fieldsOf(stored)).flatMap<[string, number]>(([id, count]) =>
    isNumber(count) ? [[id, count]] : []
  );

export const queueKeys = (name: string) => {
  const base = `persisted-queue:v1:${name}`;
  return { base, items: `${base}:items`, seen: `${base}:seen` };
};

/**
 * Take over the events that the previous page saved, and save ours on exit. The
 * result also saves an event that is under way and removes it once it arrived.
 */
export const persistQueue = (
  queue: RetryQueue,
  name: string,
  signal: AbortSignal,
  meter?: Meter,
  underWay: () => EventContext[] = () => []
) => {
  const saved = new Set<string>();
  const { base, items: itemsKey, seen: seenKey } = queueKeys(name);
  locked(base, signal, () => {
    queue.restore(parseItems(read(itemsKey), meter), parseSeen(read(seenKey)));
    write(itemsKey, null);
    write(seenKey, null);
  });
  queue.removeStored = (matches) => {
    if (signal.aborted) {
      return [];
    }
    const stored = parseItems(read(itemsKey), meter);
    const kept = stored.filter((item) => !matches(item));
    write(itemsKey, JSON.stringify(kept));
    return stored.filter(matches);
  };
  const save = (waiting: EventContext[], unsettled: EventContext[]) => {
    const { seen } = queue.snapshot();
    const items = [...waiting];
    for (const item of unsettled) {
      // The next page counts this attempt, even if its result never arrives.
      const attempts = queue.attempts(item) + 1;
      seen[item.id] = attempts;
      if (attempts <= queue.maxAttempts) {
        items.push(item);
      }
    }
    if (!items.length) {
      return;
    }
    for (const { id } of items) {
      saved.add(id);
    }
    locked(base, signal, () => {
      const merged = new Map(
        [...items, ...parseItems(read(itemsKey), meter)].map((item) => [
          item.id,
          item,
        ])
      );
      write(itemsKey, JSON.stringify([...merged.values()]));
      write(
        seenKey,
        JSON.stringify({
          ...Object.fromEntries(parseSeen(read(seenKey))),
          ...seen,
        })
      );
    });
  };
  window.addEventListener(
    "pagehide",
    () => save(queue.snapshot().items, underWay()),
    { signal }
  );
  return {
    acknowledge({ id }: EventContext) {
      if (saved.delete(id)) {
        locked(base, signal, () => {
          const kept = parseItems(read(itemsKey), meter).filter(
            (item) => item.id !== id
          );
          write(itemsKey, JSON.stringify(kept));
        });
      }
    },
    checkpoint: (item: EventContext) => save([], [item]),
  };
};
