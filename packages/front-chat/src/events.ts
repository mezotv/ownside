import type { Value } from "@ownside/core/values";

export type EventName = "form" | "inbound" | "unread" | "visible";
export type FrontChatListener = (value?: Value) => void;

/** Listeners of the page. They outlive a conversation. */
export const createEvents = () => {
  const listeners = new Map<EventName, Set<FrontChatListener>>();
  const call = (listener: FrontChatListener, values: Value[]) => {
    try {
      listener(...values);
    } catch (error) {
      // A listener of the page must not stop the widget.
      console.error(error);
    }
  };
  return {
    clear: () => listeners.clear(),
    emit(name: EventName, ...values: Value[]) {
      for (const listener of listeners.get(name) ?? []) {
        call(listener, values);
      }
    },
    off: (name: EventName, listener: FrontChatListener) =>
      listeners.get(name)?.delete(listener) ?? false,
    /** Listen, and hear the current value at once. */
    on(name: EventName, listener: FrontChatListener, ...current: Value[]) {
      const known = listeners.get(name) ?? new Set();
      known.add(listener);
      listeners.set(name, known);
      call(listener, current);
      return () => {
        known.delete(listener);
      };
    },
  };
};
export type Events = ReturnType<typeof createEvents>;
