import { isText } from "@ownside/core/values";

import type { Bus } from "./bus.js";
import { inDays } from "./clock.js";
import { EVENTS } from "./events.js";
import type { Flow } from "./flow.js";
import { NAMES } from "./names.js";
import type { Store } from "./store.js";

/** Insider's IDs have 32 characters: a time, random text and one full stop. */
const createId = () => {
  const [offset = 0, ...random] = crypto.getRandomValues(new Uint8Array(33));
  let id = String(Date.now() + 10 + (offset % 25));
  for (const byte of random) {
    if (id.length === 23) {
      id += ".";
    }
    if (id.length < 32) {
      id += (byte % 15).toString(36);
    }
  }
  return id;
};

/** Insider's ID for visitors who only agreed to analytics. */
const anonymous = "N/A";

export const createVisitor = (options: {
  bus: Bus;
  flow: Flow;
  store: Store;
}) => {
  const { bus, flow, store } = options;
  let memory: string | null = null;
  const stored = () => {
    const id = store.get(NAMES.userId);
    return isText(id) ? id : null;
  };
  const get = () => {
    if (flow.analyticsOnly) {
      return anonymous;
    }
    return flow.essentialOnly ? memory : stored();
  };
  const visitor = {
    /** The ID from before this page. Insider writes it into its push logs. */
    earlier: get(),
    /** Create an ID if there is none. */
    ensure() {
      const id = get() ?? createId();
      if (!flow.analyticsOnly) {
        visitor.set(id);
      }
      return id;
    },
    get,
    /** The current ID. Without wider consent there may be none. */
    get id() {
      return get();
    },
    set(id: string) {
      if (flow.analyticsOnly) {
        return;
      }
      const previous = get();
      if (flow.essentialOnly) {
        memory = id;
      } else {
        store.set(NAMES.userId, id, { expires: inDays(365) });
      }
      if (previous && previous !== id) {
        bus.dispatch(EVENTS.userIdChanged);
      }
    },
    /** Without wider consent there is no ID until something needs one. */
    start() {
      if (!flow.essentialOnly) {
        visitor.ensure();
      }
    },
  };
  return visitor;
};
export type Visitor = ReturnType<typeof createVisitor>;
