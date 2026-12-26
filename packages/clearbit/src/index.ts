import { isCallable } from "@ownside/core/callable";
import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import type { Fields } from "@ownside/core/values";

import { createAnalytics } from "./analytics.js";
import type {
  Argument,
  ClearbitAnalytics,
  ClearbitIntegration,
} from "./analytics.js";
import { startDataLayer } from "./data-layer.js";
import type { DataLayerEntries } from "./data-layer.js";
import { startForms } from "./forms.js";
import type { ClearbitForms, FormHandlers } from "./forms.js";
import { lookUpCompany } from "./reveal.js";
import type { DeliverySettings, InitializeOptions } from "./settings.js";

export type {
  ClearbitAnalytics,
  ClearbitIntegration,
  IntegrationConstructor,
} from "./analytics.js";
export type { DataLayerEntries } from "./data-layer.js";
export { ClearbitEvent } from "./event.js";
export type { ClearbitForms, FormHandlers } from "./forms.js";
export type { ClearbitIdentity, ClearbitUser } from "./identity.js";
export type {
  DeliverySettings,
  IdentityOptions,
  InitializeOptions,
  Settings,
} from "./settings.js";
export type { Fields as ClearbitFields } from "@ownside/core/values";

export interface ClearbitOptions {
  /** False sends, stores and deletes nothing until `consent` is called. Defaults to true. */
  consent?: boolean;
  /** Create `window.dataLayer` and add entries, as the account's Tag Manager destination does. */
  dataLayer?: DataLayerEntries | boolean;
  /** Where and how events are sent. */
  delivery?: Omit<DeliverySettings, "apiKey">;
  /** Create `window.ClearbitForms` for form libraries, with your own handlers. */
  forms?: FormHandlers | boolean;
  /** The second argument of `clearbit.initialize`. */
  initialize?: InitializeOptions;
  /** Local code for other tools that receive the same events. */
  integrations?: ClearbitIntegration[];
  /** Your publishable key. It starts with "pk_". */
  publishableKey: string;
  /** Look up the visitor's company. Pass a function to receive it. Defaults to true. */
  reveal?: boolean | ((company: Fields) => void);
  /** Defaults to https://reveal.clearbit.com/v1/companies/reveal. */
  revealUrl?: string;
  /** Provide the event client. Defaults to true. */
  tracking?: boolean;
}

const createCore = (
  {
    consent = true,
    dataLayer = false,
    delivery = {},
    forms = false,
    initialize = {},
    integrations = [],
    publishableKey,
    reveal = true,
    revealUrl = "https://reveal.clearbit.com/v1/companies/reveal",
    tracking = true,
  }: ClearbitOptions,
  noConflict: () => void
) => {
  if (!/^pk_[A-Za-z0-9]+$/u.test(publishableKey)) {
    throw new TypeError("Missing or invalid Clearbit publishable key");
  }
  const core = createAnalytics({
    delivery: { ...delivery, apiKey: publishableKey },
    initialize,
    integrations,
    noConflict,
  });
  const entries = () => {
    if (isCallable(dataLayer)) {
      return dataLayer();
    }
    return Array.isArray(dataLayer) ? dataLayer : [];
  };
  const gate = consentGate((signal) => {
    if (reveal) {
      lookUpCompany(
        signal,
        revealUrl,
        publishableKey,
        isCallable(reveal) ? reveal : undefined
      );
    }
    if (dataLayer) {
      startDataLayer(signal, entries);
      // The page's function can refuse consent.
      if (signal.aborted) {
        return;
      }
    }
    if (forms) {
      startForms(signal, forms === true ? {} : forms);
    }
    if (tracking) {
      core.begin(signal);
    }
  });
  const setConsent = (granted: boolean) => {
    if (!granted) {
      core.forget();
    }
    gate.consent(granted);
  };
  const { alias, group, identify, page, ready, track, trackForm, trackLink } =
    core.analytics;
  return {
    begin() {
      if (consent) {
        setConsent(true);
      }
    },
    client: {
      alias,
      /** The object that the installer assigns to `window.clearbit`. */
      analytics: core.analytics,
      /** False stops all work and deletes stored identifiers. */
      consent: setConsent,
      dispose: gate.dispose,
      /** Wait for requests in progress. */
      flush: core.settled,
      group,
      identify,
      page,
      ready,
      reset: core.analytics.reset,
      track,
      trackForm,
      trackLink,
      user: core.analytics.user,
    },
  };
};

/** Create a client that leaves `window.clearbit` alone. */
export const createClearbit = (options: ClearbitOptions) => {
  const { begin, client } = createCore(options, () => {
    // There is no global to give back.
  });
  begin();
  return client;
};
export type ClearbitClient = ReturnType<typeof createClearbit>;

/** A call that waits in `window.clearbit`: the name of a method and its arguments. */
export type QueuedCall = [string, ...Argument[]];
interface Host extends Window {
  ClearbitForms?: ClearbitForms;
  __clearbit_tagsjs?: boolean;
  clearbit?: ClearbitAnalytics | QueuedCall[] | undefined;
}
const registry = installations<Host, ClearbitClient>();

/** Run the calls that wait in `window.clearbit`, and replace it with the client. */
export const installClearbit = (options: ClearbitOptions) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.__clearbit_tagsjs) {
      throw new Error("Clearbit tags.js snippet included twice.");
    }
    const waiting = host.clearbit;
    // Another copy of the event client keeps its place.
    const isTaken = Boolean(waiting && "initialize" in waiting);
    const tracking = options.tracking !== false && !isTaken;
    const restore: (() => void)[] = [];
    const { begin, client } = createCore({ ...options, tracking }, () => {
      host.clearbit = waiting;
    });
    restore.push(exposeGlobal(host, "__clearbit_tagsjs", true));
    if (tracking) {
      restore.push(exposeGlobal(host, "clearbit", client.analytics));
    }
    begin();
    for (const call of tracking && Array.isArray(waiting)
      ? waiting.splice(0)
      : []) {
      try {
        client.analytics.push(call);
      } catch (error) {
        // Report it like any other mistake in the page, and go on with the next call.
        reportError(error);
      }
    }
    return {
      ...client,
      dispose() {
        client.dispose();
        for (const undo of restore) {
          undo();
        }
      },
    };
  });
};
