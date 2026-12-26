import { isCallable } from "@ownside/core/callable";
import { exposeGlobal, later } from "@ownside/core/client";

import { layerModel } from "./layer-model.js";
import type { GtagParameters, GtagValue } from "./values.js";

/** Commands are `arguments` objects. Other entries belong to Google Tag Manager. */
export type Entry = Iterable<GtagValue> | GtagParameters | GtagValue;

const mostEntries = 300;
const firstId = 3;
const idKey = "gtm.uniqueEventId";

export const isCommand = (entry: Entry): entry is Iterable<GtagValue> =>
  Object.prototype.toString.call(entry) === "[object Arguments]";
const isMessage = (entry: Entry): entry is GtagParameters =>
  Object.prototype.toString.call(entry) === "[object Object]";

/**
 * Globals that an Ownside package made for the page. They stay until the last tag
 * leaves the queue. The key is shared, because each package can have its own bundle.
 */
const globalsKey = Symbol.for("@ownside/layer-globals");

/** How far the page is. All containers on one queue share this record. */
interface LayerState {
  [globalsKey]?: (() => void)[];
  gtmDom?: boolean;
  gtmLoad?: boolean;
  subscribers?: number;
}
interface TagGlobal {
  bootstrap: number;
  callback: () => void;
  dataLayer: PublicLayer;
}
interface PublicLayer {
  get: (path: string) => GtagValue;
  name: string;
  reset: () => void;
  set: (path: string, value: GtagValue) => void;
}
export interface LayerHost extends Window {
  google_tag_manager?: Record<string, LayerState | TagGlobal>;
}

interface LayerOptions {
  execute: (values: readonly GtagValue[]) => void;
  host: LayerHost;
  name: string;
  queue: Entry[];
}

/** Read the messages of the page's data layer, and announce how far the page is. */
export const pageLayer = ({ execute, host, name, queue }: LayerOptions) => {
  const stopped = new AbortController();
  const { signal } = stopped;
  const model = layerModel();
  const layer: PublicLayer = {
    get: (path) => model.get(path),
    name,
    reset: () => model.reset(),
    set: (path, value) => model.set(path, value),
  };
  host.google_tag_manager ??= {};
  const registry = host.google_tag_manager;
  // SAFETY: Google tags keep the state of a queue under the name of the queue.
  const state = (registry[name] ?? {}) as LayerState;
  registry[name] = state;
  state.subscribers = (state.subscribers ?? 0) + 1;
  const tags = new Map<string, TagGlobal>();
  /** Show that a tag runs, where debuggers and other scripts look for it. */
  const register = (id: string) => {
    if (id && !registry[id]) {
      const tag: TagGlobal = {
        bootstrap: Date.now(),
        callback() {
          // Containers that load by themselves call this. Nothing waits here.
        },
        dataLayer: layer,
      };
      tags.set(id, tag);
      registry[id] = tag;
    }
  };

  let lastId = firstId - 1;
  const nextId = () => {
    lastId += 1;
    return lastId;
  };
  const command = (entry: Iterable<GtagValue>) => {
    const values = [...entry];
    const [kind, first, second] = values;
    const id = nextId();
    if (kind === "js") {
      Object.assign(entry, Object.fromEntries([[idKey, id]]));
    }
    if (kind === "config") {
      register(String(first).trim().split("/")[0] ?? "");
    }
    if (kind === "set") {
      const fields =
        second === undefined
          ? first
          : Object.fromEntries([[String(first), second]]);
      for (const [path, value] of isMessage(fields)
        ? Object.entries(fields)
        : []) {
        model.set(path, undefined);
        model.set(path, value);
      }
    }
    execute(values);
  };
  const message = (entry: GtagParameters) => {
    for (const [path, value] of Object.entries(entry)) {
      model.set(path, value);
    }
    if (!entry.event) {
      return;
    }
    entry[idKey] ??= nextId();
    const { eventCallback: notify } = entry;
    if (isCallable(notify)) {
      // SAFETY: Tag Manager documents what this callback receives.
      const call = notify as (id: string, report: { tags: [] }) => void;
      later(signal, 0, () => call([...tags.keys()][0] ?? "", { tags: [] }));
    }
  };
  /** Entries such as ["cart.push", item] call a method of a value. */
  const callMethod = ([path, ...given]: readonly GtagValue[]) => {
    const parts = String(path).split(".");
    const method = parts.pop() ?? "";
    const owner = model.get(parts.join("."));
    if (Array.isArray(owner) && method === "push") {
      model.set(parts.join("."), [...owner, ...given]);
    } else if (isMessage(owner)) {
      const run = owner[method];
      if (isCallable(run)) {
        // SAFETY: The page chose the method and what it receives.
        (run as (...values: GtagValue[]) => void).call(owner, ...given);
      }
    }
  };
  const take = (entry: Entry) => {
    try {
      if (isCommand(entry)) {
        command(entry);
      } else if (isCallable(entry)) {
        // SAFETY: Functions in the queue work on the data layer as `this`.
        (entry as (this: PublicLayer) => void).call(layer);
      } else if (Array.isArray(entry)) {
        callMethod(entry);
      } else if (isMessage(entry)) {
        message(entry);
      }
    } catch {
      // The mistakes of the page must not stop the tag.
    }
  };

  const announce = (key: "gtmDom" | "gtmLoad", event: string) => {
    if (!state[key]) {
      state[key] = true;
      queue.push({ event });
    }
  };
  const follow = () => {
    if (document.readyState === "loading") {
      document.addEventListener(
        "DOMContentLoaded",
        () => announce("gtmDom", "gtm.dom"),
        { once: true, signal }
      );
    } else {
      announce("gtmDom", "gtm.dom");
    }
    if (document.readyState === "complete") {
      announce("gtmLoad", "gtm.load");
    } else {
      window.addEventListener("load", () => announce("gtmLoad", "gtm.load"), {
        once: true,
        signal,
      });
    }
  };

  const waiting = [...queue];
  let isDraining = false;
  /** Work in the order of the queue, also when an entry adds others. */
  const drain = () => {
    if (isDraining) {
      return;
    }
    isDraining = true;
    while (waiting.length > 0 && !signal.aborted) {
      take(waiting.shift());
    }
    isDraining = false;
  };
  // SAFETY: Google's tags answer with a boolean where an array gives its length.
  const pushes = queue as { push: (...entries: Entry[]) => boolean | number };
  const previous = pushes.push;
  const restore = exposeGlobal(pushes, "push", (...entries: Entry[]) => {
    if (signal.aborted) {
      // Another script still holds on to this function.
      return previous.apply(queue, entries);
    }
    waiting.push(...entries);
    const answer = previous.apply(queue, entries);
    queue.splice(0, Math.max(0, queue.length - mostEntries));
    drain();
    // Tag Manager answers false when an event has started tags.
    return answer !== false;
  });
  return {
    dispose() {
      if (signal.aborted) {
        return;
      }
      stopped.abort();
      restore();
      for (const [id, tag] of tags) {
        if (registry[id] === tag) {
          Reflect.deleteProperty(registry, id);
        }
      }
      state.subscribers = (state.subscribers ?? 1) - 1;
      if (state.subscribers === 0) {
        Reflect.deleteProperty(registry, name);
        for (const remove of state[globalsKey] ?? []) {
          remove();
        }
      }
    },
    /** Remove a global of the page once the last tag leaves the queue. */
    lend(remove: () => void) {
      state[globalsKey] = [...(state[globalsKey] ?? []), remove];
    },
    register,
    /** Work through what the page has put in the queue before. */
    start() {
      drain();
      follow();
    },
  };
};
