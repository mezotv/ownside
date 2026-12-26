import type { Fields, Value } from "@ownside/core/values";

import { createBus } from "./bus.js";
import type { Bus } from "./bus.js";
import type { EventOptions } from "./events.js";
import type { Presence } from "./presence.js";
import type { Topic } from "./queue.js";
import type { Settings } from "./settings.js";

export interface PublicEvents {
  track: (name: string, meta?: Fields) => void;
}
export interface PublicMessenger {
  close: () => void;
  open: () => void;
}
export interface PublicPages {
  create: () => void;
  getPageId: () => string | null;
}
export interface PublicPrivacy {
  getConsentStatus: () => boolean;
  /** A page where the visitor can see and delete the data. */
  getInfoLink: () => string;
  getOptOutStatus: () => boolean;
  optOut: () => void;
  setConsentStatus: (consented: boolean) => void;
}
export interface PublicRecording {
  start: () => void;
  stop: () => void;
}
export interface PublicSession {
  clear: () => void;
  create: () => void;
  expire: () => void;
  extendExpiration: () => void;
  get: (name: string, fallback?: Value) => Value;
  getClientVersion: () => string;
  getSessionId: () => string | undefined;
  isExpired: () => boolean;
  set: (name: string, value: Value) => void;
}
export interface PublicVisitor {
  getVisitCount: () => number;
  getVisitorId: () => string | undefined;
  identify: {
    (userId: string | null | undefined, meta?: Fields): void;
    (meta: Fields): void;
  };
}
export interface InternalEvents {
  track: (name: string, meta?: Fields, options?: EventOptions) => void;
}
export interface InternalPages extends PublicPages {
  getPathHash: () => number;
  getUrlHash: () => number;
}
export interface InternalQueue {
  push: (topic: Topic, payload: Value) => void;
}
export interface InternalRecording {
  getTree: () => Value;
}

/** The parts of the global LO object. They appear when the settings have arrived. */
export interface PublicNamespaces {
  events?: PublicEvents;
  messenger?: PublicMessenger;
  pages?: PublicPages;
  privacy?: PublicPrivacy;
  recording?: PublicRecording;
  session?: PublicSession;
  visitor?: PublicVisitor;
}
export interface InternalNamespaces {
  events?: InternalEvents;
  pages?: InternalPages;
  presence?: Presence;
  queue?: InternalQueue;
  recording?: InternalRecording;
  settings?: Settings;
}
type Namespace = NonNullable<
  | InternalNamespaces[keyof InternalNamespaces]
  | PublicNamespaces[keyof PublicNamespaces]
>;
export interface Internal extends InternalNamespaces {
  bus: Bus;
  expose: (
    name: string,
    api: Namespace,
    options?: { internal?: boolean }
  ) => void;
  /** Wait for a part of LO, such as `visitor`. */
  ready: (name: string) => Promise<Namespace>;
}
export interface LuckyOrangeApi extends PublicNamespaces {
  $internal: Internal;
}

export const createApi = (): LuckyOrangeApi => {
  const bus = createBus();
  const exposed = new Map<string, Namespace>();
  const waiting = new Map<string, ((api: Namespace) => void)[]>();
  const api: LuckyOrangeApi = {
    $internal: {
      bus,
      expose(name, part, { internal = true } = {}) {
        const place = internal ? api.$internal : api;
        if (Object.hasOwn(place, name)) {
          throw new Error(`LO already has a part named ${name}`);
        }
        Object.assign(place, { [name]: part });
        // Public parts come first when both have the same name.
        if (!internal || !exposed.has(name)) {
          exposed.set(name, part);
        }
        for (const resolve of waiting.get(name) ?? []) {
          resolve(part);
        }
        waiting.delete(name);
        bus.emit("API Exposed", { namespace: name });
      },
      ready(name) {
        const { promise, resolve } = Promise.withResolvers<Namespace>();
        const known = exposed.get(name);
        if (known) {
          resolve(known);
        } else {
          waiting.set(name, [...(waiting.get(name) ?? []), resolve]);
        }
        return promise;
      },
    },
  };
  return api;
};
