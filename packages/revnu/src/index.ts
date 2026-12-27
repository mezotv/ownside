import {
  consentGate,
  exposeGlobal,
  installOnce,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { closestLink, observeRoutes } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import {
  attributionKey,
  captureAttribution,
  describeAttribution,
  isCurrent,
} from "./attribution.js";
import type { Identification } from "./identification.js";
import { cleanUrl } from "./privacy.js";
import { createId, day, forget, recall, remember } from "./state.js";

export { identification } from "./identification.js";
export type {
  Identification,
  IdentificationOptions,
  VectorClient,
  VisitorClient,
} from "./identification.js";

const eventTypes = [
  "checkout_started",
  "cta_clicked",
  "form_submitted",
  "page_seen",
  "success_page",
  "tag_loaded",
] as const;
export type RevnuEvent = (typeof eventTypes)[number];

const consentStates = ["denied", "granted", "pending"] as const;
/** While consent is pending, Revnu keeps its state in memory only and sends nothing. */
export type RevnuConsent = (typeof consentStates)[number];

const choiceStates = ["denied", "granted", "unknown"] as const;
export type GoogleChoice = (typeof choiceStates)[number];
export interface GoogleConsent {
  adPersonalization: GoogleChoice;
  adUserData: GoogleChoice;
}

export interface RevnuOptions {
  /** How long a campaign is remembered, from 1 to 90 days. Defaults to 30. */
  attributionDays?: number;
  /** Which campaign to remember. Defaults to the first. */
  attributionPolicy?: "first_touch" | "last_touch";
  /**
   * Defaults to true. Pass false or "pending" until the visitor answers. "denied" is a
   * refusal and erases what earlier visits stored.
   */
  consent?: boolean | RevnuConsent;
  /** The complete collector address. */
  endpoint?: string;
  /** Identify visitors with RB2B and Vector, as Revnu's own script can. Off by default. */
  identification?: Identification;
  /** Called once when Revnu asks the page to identify visitors. */
  onIdentify?: (customerId: string) => void;
  /** The public site key, which starts with rk_. */
  siteKey: string;
}

export interface RevnuContext {
  anonymousId: string | undefined;
  attribution: Fields;
  consentState: RevnuConsent;
  googleAdPersonalization: GoogleChoice;
  googleAdUserData: GoogleChoice;
  sessionId: string | undefined;
  siteKey: string;
}

interface Visit {
  anonymousId: string;
  /** The campaign that conversions are credited to. */
  kept: Fields;
  sessionId: string;
  /** The campaign that led to this page. */
  touch: Fields;
}
interface Hosted extends Document {
  prerendering?: boolean;
}
interface PrivateNavigator extends Navigator {
  globalPrivacyControl?: boolean;
}

const defaultEndpoint = "https://revnu.com/api/measurement/collect";
const visitorKey = "revnu_aid";
const sessionKey = "revnu_sid";
const visitorDays = 365;
const keepaliveLimit = 60_000;

const isOneOf = <Item extends string>(
  list: readonly Item[],
  value: string
): value is Item => list.some((item) => item === value);

const eraseState = () => {
  forget(visitorKey);
  forget(attributionKey);
  writeStorage("sessionStorage", sessionKey, null);
};

const saveIds = ({ anonymousId, sessionId }: Visit) => {
  remember(visitorKey, anonymousId, visitorDays * day);
  writeStorage("sessionStorage", sessionKey, sessionId);
};

/** Let Stripe's payment links report the visitor back to Revnu. */
const labelPaymentLink = (event: Event, visitor: string) => {
  const link = closestLink(event.target);
  if (link?.protocol !== "https:" || link.hostname !== "buy.stripe.com") {
    return false;
  }
  const url = new URL(link.href);
  if (!url.searchParams.has("client_reference_id")) {
    url.searchParams.set("client_reference_id", visitor);
    link.href = url.href;
  }
  return true;
};

const createClient = (options: RevnuOptions) => {
  const { endpoint = defaultEndpoint, siteKey } = options;
  if (!siteKey) {
    throw new TypeError("Expected a Revnu site key");
  }
  const { attributionDays: days = 30 } = options;
  const policy = {
    days: Number.isFinite(days) ? Math.min(90, Math.max(1, days)) : 30,
    lastTouch: options.attributionPolicy === "last_touch",
  };
  const work = pendingWork();
  let consentState: RevnuConsent = "pending";
  let current: AbortSignal | undefined;
  let google: GoogleConsent = {
    adPersonalization: "unknown",
    adUserData: "unknown",
  };
  let identified = false;
  /** The address at which a granted visit was put on hold. */
  let pausedAt: string | undefined;
  let visit: Visit | undefined;

  const identify = (customerId: string | undefined, signal: AbortSignal) => {
    const { globalPrivacyControl }: PrivateNavigator = navigator;
    if (globalPrivacyControl || !customerId || !/^\d+$/u.test(customerId)) {
      return;
    }
    if (options.identification) {
      work.track(options.identification.start(customerId, signal));
    }
    if (!identified) {
      identified = true;
      options.onIdentify?.(customerId);
    }
  };
  const post = async (signal: AbortSignal, type: RevnuEvent, body: string) => {
    try {
      const response = await fetch(endpoint, {
        body,
        credentials: "omit",
        headers: { "content-type": "text/plain;charset=UTF-8" },
        keepalive: new Blob([body]).size < keepaliveLimit,
        method: "POST",
        mode: "cors",
        priority: "low",
        signal,
      });
      if (type === "tag_loaded") {
        const reply = parseFields(await response.text());
        if (!signal.aborted) {
          identify(textOf(reply?.identify), signal);
        }
      }
    } catch {
      // Revnu does not retry requests.
    }
  };

  const send = (type: RevnuEvent) => {
    if (!current || !visit) {
      return false;
    }
    const { anonymousId, sessionId, touch } = visit;
    const body = JSON.stringify({
      trafficClass: "direct",
      ...describeAttribution(touch),
      anonymousId,
      consentState,
      currentUrl: cleanUrl(location.href),
      eventId: createId("re_"),
      eventType: type,
      googleAdPersonalization: google.adPersonalization,
      googleAdUserData: google.adUserData,
      happenedAt: Date.now(),
      referrer: cleanUrl(document.referrer),
      sessionId,
      siteKey,
    });
    work.track(post(current, type, body));
    return true;
  };

  /** Continue a visit that was on hold, or start one. */
  const openVisit = (): Visit => {
    if (!visit || pausedAt === undefined) {
      const opened = {
        anonymousId: recall(visitorKey, "cookie") || createId("ra_"),
        sessionId: readStorage("sessionStorage", sessionKey) || createId("rs_"),
        ...captureAttribution(policy),
      };
      saveIds(opened);
      return opened;
    }
    saveIds(visit);
    let { kept, touch } = visit;
    if (isCurrent(kept)) {
      const remaining = Math.ceil((Number(kept.expiresAt) - Date.now()) / 1000);
      remember(attributionKey, JSON.stringify(kept), remaining);
    } else {
      kept = {};
      touch = {};
    }
    return {
      ...visit,
      ...(pausedAt === location.href
        ? { kept, touch }
        : captureAttribution(policy)),
    };
  };

  const observe = (signal: AbortSignal) => {
    let { pathname } = location;
    observeRoutes(signal, ["push", "replace", "pop"], () => {
      if (location.pathname !== pathname) {
        ({ pathname } = location);
        send("page_seen");
      }
    });
    document.addEventListener(
      "click",
      (event) => {
        if (visit && labelPaymentLink(event, visit.anonymousId)) {
          send("checkout_started");
        }
      },
      { capture: true, signal }
    );
  };

  const gate = consentGate((signal) => {
    const begin = () => {
      visit = openVisit();
      pausedAt = undefined;
      current = signal;
      send("tag_loaded");
      send("page_seen");
      observe(signal);
      identify(options.identification?.customerId, signal);
    };
    signal.addEventListener("abort", () => {
      current = undefined;
    });
    const page: Hosted = document;
    if (page.prerendering) {
      page.addEventListener("prerenderingchange", begin, {
        once: true,
        signal,
      });
    } else {
      begin();
    }
  });

  const setConsent = (next: RevnuConsent) => {
    const previous = consentState;
    consentState = next;
    gate.consent(next === "granted");
    if (next === "denied" || (next === "pending" && previous === "granted")) {
      eraseState();
      options.identification?.forget();
    }
    if (next === "pending" && previous === "granted") {
      pausedAt = location.href;
    } else if (next === "denied" || (next === "pending" && !pausedAt)) {
      pausedAt = undefined;
      visit = undefined;
    }
  };

  return {
    get anonymousId() {
      return visit?.anonymousId;
    },
    /** Denial erases the visitor. "pending" keeps the visit in memory until the visitor decides. */
    consent(next: boolean | RevnuConsent) {
      const state = next === true ? "granted" : next || "denied";
      if (!isOneOf(consentStates, state)) {
        return false;
      }
      setConsent(state);
      return true;
    },
    dispose: gate.dispose,
    /** Wait for requests in progress. */
    flush: work.settled,
    getContext: (): RevnuContext => ({
      anonymousId: visit?.anonymousId,
      attribution: describeAttribution(visit?.kept ?? {}),
      consentState,
      googleAdPersonalization: google.adPersonalization,
      googleAdUserData: google.adUserData,
      sessionId: visit?.sessionId,
      siteKey,
    }),
    /** Pass on the visitor's choices for Google Ads. They apply to later events. */
    googleConsent(choices: GoogleConsent | undefined) {
      if (
        !choices ||
        !isOneOf(choiceStates, choices.adUserData) ||
        !isOneOf(choiceStates, choices.adPersonalization)
      ) {
        return false;
      }
      const { adPersonalization, adUserData } = choices;
      google = { adPersonalization, adUserData };
      return true;
    },
    siteKey,
    /** Report one of Revnu's events. Returns false if it was not sent. */
    track: (type: RevnuEvent) => isOneOf(eventTypes, type) && send(type),
  };
};
export type RevnuClient = ReturnType<typeof createClient>;

/** False at the start means that the visitor has not answered yet, as "pending" does. */
const start = (client: RevnuClient, { consent = true }: RevnuOptions) =>
  client.consent(consent === false ? "pending" : consent);

/** Start Revnu without adding anything to the page's globals. */
export const createRevnu = (options: RevnuOptions): RevnuClient => {
  const client = createClient(options);
  start(client, options);
  return client;
};

interface PageApi extends Pick<
  RevnuClient,
  | "anonymousId"
  | "consent"
  | "getContext"
  | "googleConsent"
  | "siteKey"
  | "track"
> {
  confirm: () => Promise<boolean>;
}
type MaverickApi = Pick<
  Identification,
  "identify" | "trackingAllowed" | "vendorAllowed"
> & { initialized: true };
interface Host extends Window {
  __revnuLoaded?: boolean;
  maverick?: MaverickApi;
  revnu?: PageApi;
}
const registry = createRegistry<Host, RevnuClient>();

/** Expose window.revnu for existing page code. */
export const installRevnu = (options: RevnuOptions) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.__revnuLoaded) {
      throw new Error("Revnu is already installed");
    }
    const client = createClient(options);
    const { consent, getContext, googleConsent, siteKey, track } = client;
    const restore = [
      exposeGlobal(host, "__revnuLoaded", true),
      exposeGlobal(host, "revnu", {
        get anonymousId() {
          return client.anonymousId;
        },
        // Revnu's script keeps this method, but it always answers false.
        confirm: () => Promise.resolve(false),
        consent,
        getContext,
        googleConsent,
        siteKey,
        track,
      }),
    ];
    if (options.identification) {
      const { identify, trackingAllowed, vendorAllowed } =
        options.identification;
      restore.push(
        exposeGlobal(host, "maverick", {
          identify,
          initialized: true,
          trackingAllowed,
          vendorAllowed,
        })
      );
    }
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      for (const undo of restore) {
        undo();
      }
    };
    start(client, options);
    return client;
  });
};
