import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import { isText, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { consentKeeper } from "./consent.js";
import { createEmitter } from "./emitter.js";
import type { ClaySettings } from "./settings.js";
import type { Store } from "./store.js";
import { startTracker } from "./tracker.js";
import type { Tracker } from "./tracker.js";
import { version } from "./transport.js";

export type { ClayHandler, ClayMiddleware, Detail } from "./emitter.js";
export type { SpotterCallback } from "./organisation.js";
export type { AnalyticsConnection, ClaySettings } from "./settings.js";
export type { Fields as ClayFields } from "@ownside/core/values";

export interface ClayOptions {
  /** Clay's API. Change it to use your own proxy. */
  apiEndpoint?: string;
  /** Report clicks and downloads if the account has enabled them. Defaults to true. */
  clicks?: boolean;
  /**
   * False sends and stores nothing. True records permission. Without a value, the
   * account's default, a saved refusal or the consent platform on the page decides.
   */
  consent?: boolean;
  /**
   * Treat `denyCookieConsent()` and refusals in a consent platform as Clay does: keep
   * sending events, with identifiers that last for the tab. By default a refusal stops everything.
   */
  cookieless?: boolean;
  /** Write warnings and failures to the console. */
  debug?: boolean;
  /** Send digests of the device's hardware, screen, fonts, graphics and audio. */
  deviceDigests?: boolean;
  /** Read the forms inside this element or document. */
  formScope?: Document | Element;
  /** Send visitor IDs of other vendors and follow Segment and RudderStack. Defaults to true. */
  partners?: boolean;
  /** Settings that take precedence over the account's. */
  settings?: ClaySettings;
  siteId: string;
}

/** The name of Clay's global. In lower case, it is the prefix of storage keys. */
const namespace = "Claydar";

/** A copy as JSON fields, because interfaces have no index signature. */
const ownFields = (settings: ClaySettings) =>
  parseFields(JSON.stringify(settings)) ?? {};
const toError = (error: Error | string) =>
  error instanceof Error ? error : new Error(error);

const createCore = ({
  apiEndpoint = "https://api.claydar.com",
  clicks = true,
  consent: choice,
  cookieless = false,
  debug = false,
  deviceDigests = false,
  formScope,
  partners = true,
  settings = {},
  siteId,
}: ClayOptions) => {
  if (!/^[\w-]+$/u.test(siteId)) {
    throw new TypeError("Missing or invalid Clay site ID");
  }
  const endpoint = (
    /^https?:/u.test(apiEndpoint) ? apiEndpoint : `https://${apiEndpoint}`
  ).replace(/\/$/u, "");
  const lifetime = new AbortController();
  const warn = (message: string) => {
    if (debug) {
      console.warn("[Radar]", message);
    }
  };
  let tracker: Tracker | undefined;
  let hasBegun = false;
  const failed = (error: Error, context: string) => {
    if (debug) {
      console.error("[Radar]", error, context);
    }
    tracker?.failed(error, context);
  };
  const emitter = createEmitter(failed);
  const ownSettings: Fields = {
    ...ownFields(settings),
    apiEndpoint: endpoint,
    debug,
    namespace,
    profileId: siteId,
  };

  let store: Store;
  const gate = consentGate((signal) => {
    tracker = startTracker(signal, store, {
      clicks,
      deviceDigests,
      emitter,
      endpoint,
      formScope,
      ownSettings,
      partners,
      siteId,
      warn,
    });
    signal.addEventListener(
      "abort",
      () => {
        tracker = undefined;
      },
      { once: true }
    );
    if (hasBegun) {
      tracker.begin();
    }
  });
  const consent = consentKeeper(lifetime.signal, {
    changed(mode, next) {
      store = next;
      if (mode === "stopped") {
        gate.consent(false);
      } else if (gate.active) {
        tracker?.use(next);
      } else {
        gate.consent(true);
      }
    },
    choice,
    cookieless,
    prefix: `${namespace.toLowerCase()}_`,
    // IDs that start with "c" belong to accounts that ask for permission first.
    waits: siteId.startsWith("c"),
  });
  ({ store } = consent);
  if (consent.mode !== "stopped") {
    gate.consent(true);
  }

  const alive = (task: () => void) => {
    if (!lifetime.signal.aborted) {
      task();
    }
  };
  return {
    begin() {
      hasBegun = true;
      tracker?.begin();
    },
    client: {
      /** Name the company of the visitor by its domain. */
      company(domain: string, traits?: Fields) {
        tracker?.company(domain, traits);
      },
      /** False stops all work and deletes stored identifiers. */
      consent: (granted: boolean) =>
        alive(granted ? consent.give : consent.halt),
      /** Record a refusal, which lasts for a year. */
      denyCookieConsent: () => alive(consent.deny),
      dispose() {
        gate.dispose();
        lifetime.abort();
        emitter.clear();
      },
      emit: emitter.emit,
      error: (error: Error | string) => emitter.emit("error", toError(error)),
      /** Send waiting events. Resolves once requests in progress have finished. */
      async flush() {
        tracker?.flush();
        await tracker?.settled();
      },
      getSession(): Fields {
        const now = new Date().toISOString();
        return (
          tracker?.session() ?? {
            engagementSegments: [],
            engagementTime: 0,
            id: "unknown",
            lastActivity: now,
            startedAt: now,
          }
        );
      },
      /** The settings in use, including the account's once they have loaded. */
      getSettings: (): Fields => tracker?.settings ?? ownSettings,
      /** Look up the company of the visitor's network. */
      getSpotterIdentification: async () => await tracker?.lookup(),
      /** Record permission, or a refusal if the argument is false. */
      giveCookieConsent: (granted = true) =>
        alive(granted ? consent.give : consent.deny),
      /** Name the visitor by email address. Other values are ignored. */
      identify(email: string, traits?: Fields) {
        if (isText(email) && email.includes("@")) {
          tracker?.identify(email, traits);
        }
      },
      /** Report the domain of an email address, without the rest of it. */
      observeEmailDomain(email: string) {
        tracker?.observe(email);
      },
      off: emitter.off,
      on: emitter.on,
      once: emitter.once,
      /** Report a page view that the address does not show. */
      page() {
        tracker?.page();
      },
      /** Save traits for later events without sending anything now. */
      register(traits: Fields) {
        tracker?.register(traits);
      },
      removeMiddleware: emitter.removeMiddleware,
      /** Forget the visitor and end the session. */
      reset() {
        tracker?.reset();
      },
      track(name: string, properties?: Fields, source?: string) {
        tracker?.track(name, properties, source);
      },
      use: emitter.use,
      version,
    },
    failed,
    warn,
  };
};

/** Create a client that neither reads nor writes page globals of its own. */
export const createClay = (options: ClayOptions) => {
  const { begin, client } = createCore(options);
  begin();
  return client;
};

export type ClayClient = ReturnType<typeof createClay>;
const commands = [
  "company",
  "denyCookieConsent",
  "emit",
  "error",
  "flush",
  "getSession",
  "getSpotterIdentification",
  "giveCookieConsent",
  "identify",
  "observeEmailDomain",
  "off",
  "on",
  "once",
  "page",
  "register",
  "removeMiddleware",
  "reset",
  "track",
  "use",
] as const satisfies (keyof ClayClient)[];
type Command = (typeof commands)[number];
/** A call that the page made before Clay started. */
export type QueuedCall = {
  [Name in Command]: [Name, ...Parameters<ClayClient[Name]>];
}[Command];

export interface ClayGlobal extends Omit<ClayClient, "consent" | "dispose"> {
  readonly initialized: true;
  readonly settings: Fields;
}
interface Host extends Window {
  Claydar?: ClayGlobal | QueuedCall[];
  __RADAR_TRACKERS__?: { Claydar?: ClayGlobal };
}
export interface ClayInstallation extends ClayClient {
  readonly Claydar: ClayGlobal;
}
const registry = installations<Host, ClayInstallation>();

/** Run the calls that wait in `window.Claydar`, and replace it with the client. */
export const installClay = (options: ClayOptions): ClayInstallation => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    const waiting = host.Claydar;
    if (waiting && !Array.isArray(waiting)) {
      throw new Error("Clay is already installed");
    }
    const { begin, client, failed, warn } = createCore(options);
    const { consent: _consent, dispose, ...shared } = client;
    const claydar: ClayGlobal = {
      ...shared,
      initialized: true,
      get settings() {
        return client.getSettings();
      },
    };
    const restore = [
      exposeGlobal(host, namespace, claydar),
      exposeGlobal(host, "__RADAR_TRACKERS__", {
        ...host.__RADAR_TRACKERS__,
        [namespace]: claydar,
      }),
    ];
    for (const call of waiting?.filter(Array.isArray) ?? []) {
      const [name, ...values] = call;
      if (
        name === "giveCookieConsent" &&
        options.consent === false &&
        values[0] !== false
      ) {
        // The option decides. A call after the installer can still give permission.
        continue;
      }
      if (commands.includes(name)) {
        try {
          // SAFETY: the type of a queued call pairs each name with its own arguments.
          (claydar[name] as (...details: typeof values) => void)(...values);
        } catch (error) {
          failed(
            error instanceof Error ? error : new Error(String(error)),
            "queue.command"
          );
        }
      } else {
        warn(`Unknown method called from queue: ${String(name)}`);
      }
    }
    begin();
    return Object.assign(client, {
      Claydar: claydar,
      dispose() {
        dispose();
        for (const undo of restore) {
          undo();
        }
      },
    });
  });
};
