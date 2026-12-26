import { quietly } from "@ownside/core/async";
import { consentGate, pendingWork } from "@ownside/core/client";
import { cookieDomains } from "@ownside/core/cookies";

import type { ConsentHost } from "./consent.js";
import type { DriftHost } from "./experiments.js";
import type { HubSpotHost } from "./hubspot-forms.js";
import { forgetIdentity } from "./identity-storage.js";
import { createInstance } from "./instance.js";
import type { CaptureOptions, VectorInstance } from "./instance.js";
import type { JsonObject } from "./json.js";
import type { LiveIntentClient } from "./liveintent.js";
import { openSession } from "./session.js";
import type { Session } from "./session.js";
import { forgetPixel } from "./visitor.js";

export type VectorHost = ConsentHost & DriftHost & HubSpotHost;
export interface VectorEvent extends JsonObject {
  instanceKey: string | null;
  pixelId: string | null;
}
export type VectorHandler = (event: VectorEvent) => void;
export interface VectorOptions extends CaptureOptions {
  /** False sends, stores and deletes nothing until `consent` is called. Defaults to true. */
  consent?: boolean;
  partnerId?: string;
  /** Send first-party copies of other vendors' visitor IDs for matching. Defaults to true. */
  partnerIds?: boolean;
  /** Open LiveIntent's partner sync page in a hidden frame. Defaults to true. */
  partnerSync?: boolean;
}
export interface ManagerHooks {
  onIdentity?: (client: LiveIntentClient, signal: AbortSignal) => void;
  onLoaded?: () => void;
}

const failed = (action: string, error: Error) => {
  if (error.message !== "Domain not allowed") {
    console.error(`[Vector] ${action} failed:`, error);
  }
};

