import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { StandardClient } from "./client.js";
import type { ConfigEvent } from "./client.js";
import { Hub } from "./hub.js";
import { forgetVisitor } from "./identity-storage.js";
import type {
  HubCommand,
  LiveIntentConfig,
  LiveIntentEvent,
  LiveIntentHub,
  ResolveParameters,
  ResolvedIdentity,
} from "./types.js";

export type { ConfigEvent, Failed, Resolved } from "./client.js";
export type * from "./types.js";

export interface LiveIntentOptions extends LiveIntentConfig {
  /** Whether requests and storage are allowed. Defaults to true. */
  consent?: boolean | undefined;
}

/** Send events and resolve identities without adding `liQ` or `liQHub` to the page. */
export const createLiveIntent = ({ consent, ...config }: LiveIntentOptions) => {
  if (!config.appId?.trim()) {
    throw new TypeError("Expected a LiveIntent account ID");
  }
  const hub = new Hub();
  const gate = consentGate((signal) => hub.start(signal));
  const client = new StandardClient(
    () => hub,
    () => gate.active
  );
  const setConsent = (granted: boolean) => {
    client.reset();
    gate.consent(granted);
    if (!granted) {
      forgetVisitor();
    }
  };
  // A denied start only waits. Stored identifiers go on an explicit denial.
  if (consent !== false) {
    gate.consent(true);
  }
  client.push({ config });
  if (!client.ready) {
    gate.dispose();
    throw new TypeError("The LiveIntent settings are not valid");
  }
  return {
    /** Send an event. The hub adds one for the page if none is sent at first. */
    collect(event: LiveIntentEvent = {}) {
      client.push(event);
    },
    consent: setConsent,
    /** Stop all work. Stored identifiers stay until consent is denied. */
    dispose: () => gate.dispose(),
    flush: () => hub.settled(),
    resolve(parameters?: ResolveParameters) {
      const { promise, reject, resolve } =
        Promise.withResolvers<ResolvedIdentity>();
      client.resolve(resolve, reject, parameters);
      return promise;
    },
    resolveNonId(parameters?: ResolveParameters) {
      const { promise, reject, resolve } = Promise.withResolvers<string>();
      client.resolveNonId(
        resolve,
        (error) => reject(error ?? new Error("The non-ID is not available")),
        parameters
      );
      return promise;
    },
  };
};
export type LiveIntentClient = ReturnType<typeof createLiveIntent>;

export interface InstallOptions {
  /** Settings of the account. Defaults to `window.LI`. */
  config?: LiveIntentConfig | undefined;
  /** Whether requests and storage are allowed. Defaults to true. */
  consent?: boolean | undefined;
}
interface Controls {
  consent: (granted: boolean) => void;
  dispose: () => void;
  flush: () => Promise<void>;
}
export type LiveIntentGlobal = StandardClient & Controls;
interface Host extends Window {
  LI?: LiveIntentConfig;
  liQ?: (ConfigEvent | LiveIntentEvent)[] | LiveIntentGlobal;
  liQHub?: HubCommand[] | LiveIntentHub;
}

const installations = createRegistry<Host, LiveIntentGlobal>();

/** Take over the `liQ` and `liQHub` queues and run what they hold. */
export const installLiveIntent = ({
  config,
  consent = true,
}: InstallOptions = {}): LiveIntentGlobal => {
  const host: Host = window;
  return installOnce(installations, host, () => {
    const { liQ: events, liQHub: commands } = host;
    if (events && !Array.isArray(events)) {
      throw new Error("A LiveIntent tag is already installed");
    }
    const hub = new Hub();
    const gate = consentGate((signal) => hub.start(signal));
    if (consent) {
      gate.consent(true);
    }
    const restorers: (() => void)[] = [];
    if (!commands || Array.isArray(commands)) {
      hub.push(...(commands?.splice(0) ?? []));
      restorers.push(
        exposeGlobal(host, "liQHub", {
          length: hub.length,
          push: (...added) => hub.push(...added),
        })
      );
    }
    const client = new StandardClient(
      () => host.liQHub ?? hub,
      () => gate.active
    );
    const handle = Object.assign(client, {
      consent(granted: boolean) {
        client.reset();
        gate.consent(granted);
        if (!granted) {
          forgetVisitor();
        }
      },
      dispose() {
        gate.dispose();
        for (const restore of restorers) {
          restore();
        }
      },
      flush: () => hub.settled(),
    });
    const settings = config ?? host.LI;
    if (settings) {
      client.push({ config: settings });
    }
    client.push(...(events?.splice(0) ?? []));
    restorers.push(exposeGlobal(host, "liQ", handle));
    return handle;
  });
};
