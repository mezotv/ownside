import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";

import { isFilled, isNode } from "./checks.js";
import { targetEvents } from "./events.js";
import { forgetCookies } from "./identity.js";
import { createLibrary } from "./library.js";
import type { Library } from "./library.js";
import { messages } from "./messages.js";
import { resolveSettings, targetVersion } from "./settings.js";
import type { Config } from "./settings.js";
import { createShown } from "./shown.js";
import { forgetTelemetry } from "./telemetry.js";
import type {
  DeliveryResponse,
  TargetApi,
  TargetGlobalSettings,
  AtjsHooks,
  TargetHost,
  TargetSettings,
  TrackEventOptions,
} from "./types.js";

export interface AtjsOptions extends TargetSettings, AtjsHooks {
  /** Whether the visitor allows Target. Defaults to true. */
  consent?: boolean;
}
export interface AtjsControls {
  consent: (granted: boolean) => void;
  dispose: () => void;
  /** Wait for the offers that are being requested or shown. */
  flush: () => Promise<void>;
}

const ignore = () => {
  // Target is switched off on this page.
};
const none: DeliveryResponse[] = [];
/** The functions that stay on the page when Target is switched off. */
export const disabledApi = (): TargetApi => ({
  VERSION: "",
  applyOffer: ignore,
  applyOffers: () => Promise.resolve(),
  event: {},
  getOffer: ignore,
  getOffers: () => Promise.resolve(none[0]),
  init: ignore,
  registerExtension: ignore,
  sendNotifications: ignore,
  trackEvent: ignore,
  triggerView: ignore,
});
const outdated =
  (name: string, advice: string): TargetApi["registerExtension"] =>
  (...details) => {
    console.warn(
      "AT:",
      `${name} function has been deprecated. ${advice}`,
      ...details
    );
  };
const outdatedMbox = (name: string) =>
  outdated(name, "Please use getOffer() and applyOffer() functions instead.");

/** Keep calls until the visitor allows Target, and drop its data afterwards. */
export const createTarget = (
  host: TargetHost,
  settings: () => Config,
  hooks: AtjsHooks,
  begin: (library: Library) => void
) => {
  let library: Library | undefined;
  let waiting: ((library: Library) => void)[] = [];
  const disposed = new AbortController();
  const shown = createShown();
  // Listeners end with consent, so a new grant adds them again.
  const tracked: TrackEventOptions[] = [];
  const use = (task: (library: Library) => void) => {
    if (library) {
      task(library);
    } else {
      waiting.push(task);
    }
  };
  const gate = consentGate((signal) => {
    const current = createLibrary(host, settings, hooks, shown, signal);
    // A listener can end consent before the library is complete.
    if (signal.aborted) {
      return;
    }
    library = current;
    signal.addEventListener("abort", () => {
      library = undefined;
    });
    begin(current);
    for (const options of tracked) {
      current.trackEvent(options);
    }
    while (waiting.length > 0 && !signal.aborted) {
      for (const task of waiting.splice(0, 1)) {
        task(current);
      }
    }
  });
  const allowed = async () => {
    const { promise, reject, resolve } = Promise.withResolvers<Library>();
    const stop = () => reject(new Error(messages.stopped));
    if (disposed.signal.aborted) {
      stop();
    }
    disposed.signal.addEventListener("abort", stop, { once: true });
    use(resolve);
    return await promise;
  };
  const forget = () => {
    forgetCookies(settings());
    forgetTelemetry();
  };
  const api: TargetApi = {
    VERSION: targetVersion,
    applyOffer: (options) => use((current) => current.applyOffer(options)),
    applyOffers: async (options) => {
      await (library ?? (await allowed())).applyOffers(options);
    },
    event: targetEvents,
    getOffer: (options) =>
      use((current) => {
        void current.getOffer(options);
      }),
    getOffers: async (options) =>
      await (library ?? (await allowed())).getOffers(options),
    registerExtension: outdated(
      "adobe.target.registerExtension()",
      "Please review the documentation for alternatives."
    ),
    sendNotifications: (options) =>
      use((current) => current.sendNotifications(options)),
    trackEvent: (options) =>
      use((current) => {
        const { selector, type } = options ?? {};
        if (isFilled(type) && (isFilled(selector) || isNode(selector))) {
          tracked.push(options);
        }
        current.trackEvent(options);
      }),
    triggerView: (name, options) =>
      use((current) => current.triggerView(name, options)),
  };
  return {
    api,
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        forget();
      }
    },
    dispose() {
      waiting = [];
      gate.dispose();
      disposed.abort();
    },
    async flush() {
      await library?.flush();
    },
    /** Work with the library now, or once the visitor allows it. */
    use,
  };
};

