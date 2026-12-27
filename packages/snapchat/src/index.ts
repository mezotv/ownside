import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { writeStorage } from "@ownside/core/storage";
import { fieldsOf, isFields, isText, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isShadow, shadowKey, version } from "./delivery.js";
import type { Report } from "./diagnostics.js";
import { forgetStored, Session } from "./session.js";
import type { SessionOptions } from "./session.js";
import { isUuid, kinds } from "./tokens.js";
import type { SnapEventName, SnapProperties, SnapUser } from "./types.js";

export type {
  SnapEvent,
  SnapEventName,
  SnapProperties,
  SnapUser,
} from "./types.js";

export interface SnapOptions {
  /** False sends, stores and deletes nothing until `consent` is called. */
  consent?: boolean;
  /** Let Snap's advanced matching read contact fields inside this element. It is off without one. */
  matchingScope?: ParentNode & Node;
  /** Open Snap's hidden cookie matching page once a week. Defaults to true. */
  cookieSync?: boolean;
  /** Settings per pixel ID, in the form that Snap returns. They replace the request for them. */
  settings?: Record<string, Fields>;
  /**
   * Pixels that Snap's event test tool can send events to. The pixels on the page
   * are always allowed. `ScTestModeId` in an address is ignored for any other.
   */
  testPixels?: readonly string[];
}
export interface SnapClientOptions extends SnapOptions {
  /** One pixel ID, or several with the visitor details of each. */
  pixelId: string | Record<string, SnapUser>;
  /** Visitor details that every event carries. */
  user?: SnapUser;
}

const manager = (
  options: SnapOptions,
  sendPixel?: SessionOptions["sendPixel"]
) => {
  // Pixels survive a denial, so that a new grant can start them again.
  const pixels = new Map<string, Fields>();
  let session: Session | undefined;
  const gate = consentGate((signal) => {
    session = new Session(signal, { ...options, sendPixel });
    for (const [id, properties] of pixels) {
      session.init(id, properties);
    }
  });
  return {
    /** Start or stop the pixel. A denial also deletes the stored IDs. */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        session?.forget();
        session = undefined;
        forgetStored();
      }
    },
    /** Stop all work. Stored IDs stay for the next visit. */
    dispose() {
      gate.dispose();
      session = undefined;
    },
    /** Send waiting events now. */
    async flush() {
      await session?.flush();
    },
    /** Add a pixel, or add visitor details to one. */
    init(pixelId: string, user: SnapUser = {}) {
      const id = pixelId.trim().toLowerCase();
      if (!isUuid(id)) {
        return false;
      }
      pixels.set(id, { ...pixels.get(id), ...user });
      session?.init(id, user);
      return true;
    },
    get session() {
      return session;
    },
    /** Set the ID that Snap support uses to find this session. No argument clears it. */
    tellerId(id?: string) {
      session?.tellerId(id);
    },
    /** Send an event to every pixel, or to one. */
    track(event: SnapEventName, properties?: SnapProperties, pixelId?: string) {
      session?.track(event, properties, pixelId?.trim().toLowerCase());
    },
  };
};

/** Create a Snap Pixel client without adding anything to `window`. */
export const createSnapchat = ({
  pixelId,
  user,
  ...options
}: SnapClientOptions) => {
  const { consent, dispose, flush, init, tellerId, track } = manager(options);
  const pixels = isText(pixelId) ? { [pixelId]: {} } : pixelId;
  if (options.consent !== false) {
    consent(true);
  }
  const accepted = Object.entries(pixels).map(([id, details]) =>
    init(id, { ...user, ...details })
  );
  if (accepted.length === 0 || accepted.includes(false)) {
    dispose();
    throw new TypeError("Expected a Snap Pixel ID in UUID form");
  }
  return { consent, dispose, flush, init, tellerId, track };
};

export type SnapCommand =
  | ["init", pixelId: string, user?: SnapUser]
  | ["track", event: SnapEventName, properties?: SnapProperties]
  | [
      "track",
      pixelId: string,
      event: SnapEventName,
      properties?: SnapProperties,
    ]
  | ["teller-id", id?: string]
  | ["cm", options: { sync_modes: string[] }]
  | ["log", source: "SHPFY", error?: Error];
export interface Snaptr {
  (...command: SnapCommand): void;
  cfg?: (pixelId: string, settings: Fields) => void;
  context?: ReturnType<typeof contextOf>;
  handleRequest?: (...command: SnapCommand) => void;
  loaded?: boolean;
  push?: Snaptr;
  queue?: SnapCommand[];
  /** A Google Tag Manager template sets this to request event addresses itself. */
  sendPixelByGTM?: (
    url: string,
    onSuccess: () => void,
    onFailure: () => void
  ) => void;
  shadow?: boolean;
  version?: string;
}
interface Host extends Window {
  snaptr?: Snaptr;
}
export interface SnapInstallation {
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
  readonly snaptr: Snaptr;
}

