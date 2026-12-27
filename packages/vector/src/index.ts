import { quietly } from "@ownside/core/async";
import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import type { Json, JsonObject } from "./json.js";
import type { LiveIntentClient } from "./liveintent.js";
import { vectorManager } from "./manager.js";
import type {
  VectorHandler,
  VectorHost,
  VectorManager,
  VectorOptions,
} from "./manager.js";
import type { PixelSettings } from "./visitor.js";

export type { CaptureOptions, VectorInstance } from "./instance.js";
export type { Json, JsonObject } from "./json.js";
export type { LiveIntentClient, ResolveOptions } from "./liveintent.js";
export type {
  VectorEvent,
  VectorHandler,
  VectorManager,
  VectorOptions,
} from "./manager.js";

export interface PixelOptions extends VectorOptions {
  pixelId: string;
}

/** Load one Vector pixel without adding anything to `window`. */
export const createVector = ({ pixelId, ...options }: PixelOptions) => {
  if (!pixelId?.trim()) {
    throw new TypeError("Expected a pixel ID");
  }
  const manager = vectorManager(window, options);
  if (options.consent !== false) {
    manager.consent(true);
  }
  quietly(manager.load(pixelId));
  const { block, consent, dispose, flush, identify, on, page, removeVisitor } =
    manager;
  return {
    block,
    consent,
    dispose,
    enrich: manager.__cerebro,
    flush,
    identify,
    on,
    page,
    removeVisitor,
  };
};

const settingNames = {
  forceIdentityWaterfall: "forceIdentity",
  formListeningState: "forms",
  pixelMode: "mode",
  useCerebroWaterfall: "useEnrichment",
} as const satisfies Record<string, keyof PixelSettings>;
interface Settings {
  forceIdentityWaterfall: boolean;
  formListeningState: string;
  pixelMode: PixelSettings["mode"];
  useCerebroWaterfall: boolean;
  userAgent: string;
}
/** The page-level settings of Vector's own object describe the first pixel. */
const exposeSettings = (manager: VectorManager) => {
  const read = <Name extends keyof typeof settingNames>(
    name: Name,
    initial: Settings[Name]
  ) => ({
    configurable: true,
    enumerable: true,
    get: () => manager.first()?.settings[settingNames[name]] ?? initial,
    set: (value: Settings[Name]) => {
      const instance = manager.first();
      if (instance) {
        Object.assign(instance.settings, { [settingNames[name]]: value });
      }
      if (name === "pixelMode" && (value === "multi" || value === "original")) {
        manager.mode = value;
      }
    },
  });
  Object.defineProperties(manager, {
    forceIdentityWaterfall: read("forceIdentityWaterfall", false),
    formListeningState: read("formListeningState", "us_only"),
    pixelMode: read("pixelMode", "original"),
    useCerebroWaterfall: read("useCerebroWaterfall", false),
    userAgent: {
      configurable: true,
      enumerable: true,
      get: () => manager.first()?.state.userAgent ?? "Unknown",
      set: (value: string) => {
        const instance = manager.first();
        if (instance) {
          instance.state.userAgent = value;
        }
      },
    },
  });
  // SAFETY: every member of Settings is defined on the object above.
  return manager as VectorManager & Settings;
};
export type VectorGlobal = ReturnType<typeof exposeSettings>;

export type QueuedCall =
  | ["__cerebro" | "identify", [externalId: string, additional?: JsonObject]]
  | ["block" | "debug" | "page" | "removeVisitor", []]
  | ["emit", [name: string, detail?: JsonObject]]
  | ["load" | "setPartnerId", [id: string]]
  | ["on", [name: string, handler: VectorHandler]]
  | [keyof Settings | "partnerId", [value: Json]];

/** The manager writes failures to the console, so queued calls can ignore them. */
const perform = (vector: VectorGlobal, call: QueuedCall) => {
  switch (call[0]) {
    case "__cerebro":
    case "identify": {
      quietly(vector[call[0]](...call[1]));
      break;
    }
    case "block":
    case "page":
    case "removeVisitor": {
      quietly(vector[call[0]]());
      break;
    }
    case "debug": {
      vector.debug();
      break;
    }
    case "emit": {
      vector.emit(...call[1]);
      break;
    }
    case "load": {
      quietly(vector.load(...call[1]));
      break;
    }
    case "on": {
      vector.on(...call[1]);
      break;
    }
    case "setPartnerId": {
      const [, [partnerId]] = call;
      vector.partnerId = partnerId;
      break;
    }
    default: {
      if (Object.hasOwn(vector, call[0])) {
        Object.assign(vector, { [call[0]]: call[1][0] });
      }
    }
  }
};

interface Stub {
  partnerId?: string | null;
  q?: QueuedCall[];
}
interface Host extends VectorHost {
  Vector?: Stub | VectorGlobal;
  __vector_manager?: VectorGlobal;
  liQd_did_006l?: JsonObject[] | LiveIntentClient;
  vector?: Stub | VectorGlobal;
  vectorPixelId?: string;
  vector_loaded?: boolean;
}

const installations = createRegistry<Host, VectorGlobal>();

/** Take over the `window.vector` queue stub and run its calls. */
export const installVector = (options: VectorOptions = {}) => {
  const host: Host = window;
  return installOnce(installations, host, () => {
    if (host.__vector_manager) {
      throw new Error("A Vector pixel is already installed");
    }
    const previous = host.vector;
    const vector = exposeSettings(
      vectorManager(host, options, {
        onIdentity(client, signal) {
          const waiting = host.liQd_did_006l;
          const restore = exposeGlobal(host, "liQd_did_006l", client);
          signal.addEventListener("abort", restore, { once: true });
          if (Array.isArray(waiting)) {
            client.push(...waiting.splice(0));
          }
        },
        onLoaded: () => {
          host.vector_loaded = true;
        },
      })
    );
    vector.partnerId ??= previous?.partnerId ?? null;
    const restorers = [
      exposeGlobal(host, "vector", vector),
      exposeGlobal(host, "Vector", vector),
      exposeGlobal(host, "__vector_manager", vector),
    ];
    const cleanup = vector.dispose;
    vector.dispose = () => {
      cleanup();
      for (const restore of restorers) {
        restore();
      }
      delete host.vector_loaded;
    };
    if (options.consent !== false) {
      vector.consent(true);
    }
    const queue = previous && "q" in previous ? previous.q : undefined;
    for (const call of queue?.splice(0) ?? []) {
      if (Array.isArray(call) && call.length > 1) {
        perform(vector, call);
      }
    }
    if (host.vectorPixelId) {
      quietly(vector.load(host.vectorPixelId));
    }
    return vector;
  });
};
