import { later } from "@ownside/core/client";

import type { DataLayer } from "./data-layer.js";
import type { OptIn } from "./opt-in.js";
import type { Satellite } from "./satellite-types.js";
import type { Member, Tracker } from "./tracker-types.js";

/** Trackers, modules and visitors list themselves here so that scripts can find them. */
export interface Enrolled {
  _c: string;
  _il?: Enrolled[];
  _in?: number;
}
/** Names that a page or a container chooses. */
export type NamedMembers = Record<string, Member>;

export interface AdobeHost extends Window {
  __satelliteLoaded?: boolean;
  _satellite?: Satellite;
  adobe?: { OptInCategories?: Record<string, string>; optIn?: OptIn };
  adobeDataLayer?: DataLayer;
  s?: Tracker;
  s_c_il?: Enrolled[];
  s_c_in?: number;
  s_objectID?: number | string;
}

/** Everything that ends when the visitor withdraws consent. */
export interface Page {
  host: AdobeHost;
  /** Run a task later, unless the page has ended. */
  later: (delay: number, task: () => void) => () => void;
  /** Cookies and stored values with names that a server or the page chose. */
  remember: (name: string) => void;
  signal: AbortSignal;
  /** Keep flush() waiting for this work. */
  track: (work: Promise<void>) => void;
  /** Run a task when the page ends. The last task runs first. */
  undo: (task: () => void) => void;
}

/**
 * Track unfinished work, including work that starts when earlier work ends.
 * Requests leave one at a time, so flush() has to wait for the whole queue.
 */
export const pageWork = () => {
  const active = new Set<Promise<void>>();
  const work = {
    /** Names that the library stored something under, over all grants of consent. */
    names: new Set<string>(),
    async settled(): Promise<void> {
      if (active.size) {
        await Promise.allSettled(active);
        await work.settled();
      }
    },
    async track(task: Promise<void>) {
      active.add(task);
      try {
        await task;
      } finally {
        active.delete(task);
      }
    },
  };
  return work;
};

export type PageWork = ReturnType<typeof pageWork>;

export const createPage = (
  host: Window,
  signal: AbortSignal,
  { names, track }: PageWork
): Page => {
  const tasks: (() => void)[] = [];
  signal.addEventListener(
    "abort",
    () => {
      for (const task of tasks.splice(0).toReversed()) {
        try {
          task();
        } catch (error) {
          globalThis.reportError?.(error);
        }
      }
    },
    { once: true }
  );
  return {
    host,
    later: (delay, task) => later(signal, delay, task),
    remember: (name) => names.add(name),
    signal,
    track,
    undo(task) {
      // Page code can end consent while a part is still starting.
      if (signal.aborted) {
        task();
      } else {
        tasks.push(task);
      }
    },
  };
};

/** Read or replace a page member whose name is only known at run time. */
export const namedMembers = (host: AdobeHost) =>
  // SAFETY: Every read goes through a union of the values that a page can hold.
  host as AdobeHost & NamedMembers;

/** Give a page global its first value. A value that ends up empty goes away again. */
export const ensureGlobal = <Host extends AdobeHost, Key extends keyof Host>(
  { undo }: Page,
  host: Host,
  key: Key,
  value: NonNullable<Host[Key]> & object
): NonNullable<Host[Key]> => {
  const existing = host[key];
  if (existing) {
    return existing;
  }
  host[key] = value;
  undo(() => {
    const empty = Object.values(value).every((member) => member === undefined);
    if (host[key] === value && empty) {
      Reflect.deleteProperty(host, key);
    }
  });
  return value;
};

export const enroll = <Item extends Enrolled>(page: Page, item: Item) => {
  const { host, undo } = page;
  if (host.s_c_in === undefined) {
    host.s_c_in = 0;
    undo(() => {
      if (!host.s_c_il) {
        delete host.s_c_in;
      }
    });
  }
  const list = ensureGlobal(page, host, "s_c_il", []);
  item._il = list;
  item._in = host.s_c_in;
  list[item._in] = item;
  host.s_c_in += 1;
  undo(() => {
    const index = list.indexOf(item);
    if (index !== -1) {
      // The numbers of the other members must stay valid.
      Reflect.deleteProperty(list, index);
    }
    while (list.length && !list.at(-1)) {
      list.length -= 1;
      host.s_c_in = list.length;
    }
  });
  return item;
};