const standalone = ({ clientCode = "", ...settings }: TargetSettings) => ({
  clientCode,
  globalMboxName: "target-global-mbox",
  serverDomain: `${clientCode}.tt.omtrdc.net`,
  ...settings,
});
const start = (
  { consent = true, onOfferScript, ...given }: AtjsOptions,
  host: TargetHost,
  overrides?: TargetGlobalSettings
) => {
  const config = resolveSettings(standalone(given), overrides);
  const target = createTarget(
    host,
    () => config,
    { onOfferScript },
    (library) => library.loadPage()
  );
  return { config, consent, target };
};

export interface AtjsClient
  extends AtjsControls, Omit<TargetApi, "init" | "registerExtension"> {}
/** Use Adobe Target's at.js without globals. */
export const createAtjs = (options: AtjsOptions): AtjsClient => {
  const { config, consent, target } = start(options, window);
  // A page without Target can still hold cookies from another page.
  const choose = (granted: boolean) => {
    if (config.enabled || !granted) {
      target.consent(granted);
    }
  };
  // A missing answer is no refusal, so nothing is deleted here.
  if (consent) {
    choose(true);
  }
  if (!config.enabled) {
    console.warn("AT:", messages.deliveryDisabled);
  }
  const { api, dispose, flush } = target;
  const {
    init: _init,
    registerExtension: _register,
    ...client
  } = config.enabled ? api : disabledApi();
  return {
    ...client,
    consent: choose,
    dispose,
    flush,
  };
};

/** Put the functions of at.js where pages expect them. */
export const exposeTarget = (
  host: TargetHost,
  isEnabled: boolean,
  api: TargetApi
) => {
  const adobe = host.adobe ?? {};
  const undo = [
    ...(host.adobe ? [] : [exposeGlobal(host, "adobe", adobe)]),
    exposeGlobal(adobe, "target", Object.assign(adobe.target ?? {}, api)),
    ...(["mboxCreate", "mboxDefine", "mboxUpdate"] as const).map((name) =>
      exposeGlobal(host, name, isEnabled ? outdatedMbox(`${name}()`) : ignore)
    ),
  ];
  return () => {
    for (const restore of undo.toReversed()) {
      restore();
    }
  };
};
export const hasTarget = (host: TargetHost) =>
  host.adobe?.target?.getOffer !== undefined;

const registry = installations<Window, AtjsControls>();
/** Answer the calls of a page that uses at.js through `adobe.target`. */
export const installAtjs = (
  options: AtjsOptions = {},
  host: TargetHost = window
): AtjsControls =>
  installOnce(registry, host, () => {
    if (hasTarget(host)) {
      console.warn("AT:", messages.alreadyInitialized);
      return {
        consent: ignore,
        dispose: exposeTarget(host, false, disabledApi()),
        flush: () => Promise.resolve(),
      };
    }
    const { config, consent, target } = start(
      options,
      host,
      host.targetGlobalSettings
    );
    const { api, flush } = target;
    const hide = exposeTarget(
      host,
      config.enabled,
      config.enabled ? api : disabledApi()
    );
    const choose = (granted: boolean) => {
      if (config.enabled || !granted) {
        target.consent(granted);
      }
    };
    if (!config.enabled) {
      console.warn("AT:", messages.deliveryDisabled);
    }
    if (consent) {
      choose(true);
    }
    return {
      consent: choose,
      dispose() {
        target.dispose();
        hide();
      },
      flush,
    };
  });
