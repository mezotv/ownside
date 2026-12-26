import type { Value } from "@ownside/core/values";

import type { ClearbitEvent } from "./event.js";
import type { InitializeOptions, Settings } from "./settings.js";

export type Detail = ClearbitEvent | InitializeOptions | Settings | Value;
export type Listener = (...details: Detail[]) => void;

export const createEmitter = () => {
  const listeners = new Map<string, { listener: Listener; once: boolean }[]>();
  const add = (name: string, listener: Listener, once: boolean) => {
    listeners.set(name, [...(listeners.get(name) ?? []), { listener, once }]);
  };
  const removeEntry = (name: string, listener: Listener) => {
    const known = listeners.get(name) ?? [];
    const index = known.findIndex((entry) => entry.listener === listener);
    listeners.set(
      name,
      known.filter((_, position) => position !== index)
    );
  };
  return {
    emit(name: string, ...details: Detail[]) {
      for (const { listener, once } of listeners.get(name) ?? []) {
        if (once) {
          removeEntry(name, listener);
        }
        listener(...details);
      }
    },
    listeners: (name: string) =>
      (listeners.get(name) ?? []).map(({ listener }) => listener),
    /** Without a listener, remove all of that name. Without a name, remove everything. */
    off(name?: string, listener?: Listener) {
      if (name === undefined) {
        listeners.clear();
      } else if (listener) {
        removeEntry(name, listener);
      } else {
        listeners.delete(name);
      }
    },
    on: (name: string, listener: Listener) => add(name, listener, false),
    once: (name: string, listener: Listener) => add(name, listener, true),
  };
};
export type Emitter = ReturnType<typeof createEmitter>;
