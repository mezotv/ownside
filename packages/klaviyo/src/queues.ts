import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";

import type { Argument, Callback, Methods } from "./commands.js";

export type Entry = [method: string, ...args: Argument[]];
export type LegacyEntry = Entry | ((methods: Methods) => void);
export type Queue<Item> = Item[] &
  Record<string, Argument | Item | ((...items: Item[]) => Value)>;
export type PageObject = Record<
  string,
  (...args: Argument[]) => Promise<Value>
>;

export const onsiteNames = [
  "openForm",
  "identify",
  "track",
  "trackViewedItem",
  "account",
  "cookieDomain",
  "isIdentified",
  "cacheEvent",
  "sendCachedEvents",
  "getGroupMembership",
  "setJWTProvider",
  "setMarketContext",
];

export const asQueue = <Item>(queue: Queue<Item> | undefined): Queue<Item> => {
  const list: Item[] = Array.isArray(queue) ? queue : [];
  // SAFETY: Installation adds the methods, so the page finds none before that.
  return list as Queue<Item>;
};

/** Run entries as they arrive. Returns a function that turns the queue into a list again. */
export const takeOver = <Item>(
  queue: Queue<Item>,
  names: readonly string[],
  methods: Methods,
  run: (entry: Item) => Value
) => {
  const added = Object.fromEntries(
    names.map((name) => [
      name,
      (...args: Argument[]) => methods[name]?.(...args),
    ])
  );
  const push = (...entries: Item[]) => {
    let result: Value;
    for (const entry of entries) {
      result = run(entry);
    }
    return result;
  };
  Object.assign(queue, added, { _loaded: true, push });
  return () => {
    for (const name of [...names, "_loaded", "push"]) {
      Reflect.deleteProperty(queue, name);
    }
  };
};

/** The klaviyo object of the documented snippet. Its methods return promises. */
export const createObject = (queue: Queue<Entry>) => {
  const call =
    (name: string) =>
    (...args: Argument[]) => {
      const last = args.at(-1);
      // Klaviyo takes a lone provider for the callback, and then has no provider.
      const isProvider = name === "setJWTProvider" && args.length === 1;
      const done = isCallable(last) && !isProvider ? last : undefined;
      const rest = done ? args.slice(0, -1) : args;
      const { promise, resolve } = Promise.withResolvers<Value>();
      queue.push([
        name,
        ...rest,
        (value: Value) => {
          // SAFETY: A provider never comes last, so the last function is a callback.
          (done as Callback | undefined)?.(value);
          resolve(value);
        },
      ]);
      return promise;
    };
  const methods: PageObject = Object.fromEntries(
    onsiteNames.map((name) => [name, call(name)])
  );
  return Object.assign(methods, {
    push: (...entries: Entry[]) => {
      queue.push(...entries);
    },
  });
};
