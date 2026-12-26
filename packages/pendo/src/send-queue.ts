import { later, pendingWork } from "@ownside/core/client";

import { hour, minute, second } from "./numbers.js";

const longestDelay = 5 * minute;
const pause = hour;
const patience = 2 * hour;

interface QueueOptions<Item> {
  onSent?: (item: Item) => void;
  /** Rejects when the server did not take the item. */
  send: (item: Item, leaving: boolean, failures: number) => Promise<void>;
  signal: AbortSignal;
}
/**
 * Send items one after another. A failed item waits longer each time and keeps its
 * place. After two hours without success the queue rests for an hour.
 */
export const createSendQueue = <Item extends object>({
  onSent,
  send,
  signal,
}: QueueOptions<Item>) => {
  let items: Item[] = [];
  const pending = new Set<Item>();
  const leavingItems = new Set<Item>();
  const failures = new Map<Item, number>();
  let failedSince: number | undefined;
  let retry: (() => void) | undefined;
  const waiting = () => {
    const [first] = items;
    return Boolean(retry && first && failures.get(first));
  };
  const { settled, track } = pendingWork();
  /** Send one item and tell whether the server took it. */
  const attempt = async (item: Item, leaving: boolean): Promise<boolean> => {
    pending.add(item);
    if (leaving) {
      leavingItems.add(item);
    }
    let sent = false;
    try {
      await send(item, leaving, failures.get(item) ?? 0);
      sent = true;
    } catch {
      // Nothing keeps an item that was taken out while it was on its way.
      if (items.includes(item)) {
        failures.set(item, (failures.get(item) ?? 0) + 1);
        failedSince ??= Date.now();
      }
    }
    pending.delete(item);
    leavingItems.delete(item);
    if (sent) {
      failures.delete(item);
      failedSince = undefined;
      items = items.filter((other) => other !== item);
      onSent?.(item);
    }
    return sent;
  };
  const clear = () => {
    items = [];
    failures.clear();
    failedSince = undefined;
    retry?.();
    retry = undefined;
  };
  const attemptOnce = async (item: Item, leaving: boolean) => {
    await attempt(item, leaving);
  };
  const delayAfter = (item: Item) => {
    if (failedSince !== undefined && Date.now() - failedSince >= patience) {
      failedSince = undefined;
      return pause;
    }
    return Math.min(
      second * 2 ** ((failures.get(item) ?? 1) - 1),
      longestDelay
    );
  };
  const line = {
    async advance() {
      let [first] = items;
      while (first && pending.size === 0 && !signal.aborted) {
        // The order matters, so each item waits for the one before it.
        // eslint-disable-next-line no-await-in-loop
        const sent = await attempt(first, false);
        if (!sent && items.includes(first)) {
          line.retry(first);
          return;
        }
        [first] = items;
      }
    },
    retry(item: Item) {
      retry?.();
      retry = later(signal, delayAfter(item), () => {
        retry = undefined;
        line.start();
      });
    },
    start() {
      void track(line.advance());
    },
  };
  return {
    add(...added: Item[]) {
      items.push(...added);
    },
    clear,
    /** Send everything now, because the page may not get another chance. */
    drain(added: Item[], leaving: boolean) {
      if (signal.aborted) {
        return;
      }
      items.push(...added);
      for (const item of items) {
        if (!pending.has(item)) {
          void track(attemptOnce(item, leaving));
        } else if (leaving && !leavingItems.has(item)) {
          failures.set(item, (failures.get(item) ?? 0) + 1);
          void track(attemptOnce(item, leaving));
        }
      }
    },
    isEmpty: () => items.length === 0,
    items: () => items,
    /** Take out the items that may no longer be sent. */
    keep(allows: (item: Item) => boolean) {
      items = items.filter((item) => allows(item));
      if (items.length === 0) {
        clear();
      }
    },
    push(...added: Item[]) {
      items.push(...added);
      if (!waiting()) {
        line.start();
      }
    },
    settled,
  };
};
export type SendQueue<Item extends object> = ReturnType<
  typeof createSendQueue<Item>
>;
