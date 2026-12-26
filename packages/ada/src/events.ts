import type { Value } from "@ownside/core/values";

/** Data arrives as documented for each event key. */
export type EventCallback = (
  data: never,
  context: { eventKey: string }
) => void;
export type AllCallback = (eventKey: string, data: Value) => void;
type Listener = (eventKey: string, data?: Value) => void;

// Transcripts only reach subscribers that name the exact event.
const exact = new Set(["ada:message:received", "ada:message:sent"]);

const report = (run: () => void) => {
  try {
    run();
  } catch (error) {
    globalThis.reportError?.(error);
  }
};

/** Deliver events by the start of their key. Subscriptions outlive a stopped client. */
export const createEvents = () => {
  const listeners = new Map<number, Listener>();
  const names = new Map<number, string>();
  let next = 0;
  let loaded = false;
  let halts = 0;
  const add = (listener: Listener) => {
    next += 1;
    listeners.set(next, listener);
    return next;
  };
  return {
    clear() {
      listeners.clear();
      names.clear();
    },
    /** Deliver nothing more of the event that is on its way. */
    halt() {
      halts += 1;
      loaded = false;
    },
    /** Whether the page listens to exactly this event. */
    hears: (eventKey: string) => [...names.values()].includes(eventKey),
    publish(eventKey: string, data?: Value) {
      loaded ||= eventKey === "ada:embed_loaded";
      const before = halts;
      for (const listener of listeners.values()) {
        // A listener can end the chat, for example when the visitor refuses.
        if (halts !== before) {
          return;
        }
        report(() => listener(eventKey, data));
      }
    },
    subscribe(prefix: string, given: EventCallback) {
      // SAFETY: the page chooses the listener for the data documented for its key.
      const call = given as (
        data: Value,
        context: { eventKey: string }
      ) => void;
      const listener: Listener = (eventKey, data) => {
        const matches = exact.has(eventKey)
          ? eventKey === prefix
          : eventKey.startsWith(prefix);
        if (matches) {
          call(data, { eventKey });
        }
      };
      const id = add(listener);
      names.set(id, prefix);
      // This event fires once, so a late subscriber still hears about it.
      if (loaded && prefix === "ada:embed_loaded") {
        queueMicrotask(() => {
          if (loaded && listeners.has(id)) {
            report(() => listener(prefix));
          }
        });
      }
      return id;
    },
    subscribeAll: (listener: AllCallback) =>
      add((eventKey, data) => {
        if (!exact.has(eventKey)) {
          listener(eventKey, data);
        }
      }),
    unsubscribe(id: number) {
      names.delete(id);
      return listeners.delete(id);
    },
  };
};

export type Events = ReturnType<typeof createEvents>;
export type Publish = Events["publish"];
