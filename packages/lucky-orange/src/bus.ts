import type { Fields } from "@ownside/core/values";

import type { Interaction } from "./interactions.js";
import type { QueueItem } from "./queue.js";

export interface TrackedEvent extends Fields {
  createdAt: number;
  meta: Fields | undefined;
  name: string;
  namespace: string;
  pageId: string | null;
}
export interface SignalData {
  data: Fields;
  name: string;
}

/** What each event carries. */
export interface BusEvents {
  "API Exposed": { namespace: string };
  "Chat Availability Changed": { available: boolean; userCount: number };
  "Consent Changed": { consent: boolean };
  "Consent Resumed": null;
  "Consent Withdrawn": null;
  "Error Detected": ErrorEvent;
  "Event Tracked": TrackedEvent;
  "Interaction Detected": Interaction;
  /** An action that left nothing to record. */
  "Interaction Empty": null;
  "Messenger Closed": null;
  "Mutation Detected": { payload: Fields };
  "Page Viewed": Fields;
  "Presence Connected": { isReconnect: boolean };
  "Presence Disconnected": null;
  "Queue Pushed": QueueItem;
  "Recording Started": Fields;
  "Session Created": null;
  "Session Expired": null;
  "Signal Detected": SignalData;
}
export type BusName = keyof BusEvents;
type Handler<Name extends BusName> = (payload: BusEvents[Name]) => void;
type Handlers = { [Name in BusName]?: Set<Handler<Name>> };

interface Relay {
  emit: <Name extends BusName>(name: Name, payload: BusEvents[Name]) => void;
}

/** The internal events. A relay hears all of them. */
export const createBus = (relay?: Relay) => {
  const handlers: Handlers = {};
  const last: { [Name in BusName]?: { payload: BusEvents[Name] } } = {};
  const listeners = <Name extends BusName>(name: Name): Set<Handler<Name>> => {
    const known: Set<Handler<Name>> | undefined = handlers[name];
    if (known) {
      return known;
    }
    const created = new Set<Handler<Name>>();
    Object.assign(handlers, { [name]: created });
    return created;
  };
  const off = <Name extends BusName>(name: Name, handler: Handler<Name>) => {
    listeners(name).delete(handler);
  };
  return {
    clear() {
      for (const name of Object.keys(handlers)) {
        Reflect.deleteProperty(handlers, name);
      }
    },
    emit<Name extends BusName>(name: Name, payload: BusEvents[Name]) {
      Object.assign(last, { [name]: { payload } });
      for (const handler of listeners(name)) {
        try {
          handler(payload);
        } catch {
          // A failed handler must not stop the others.
        }
      }
      relay?.emit(name, payload);
    },
    off,
    /** With `immediate`, a new handler also gets the last event of this name. */
    on<Name extends BusName>(
      name: Name,
      handler: Handler<Name>,
      { immediate = false }: { immediate?: boolean } = {}
    ) {
      const previous = last[name];
      if (immediate && previous) {
        handler(previous.payload);
      }
      listeners(name).add(handler);
      return () => off(name, handler);
    },
  };
};
export type Bus = ReturnType<typeof createBus>;
