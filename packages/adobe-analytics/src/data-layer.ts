import {
  describe,
  isItems,
  isList,
  isProcedure,
  isThing,
  isWord,
  memberAt,
  memberOf,
} from "./items.js";
import type { Item, Items } from "./items.js";

export const dataLayerVersion = "2.0.2";
const changed = "adobeDataLayer:change";
const happened = "adobeDataLayer:event";
const scopes = new Set(["all", "future", "past"]);

export type DataLayerListener = (item: Items) => void;
export interface DataLayerOptions {
  /** Only report items that change this part of the state. */
  path?: string;
  /** Earlier items, later items or both. */
  scope?: string;
}
/** The array that a page pushes data and events to. */
export interface DataLayer extends Array<Item> {
  addEventListener?: (
    type: string,
    handler: DataLayerListener,
    options?: DataLayerOptions
  ) => void;
  getState?: (path?: string) => Item;
  removeEventListener?: (type: string, handler?: DataLayerListener) => void;
  version?: string;
}

interface Registration {
  handler: DataLayerListener;
  path: string;
  scope: string;
}
type Entry =
  | { data?: Items; kind: "data"; source: Items }
  | { data?: Items; kind: "event"; source: Items; type: string }
  | { event: string; kind: "on"; registration: Registration }
  | { event: string; handler?: DataLayerListener; kind: "off" }
  | { kind: "run"; run: (layer: DataLayer) => void };

const dataOf = (source: Items) => {
  const { event: _event, eventInfo: _info, ...data } = source;
  return Object.keys(data).length ? { data } : {};
};
const readOptions = ({ path, scope }: Items) =>
  (!path || isWord(path)) && (!scope || (isWord(scope) && scopes.has(scope)))
    ? { path: isWord(path) ? path : "", scope: isWord(scope) ? scope : "" }
    : undefined;
const read = (item: Item): Entry | undefined => {
  if (isProcedure(item)) {
    // SAFETY: A function in the data layer takes the data layer.
    return { kind: "run", run: item as (layer: DataLayer) => void };
  }
  if (!isItems(item)) {
    return;
  }
  const { event, handler, off, on } = item;
  if (event && isWord(event)) {
    return { ...dataOf(item), kind: "event", source: item, type: event };
  }
  const options = readOptions(item);
  if (on && isWord(on) && options && isProcedure(handler)) {
    return {
      event: on,
      kind: "on",
      registration: {
        // SAFETY: A handler takes the item that was pushed.
        handler: handler as DataLayerListener,
        path: options.path,
        scope: options.scope || "all",
      },
    };
  }
  if (off && isWord(off) && options && (!handler || isProcedure(handler))) {
    const entry: Entry = { event: off, kind: "off" };
    if (handler) {
      // SAFETY: A handler takes the item that was pushed.
      entry.handler = handler as DataLayerListener;
    }
    return entry;
  }
  return { ...dataOf(item), kind: "data", source: item };
};

const missing = (value: Item) => value === null || value === undefined;
const state = {
  copy(value: Item): Item {
    if (isList(value)) {
      return value.map(state.copy);
    }
    return isItems(value)
      ? Object.fromEntries(
          Object.entries(value).map(([name, item]) => [name, state.copy(item)])
        )
      : value;
  },
  /** Lists merge by position. */
  merge(known: Item, next: Item): Item {
    if (isList(next)) {
      const list = isList(known) ? [...known] : [];
      for (const [index, item] of next.entries()) {
        list[index] = state.merge(list[index], item);
      }
      return list;
    }
    if (!isItems(next)) {
      return next;
    }
    const result: Items = isItems(known) ? { ...known } : {};
    for (const [name, item] of Object.entries(next)) {
      result[name] = state.merge(result[name], item);
    }
    return result;
  },
  /** Drop members that were set to null. */
  tidy(value: Item): Item {
    if (isList(value)) {
      return value.filter((item) => !missing(item)).map(state.tidy);
    }
    return isItems(value)
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, item]) => !missing(item))
            .map(([name, item]) => [name, state.tidy(item)])
        )
      : value;
  },
};
/** Copy records and lists. Other values are shared. */
export const copyItem = (value: Item) => state.copy(value);

