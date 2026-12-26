import { exposeGlobal } from "@ownside/core/client";
import type { Value } from "@ownside/core/values";

type Receiver<Item> = (name: string, value?: Item) => void;
/** A value that all Google tags of a page share, and that apps may read. */
export interface PageValue<Item> {
  get: () => Item | undefined;
  notify: () => void;
  set: (value: Item) => void;
  subscribe: (receive: Receiver<Item>) => number;
  unsubscribe: (id: number | string) => boolean;
}

export const pageValue = <Item>(name: string): PageValue<Item> => {
  const receivers = new Map<string, Receiver<Item>>();
  let current: Item | undefined;
  let count = 0;
  const notify = () => {
    for (const receive of receivers.values()) {
      try {
        receive(name, current);
      } catch {
        // One reader must not stop the others.
      }
    }
  };
  return {
    get: () => current,
    notify,
    set(value) {
      current = value;
      notify();
    },
    subscribe(receive) {
      count += 1;
      receivers.set(`${count}`, receive);
      return count;
    },
    unsubscribe: (id) => receivers.delete(`${id}`),
  };
};

export type AppClick = (click: { gclid?: Value; wbraid?: Value }) => void;
export interface OpenerClick {
  gadSource: Value;
  gclid: Value;
}
/** Answers of an app that shows the page, and of the page that opened it. */
export interface PageValues {
  nb_data?: PageValue<AppClick>;
  pt_data?: PageValue<OpenerClick>;
}
interface TagDataHost extends Window {
  google_tag_data?: { xcd?: PageValues };
}

/** Share a value until the signal aborts. Does nothing when another tag has done so. */
export const shareValue = <Name extends keyof PageValues>(
  name: Name,
  value: PageValues[Name],
  signal: AbortSignal,
  host: TagDataHost = window
) => {
  host.google_tag_data ??= {};
  host.google_tag_data.xcd ??= {};
  const values = host.google_tag_data.xcd;
  if (values[name]) {
    return false;
  }
  const restore = exposeGlobal(values, name, value);
  signal.addEventListener("abort", restore, { once: true });
  return true;
};
