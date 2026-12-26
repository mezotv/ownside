import { later } from "@ownside/core/client";

type Listener<Item> = (item: Item) => void;

/** One kind of notice inside the client. */
export const topic = <Item = void>() => {
  const listeners = new Set<Listener<Item>>();
  return {
    emit(item: Item) {
      const current = [...listeners];
      for (const listener of current) {
        listener(item);
      }
    },
    /** Resolve on the next notice that qualifies. */
    next(accept: (item: Item) => boolean = () => true) {
      const { promise, resolve } = Promise.withResolvers<Item>();
      const listener = (item: Item) => {
        if (accept(item)) {
          listeners.delete(listener);
          resolve(item);
        }
      };
      listeners.add(listener);
      return promise;
    },
    on(signal: AbortSignal, listener: Listener<Item>) {
      if (signal.aborted) {
        return;
      }
      listeners.add(listener);
      signal.addEventListener("abort", () => listeners.delete(listener), {
        once: true,
      });
    },
  };
};
export type Topic<Item> = ReturnType<typeof topic<Item>>;

/** Wait for a moment. After the signal aborts, the wait does not end. */
export const pause = (signal: AbortSignal, delay: number) => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  later(signal, delay, () => resolve(true));
  return promise;
};
