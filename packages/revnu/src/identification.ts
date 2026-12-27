import { every } from "@ownside/core/client";
import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import {
  allowsPath,
  authorizes,
  hostNames,
  listsHost,
} from "./identification-rules.js";

/** The part of an RB2B client that identification uses. */
export interface VisitorClient {
  dispose: () => void;
  setConsent: (granted: boolean) => void;
}
/** The part of a Vector client that identification uses. */
export interface VectorClient {
  consent: (granted: boolean) => void;
  dispose: () => void;
  identify: (externalId: string) => Promise<void> | void;
}

export interface IdentificationOptions {
  /** Where Maverick's settings are read. Defaults to https://revnu.com. */
  configOrigin?: string;
  /** Your customer ID, from `data-identify`. Revnu can also send one with its first reply. */
  customerId?: string;
  /** Identify visitors with RB2B. */
  rb2b?: {
    /**
     * RB2B's account key for domains on which companies are identified too. Without it, the
     * other key is used there.
     */
    companyKey?: string;
    /** Call `createRb2b({ ...options, geography })` with a location source for RB2B's geofence. */
    create: (options: {
      accountKey: string;
      consent: boolean;
      options: Fields;
    }) => VisitorClient;
    /** RB2B's account key for all other domains. */
    peopleKey: string;
  };
  /** Your own session ID, which both services store with the visitor. */
  sessionId?: string;
  /** Pass `createVector` of `@ownside/vector`, or a function that adds options to it. */
  vector?: (options: {
    consent: boolean;
    partnerId: string;
    pixelId: string;
  }) => VectorClient;
}

/** The Vector pixel of all Maverick customers. */
const vectorPixelId = "d8377ca4-652d-48a1-8d14-b3653acf0a7e";
const answerLimit = 700;
const watchInterval = 1000;

const readConfig = async (
  origin: string,
  customerId: string,
  signal: AbortSignal
) => {
  try {
    const response = await fetch(
      `${origin}/pixel-config/${encodeURIComponent(customerId)}.json`,
      {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(answerLimit)]),
      }
    );
    return response.ok ? parseFields(await response.text()) : undefined;
  } catch {
    // Without settings nobody is identified.
  }
};

interface Run {
  config: Fields | undefined;
  customerId: string;
  resolved: boolean;
  waiting: string[];
}

/** Prepare the services that identify visitors. Pass the result to `revnu` or `installRevnu`. */
export const identification = (options: IdentificationOptions) => {
  const {
    configOrigin = "https://revnu.com",
    rb2b,
    sessionId,
    vector,
  } = options;
  const create = (accountKey: string, consent: boolean, more: Fields) =>
    rb2b?.create({ accountKey, consent, options: more });
  let companies: VisitorClient | undefined;
  let persons: VectorClient | undefined;
  let run: Run | undefined;

  const authorized = () =>
    run?.config !== undefined &&
    authorizes(run.config, run.customerId, hostNames(location.hostname));
  const trackingAllowed = (address = location.href) =>
    authorized() &&
    allowsPath(run?.config ?? {}, hostNames(location.hostname), address);
  const vendorAllowed = (name?: string) =>
    authorized() && (name !== "vector" || run?.config?.vectorEnabled === true);

  const identify = (externalId: string) => {
    if (!run) {
      return;
    }
    if (persons) {
      persons.identify(externalId);
    } else if (!run.resolved || vendorAllowed("vector")) {
      run.waiting.push(externalId);
    }
  };
  const launch = ({ config, customerId, waiting }: Run) => {
    if (vector && vendorAllowed("vector")) {
      persons = vector({
        consent: true,
        partnerId: `CUSTOMER#${customerId}${sessionId ? `|${sessionId}` : ""}`,
        pixelId: vectorPixelId,
      });
      for (const externalId of waiting.splice(0)) {
        persons.identify(externalId);
      }
    }
    if (rb2b) {
      const { companyKey, peopleKey } = rb2b;
      const isCompany = listsHost(
        config?.companyDomains,
        hostNames(location.hostname)
      );
      companies = create((isCompany && companyKey) || peopleKey, true, {
        customer_id: `customer-${customerId}`,
        ...(sessionId && { session_id: sessionId }),
      });
    }
  };

  const begin = async (current: Run, signal: AbortSignal) => {
    current.config = await readConfig(configOrigin, current.customerId, signal);
    if (signal.aborted) {
      return;
    }
    current.resolved = true;
    if (!authorized()) {
      current.waiting = [];
      return;
    }
    if (trackingAllowed()) {
      launch(current);
      return;
    }
    // The visitor may still reach a page that the account chose.
    const watch = new AbortController();
    const until = AbortSignal.any([signal, watch.signal]);
    const check = () => {
      if (trackingAllowed()) {
        watch.abort();
        launch(current);
      }
    };
    every(until, watchInterval, check);
    addEventListener("popstate", check, { signal: until });
  };
  const stop = () => {
    persons?.dispose();
    companies?.dispose();
    companies = undefined;
    persons = undefined;
    run = undefined;
  };

  return {
    customerId: options.customerId,
    /** Delete what the services stored on this or an earlier page. */
    forget() {
      // Only an explicit denial deletes. A denied start waits.
      const contacts = vector?.({
        consent: false,
        partnerId: "",
        pixelId: vectorPixelId,
      });
      contacts?.consent(false);
      contacts?.dispose();
      const visitors = rb2b && create(rb2b.peopleKey, false, {});
      visitors?.setConsent(false);
      visitors?.dispose();
    },
    /** Pass an email address or your own visitor ID to Vector. */
    identify,
    /**
     * Start for a customer until the signal aborts. Resolves when the settings have been
     * applied. A second call has no effect while the first one runs.
     */
    async start(customerId: string, signal: AbortSignal) {
      if (run) {
        return;
      }
      run = { config: undefined, customerId, resolved: false, waiting: [] };
      signal.addEventListener("abort", stop, { once: true });
      await begin(run, signal);
    },
    trackingAllowed,
    vendorAllowed,
  };
};
export type Identification = ReturnType<typeof identification>;
