import { every } from "@ownside/core/client";

export interface BatchOptions<Item> {
  interval: number;
  mostItems: number;
  /** The next batch waits until this one is finished. */
  onFlush: (items: Item[]) => Promise<void> | void;
  signal: AbortSignal;
}

/** Collect items and pass them on at an interval, or earlier when there are many. */
export const createBatch = <Item>({
  interval,
  mostItems,
  onFlush,
  signal,
}: BatchOptions<Item>) => {
  let waiting: Item[] = [];
  let pending: Item[] = [];
  let running: Promise<void> | undefined;
  const deliver = async (items: Item[]) => {
    try {
      await onFlush(items);
    } catch {
      // The next batch can still succeed.
    }
    // A cleared batch no longer decides when the next one goes out.
    if (pending === items) {
      pending = [];
      running = undefined;
    }
  };
  const flush = () => {
    if (signal.aborted || running || waiting.length === 0) {
      return;
    }
    pending = waiting.splice(0, mostItems);
    running = deliver(pending);
  };
  every(signal, interval, flush);
  return {
    clear() {
      waiting = [];
      pending = [];
      running = undefined;
    },
    flush,
    push(item: Item) {
      waiting.push(item);
      if (waiting.length >= mostItems) {
        flush();
      }
    },
    /** Items that wait or that are on their way. */
    get queued() {
      return [...waiting, ...pending];
    },
    /** Deliver everything that is here now. */
    async settle() {
      await running;
      flush();
      await running;
    },
  };
};
export type Batch<Item> = ReturnType<typeof createBatch<Item>>;

export interface Debounced<Args extends readonly unknown[]> {
  call: (...args: Args) => void;
  cancel: () => void;
}

/** Run after a pause, and at the latest after `longest` milliseconds. */
export const debounce = <Args extends readonly unknown[]>(
  run: (...args: Args) => void,
  wait: number,
  longest = Number.POSITIVE_INFINITY
): Debounced<Args> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = 0;
  let latest: Args | undefined;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    latest = undefined;
  };
  const fire = () => {
    const args = latest;
    cancel();
    if (args) {
      run(...args);
    }
  };
  return {
    call(...args) {
      const now = Date.now();
      if (timer === undefined) {
        started = now;
      }
      clearTimeout(timer);
      latest = args;
      timer = setTimeout(fire, Math.min(wait, started + longest - now));
    },
    cancel,
  };
};