/** Tell whether data holds a path, or removes something above it. */
const touches = (data: Items, path: string) => {
  let current: Item = data;
  for (const name of path.split(".")) {
    if (missing(current)) {
      return true;
    }
    if (!(isThing(current) && Object.hasOwn(current, name))) {
      return false;
    }
    current = memberOf(current, name);
  }
  return true;
};

const eventsOf = (entry: Entry) => {
  if (entry.kind === "data") {
    return [changed];
  }
  return entry.kind === "event"
    ? [
        happened,
        ...(entry.data ? [changed] : []),
        ...(entry.type === changed ? [] : [entry.type]),
      ]
    : [];
};

/** Turn an array into an Adobe Client Data Layer. Returns the way back. */
export const startDataLayer = (layer: DataLayer) => {
  const waiting = layer.splice(0);
  const groups = new Map<string, Registration[]>();
  let current: Item = {};

  const call = (
    { handler, path }: Registration,
    event: string,
    entry: Entry
  ) => {
    if (
      (entry.kind === "data" || entry.kind === "event") &&
      eventsOf(entry).includes(event) &&
      (!entry.data || !path || touches(entry.data, path))
    ) {
      // SAFETY: The copy has the shape of the item.
      handler.call(layer, state.copy(entry.source) as Items);
    }
  };
  const register = (event: string, registration: Registration) => {
    const group = groups.get(event) ?? [];
    if (registration.scope !== "past") {
      if (group.some(({ handler }) => handler === registration.handler)) {
        return;
      }
      groups.set(event, [...group, registration]);
    }
    if (registration.scope !== "future") {
      for (const item of layer.filter(Boolean)) {
        const entry = read(item);
        if (entry) {
          call(registration, event, entry);
        }
      }
    }
  };
  /** Returns true when the item stays in the list. */
  const accept = (item: Item) => {
    const entry = read(item);
    if (!entry) {
      console.error(
        `The following item cannot be handled by the data layer because it does not have a valid format: ${describe(item)}`
      );
      return false;
    }
    if (entry.kind === "run") {
      entry.run.call(layer, layer);
    } else if (entry.kind === "on") {
      register(entry.event, entry.registration);
    } else if (entry.kind === "off") {
      const { event, handler } = entry;
      groups.set(
        event,
        handler
          ? (groups.get(event) ?? []).filter(
              (known) => known.handler !== handler
            )
          : []
      );
    } else {
      if (entry.data) {
        current = state.tidy(state.merge(current, entry.data));
      }
      for (const event of eventsOf(entry)) {
        for (const registration of groups.get(event) ?? []) {
          call(registration, event, entry);
        }
      }
      return true;
    }
    return false;
  };
  Object.assign(layer, {
    addEventListener(
      type: string,
      handler: DataLayerListener,
      { path, scope }: DataLayerOptions = {}
    ) {
      accept({
        handler,
        on: type,
        ...(path && { path }),
        ...(scope && { scope }),
      });
    },
    getState: (path?: string) =>
      state.copy(path ? memberAt(current, path) : current),
    push(...items: Item[]) {
      const kept = items.map((item) => {
        const kind = read(item)?.kind;
        // Listeners only register through addEventListener(), as in version 2.
        return kind !== "on" && kind !== "off" && accept(item)
          ? item
          : undefined;
      });
      return kept[0] ? Array.prototype.push.apply(layer, kept) : undefined;
    },
    removeEventListener(type: string, handler?: DataLayerListener) {
      accept({ off: type, ...(handler && { handler }) });
    },
    version: dataLayerVersion,
  });
  for (const item of waiting) {
    layer.push(item);
  }
  return () => {
    groups.clear();
    for (const name of [
      "addEventListener",
      "getState",
      "push",
      "removeEventListener",
      "version",
    ]) {
      Reflect.deleteProperty(layer, name);
    }
  };
};