/** Run every pixel on a page and share one identity lookup between them. */
export const vectorManager = (
  host: VectorHost,
  options: VectorOptions,
  hooks: ManagerHooks = {}
) => {
  const handlers = new Map<string, VectorHandler[]>();
  const instances = new Map<string, VectorInstance>();
  const instancesByPixel = new Map<string, Set<string>>();
  const pixels = new Set<string>();
  const work = pendingWork();
  let mode: "multi" | "original" | "unknown" = "unknown";
  let partnerId = options.partnerId ?? null;
  let refused = false;
  let session: Session | undefined;

  const first = () => instances.values().next().value;
  const emit = (name: string, detail: JsonObject = {}) => {
    const fallback = first();
    const event = {
      ...detail,
      instanceKey: String(detail.instanceKey ?? "") || fallback?.instanceKey,
      pixelId: String(detail.pixelId ?? "") || fallback?.pixelId,
    };
    for (const handle of handlers.get(name) ?? []) {
      try {
        handle({
          ...event,
          instanceKey: event.instanceKey ?? null,
          pixelId: event.pixelId ?? null,
        });
      } catch (error) {
        console.error("[Vector] An event handler failed:", error);
      }
    }
  };
  /** Work that a withdrawal interrupts ends quietly. Other errors reach the caller. */
  const run = async <Result>(
    action: string,
    tasks: Promise<Result>[]
  ): Promise<Result[]> => {
    const active = session;
    const finished = Promise.all(tasks);
    const settle = async () => {
      try {
        await finished;
      } catch (error) {
        if (!active?.signal.aborted && error instanceof Error) {
          failed(action, error);
        }
      }
    };
    work.track(settle());
    try {
      return await finished;
    } catch (error) {
      if (active?.signal.aborted) {
        return [];
      }
      throw error;
    }
  };
  const instanceFor = (pixelId: string, active: Session) => {
    const latest = [...(instancesByPixel.get(pixelId) ?? [])].at(-1);
    const current = latest && instances.get(latest);
    if (current) {
      return current;
    }
    const suffix = `${Date.now()}_${Math.floor(1000 * Math.random())}`;
    const key = mode === "multi" ? `${pixelId}_${suffix}` : pixelId;
    const instance = createInstance(pixelId, key, {
      capture: options,
      emit,
      host,
      onLoaded: () => hooks.onLoaded?.(),
      onMode: (next) => {
        mode = next;
      },
      partnerId: () => partnerId,
      reload: () => {
        const waiting = instances.get(key);
        if (waiting) {
          quietly(run("load", [waiting.load()]));
        }
      },
      session: active,
    });
    instances.set(key, instance);
    const keys = instancesByPixel.get(pixelId) ?? new Set<string>();
    instancesByPixel.set(pixelId, keys.add(key));
    return instance;
  };
  const load = async (pixelId: string) => {
    if (!pixelId) {
      return null;
    }
    pixels.add(pixelId);
    if (!session) {
      if (refused) {
        forgetPixel(pixelId);
      }
      return null;
    }
    const [visitor = null] = await run("load", [
      instanceFor(pixelId, session).load(),
    ]);
    return visitor;
  };
  const each = async (
    action: string,
    task: (instance: VectorInstance) => Promise<void>
  ) => {
    await run(action, Array.from(instances.values(), task));
  };

  const forget = () => {
    for (const pixelId of pixels) {
      forgetPixel(pixelId);
    }
    forgetIdentity(cookieDomains(location.hostname));
  };
  const stop = () => {
    session = undefined;
    instances.clear();
    instancesByPixel.clear();
  };
  const gate = consentGate((signal) => {
    session = openSession(
      signal,
      host,
      {
        partnerIds: options.partnerIds ?? true,
        partnerSync: options.partnerSync ?? true,
      },
      (client) => hooks.onIdentity?.(client, signal),
      // The site's consent manager reports a refusal. The pixels wait for a new answer.
      () => {
        gate.consent(false);
        stop();
        forget();
        gate.consent(true);
      }
    );
    for (const pixelId of pixels) {
      quietly(load(pixelId));
    }
  });
  return {
    __cerebro: (externalId: string, additional?: JsonObject) =>
      each("enrich", (instance) => instance.enrich(externalId, additional)),
    /** Tell Vector that this visitor has withdrawn consent everywhere. */
    async block() {
      try {
        await each("block", (instance) => instance.block());
      } catch {
        // The failure is already on the console.
      }
    },
    /** Start or stop all pixels. A denial also deletes the stored identifiers. */
    consent(granted: boolean) {
      refused = !granted;
      gate.consent(granted);
      if (!granted) {
        stop();
        forget();
      }
    },
    debug() {
      console.table(
        Array.from(instances.values(), ({ instanceKey, pixelId, state }) => ({
          externalId: state.externalId,
          instanceKey,
          partnerId,
          pixelId,
          visitorId: state.visitorId,
        }))
      );
    },
    dispose() {
      gate.dispose();
      stop();
      refused = false;
      handlers.clear();
    },
    emit,
    first,
    flush: async () => {
      await work.settled();
      await session?.api.settled();
    },
    identify: (externalId: string, additional?: JsonObject) =>
      each("identify", (instance) => instance.identify(externalId, additional)),
    instances,
    instancesByPixel,
    load,
    get mode() {
      return mode;
    },
    set mode(next) {
      mode = next;
    },
    on(name: string, handle: VectorHandler) {
      handlers.set(name, [...(handlers.get(name) ?? []), handle]);
      emit("event.handler.added", { eventName: name });
      return () => {
        const rest = handlers.get(name)?.filter((item) => item !== handle);
        handlers.set(name, rest ?? []);
      };
    },
    page: () => each("page", (instance) => instance.page()),
    get partnerId() {
      return partnerId;
    },
    set partnerId(next) {
      partnerId = next;
    },
    /** Remove this browser's visitor ID and ignore the browser from now on. */
    removeVisitor: () =>
      each("removeVisitor", (instance) => {
        instance.removeVisitor();
        return Promise.resolve();
      }),
  };
};
export type VectorManager = ReturnType<typeof vectorManager>;