const contextOf = (read: () => Session | undefined) => ({
  get config() {
    return Object.fromEntries(read()?.registry.settings ?? []);
  },
  id: {
    get clickID() {
      return read()?.identity.id(kinds.click);
    },
    get cookie1() {
      return read()?.identity.id(kinds.cookie);
    },
    get lifecycleID() {
      return read()?.identity.id(kinds.lifecycle);
    },
    get localStorageID() {
      return read()?.identity.id(kinds.local);
    },
    get sessionID() {
      return read()?.identity.id(kinds.session);
    },
    get tellerID() {
      return read()?.delivery.tellerId;
    },
    version,
  },
  v: version,
});

type Argument = Value | Error;
const valueOf = (item: Argument) => (item instanceof Error ? undefined : item);
const members = ["cfg", "context", "handleRequest", "shadow"] as const;
const nothing = () => {
  // Tag Manager reports the result here, and there is nothing left to do.
};
const installations = createRegistry<Host, SnapInstallation>();

/** Take over the `window.snaptr` queue stub and run its commands. */
export const installSnapchat = (options: SnapOptions = {}) => {
  const host: Host = window;
  return installOnce(installations, host, (): SnapInstallation => {
    if (host.snaptr?.context) {
      throw new Error("Snap Pixel is already installed");
    }
    const snaptr: Snaptr =
      host.snaptr ??
      ((...command) => {
        snaptr.handleRequest?.(...command);
      });
    const restore = exposeGlobal(host, "snaptr", snaptr);
    const pixel = manager(options, () => {
      const { sendPixelByGTM: send } = snaptr;
      return send && ((url) => send(url, nothing, nothing));
    });
    const report: Report = (...problem) => pixel.session?.report(...problem);
    const commands = new Map<string, (...values: Value[]) => void>([
      [
        "init",
        (id, user) => {
          if (!isText(id)) {
            report("SHI");
          } else if (!pixel.init(id, fieldsOf(user))) {
            report("SHIU");
          }
        },
      ],
      [
        "track",
        (first, second, third) => {
          if (!isText(first)) {
            report("SHT");
          } else if (!isText(second)) {
            pixel.track(first, fieldsOf(second));
          } else if (isUuid(first.trim())) {
            pixel.track(second, fieldsOf(third), first);
          } else {
            report("SHTA");
          }
        },
      ],
      // These two open support tools of Snap, which this package does not include.
      ["helper", nothing],
      ["teller", nothing],
      ["teller-id", (id) => pixel.tellerId(textOf(id))],
      [
        "cm",
        (request) => {
          if (isFields(request)) {
            pixel.session?.syncPartners(request.sync_modes);
          } else {
            report("CM");
          }
        },
      ],
    ]);
    /** Shopify's integration reports its own errors when the pixel allows it. */
    const log = (source: Argument, error: Argument) => {
      const { session } = pixel;
      if (source === "SHPFY" && session?.registry.using(source).length) {
        report(source, error instanceof Error ? error : undefined);
      }
    };
    const run = (name?: Argument, ...values: Argument[]) => {
      const command = textOf(valueOf(name))?.toLowerCase();
      if (command === "log") {
        log(values[0], values[1]);
      } else if (command !== undefined) {
        const task = commands.get(command) ?? (() => report("STHA"));
        task(...values.map(valueOf));
      }
    };
    snaptr.handleRequest = run;
    snaptr.cfg = (id, settings) => {
      if (isFields(settings)) {
        pixel.session?.registry.configure(id, settings);
      }
    };
    snaptr.context = contextOf(() => pixel.session);
    Object.defineProperty(snaptr, "shadow", {
      configurable: true,
      get: isShadow,
      set(enabled: boolean) {
        if (pixel.session) {
          writeStorage("localStorage", shadowKey, enabled ? "1" : "0");
        }
      },
    });
    if (options.consent !== false) {
      pixel.consent(true);
    }
    const { queue } = snaptr;
    if (Array.isArray(queue)) {
      for (const command of queue.splice(0)) {
        run(...command);
      }
    } else if (queue) {
      report("STRQA");
    }
    return {
      consent: pixel.consent,
      dispose() {
        pixel.dispose();
        for (const name of members) {
          Reflect.deleteProperty(snaptr, name);
        }
        restore();
      },
      flush: pixel.flush,
      snaptr,
    };
  });
};
