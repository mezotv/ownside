import { isCallable } from "@ownside/core/callable";
import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import type { Fields } from "@ownside/core/values";

import { legacyMethods, pageMethods } from "./commands.js";
import type { Methods, PageFeatures } from "./commands.js";
import { FormManager } from "./forms/manager.js";
import type { FormsOptions } from "./forms/manager.js";
import { HubManager } from "./hub/manager.js";
import type { HubOptions } from "./hub/manager.js";
import { forgetHubVisitor } from "./hub/stored.js";
import { Access } from "./personal/access.js";
import type { MarketContext } from "./personal/market.js";
import type { TokenProvider } from "./personal/personalizer.js";
import { asQueue, createObject, onsiteNames, takeOver } from "./queues.js";
import type { Entry, LegacyEntry, PageObject, Queue } from "./queues.js";
import { RecommendationManager } from "./recommendations/manager.js";
import type { RecommendationsOptions } from "./recommendations/manager.js";
import { ReviewManager } from "./reviews/manager.js";
import type { ReviewsOptions } from "./reviews/manager.js";
import { whenShopAllows } from "./shopify.js";
import { Tracker } from "./tracker.js";
import type { TrackerOptions } from "./tracker.js";

export type { FormsOptions } from "./forms/manager.js";
export type { HubOptions } from "./hub/manager.js";
export type { MarketContext } from "./personal/market.js";
export type { TokenProvider } from "./personal/personalizer.js";
export type { RecommendationsOptions } from "./recommendations/manager.js";
export type { ReviewsOptions } from "./reviews/manager.js";
export type { ServerCookieOptions } from "./server-cookie.js";
export type { IdentifierSource } from "./sessions.js";
export type { IdentifyOptions, TrackOptions } from "./tracker.js";

export interface KlaviyoOptions extends TrackerOptions {
  companyId: string;
  /** Defaults to true. False waits for `consent(true)` and leaves stored data alone. */
  consent?: boolean;
  /** Pass true to show the Customer Hub of the account. */
  customerHub?: HubOptions | boolean;
  /** Pass false to track without the forms of the account. */
  forms?: FormsOptions | boolean;
  /** Pass true to fill the places of Klaviyo's product recommendations on the page. */
  recommendations?: RecommendationsOptions | boolean;
  /** Pass true to fill the places of Klaviyo Reviews on the page. */
  reviews?: ReviewsOptions | boolean;
}

/** A product for "recently viewed" content. Other members are stored as given. */
export interface ViewedItem extends Fields {
  Categories?: string[];
  ImageUrl?: string;
  ItemId: number | string;
  Metadata?: Fields;
  Title?: string;
  Url?: string;
}

const checkCompany = (company: string) => {
  if (!/^\w+$/u.test(company)) {
    throw new TypeError("Expected a Klaviyo public API key");
  }
};

const createForms = (
  tracker: Tracker,
  access: Access,
  signal: AbortSignal,
  { forms = true }: KlaviyoOptions
) =>
  forms === false
    ? undefined
    : new FormManager(tracker, access, signal, forms === true ? {} : forms);

const startBlocks = (
  tracker: Tracker,
  signal: AbortSignal,
  {
    customerHub = false,
    recommendations = false,
    reviews = false,
  }: KlaviyoOptions
) => {
  if (customerHub !== false) {
    const chosen = customerHub === true ? {} : customerHub;
    void new HubManager(tracker, signal, chosen).start();
  }
  if (recommendations !== false) {
    const chosen = recommendations === true ? {} : recommendations;
    void new RecommendationManager(tracker, signal, chosen).start();
  }
  if (reviews !== false) {
    new ReviewManager(tracker, signal, reviews === true ? {} : reviews).start();
  }
};

/** Track visitors and show the forms of a Klaviyo account. */
export const createKlaviyo = (options: KlaviyoOptions) => {
  checkCompany(options.companyId);
  const tracker = new Tracker(options);
  const access = new Access();
  let forms: FormManager | undefined;
  const gate = consentGate((signal) => {
    signal.addEventListener("abort", () => tracker.stop(), { once: true });
    tracker.start(() => {
      // A typed client has no page queue.
    });
    forms = createForms(tracker, access, signal, options);
    forms?.start();
    startBlocks(tracker, signal, options);
  });
  gate.consent(options.consent ?? true);
  return {
    /** Grant or refuse. A refusal also deletes the stored visitor. */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        tracker.forget();
        forgetHubVisitor();
      }
    },
    dispose: gate.dispose,
    flush: () => tracker.flush(),
    /** The given groups that the profile belongs to. */
    groups: (ids: readonly string[]) => tracker.groups(ids),
    /** Send profile fields and remember who visits. Use Klaviyo's names, such as $email. */
    identify(fields: Fields) {
      tracker.identify(fields);
    },
    isIdentified: () => tracker.active && tracker.identity.known,
    /** Show a form whose rules wait for your page. */
    openForm(formId: string) {
      forms?.request(formId);
    },
    /** Forget the visitor in this browser. */
    reset: () => tracker.reset(),
    /** Say where the visitor shops. */
    setMarketContext(context: MarketContext) {
      access.setMarket({ ...context });
    },
    /** Let forms show profile and event data. Your server signs the token. */
    setTokenProvider(provider: TokenProvider) {
      access.setProvider(provider);
    },
    /** Returns false when the visitor is unknown and the event has to wait. */
    track: (name: string, properties?: Fields) =>
      tracker.track(name, properties),
    trackViewedItem: (item: ViewedItem) => tracker.trackViewedItem(item),
  };
};

const settings = new Set(["account", "cookieDomain", "identify"]);
const learnNames = [
  "account",
  "cookieDomain",
  "identify",
  "track",
  "isIdentified",
];
/** Methods that both page APIs have. */
const shared = new Set([
  "account",
  "cookieDomain",
  "identify",
  "isIdentified",
  "track",
  "trackViewedItem",
]);
const isSetting = (entry: LegacyEntry) =>
  Array.isArray(entry) && settings.has(entry[0]);

type Host = Window & {
  _klOnsite?: Queue<Entry>;
  _learnq?: Queue<LegacyEntry>;
  klaviyo?: PageObject;
};

const installPage = (host: Host, options: KlaviyoOptions) => {
  checkCompany(options.companyId);
  const tracker = new Tracker({
    ...options,
    localOnly:
      options.localOnly ?? Boolean(document.head.dataset.klaviyoLocalTracking),
  });
  const known = legacyMethods(tracker);
  const legacy: Methods = known;
  const access = new Access();
  let forms: FormManager | undefined;
  const features: PageFeatures = {
    openForm: (formId) => forms?.request(formId),
    setMarket: (context) => access.setMarket(context),
    setTokenProvider: (provider) => access.setProvider(provider),
  };
  const methods: Methods = pageMethods(tracker, features, (name, ...args) =>
    known[name](...args)
  );
  const learn = asQueue(host._learnq);
  const onsite = asQueue(host._klOnsite);
  let early: Entry[] = [];
  const runLegacy = (entry: LegacyEntry) => {
    if (isCallable(entry)) {
      entry(legacy);
      return;
    }
    const [name, ...args] = entry;
    return legacy[name]?.(...args);
  };
  const runOnsite = (entry: Entry) => {
    const [name, ...args] = entry;
    const method = methods[name];
    if (!method) {
      console.error(`This queued call failed: ${entry.toString()}`);
      return;
    }
    return method(...args);
  };
  const queued: Methods = pageMethods(tracker, features, (name, ...args) =>
    learn.push([name, ...args])
  );
  const drain = () => {
    // Early calls join the older queue, which decides the order.
    for (const [name, ...args] of early.filter(([method]) =>
      shared.has(method)
    )) {
      queued[name]?.(...args);
    }
    const entries = learn.splice(0);
    // Klaviyo runs the settings first, starting with the newest.
    for (const entry of entries.filter(isSetting).toReversed()) {
      runLegacy(entry);
    }
    for (const entry of entries.filter((item) => !isSetting(item))) {
      runLegacy(entry);
    }
  };
  const restore: (() => void)[] = [
    exposeGlobal(host, "_learnq", learn),
    exposeGlobal(host, "_klOnsite", onsite),
  ];
  let isDisposed = false;
  let isListening = false;
  const listen = () => {
    if (isListening || isDisposed) {
      return;
    }
    isListening = true;
    restore.push(
      takeOver(learn, learnNames, legacy, runLegacy),
      takeOver(onsite, onsiteNames, methods, runOnsite)
    );
    for (const entry of early.filter(([method]) => !shared.has(method))) {
      runOnsite(entry);
    }
    early = [];
  };
  if (!host.klaviyo) {
    restore.push(exposeGlobal(host, "klaviyo", createObject(onsite)));
  }
  const gate = consentGate((signal) => {
    // The page can refuse in a queued callback, so this comes first.
    signal.addEventListener("abort", () => tracker.stop(), { once: true });
    whenShopAllows(signal, () => {
      forms = createForms(tracker, access, signal, options);
      tracker.start(() => {
        early = isListening ? [] : [...onsite];
        drain();
        listen();
      });
      if (!signal.aborted) {
        forms?.start();
        startBlocks(tracker, signal, options);
      }
    });
  });
  gate.consent(options.consent ?? true);
  return {
    /**
     * Grant or refuse. A refusal also deletes the stored visitor. Calls made
     * before the first grant wait in the page queues.
     */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        tracker.forget();
        forgetHubVisitor();
      }
    },
    dispose() {
      isDisposed = true;
      gate.dispose();
      for (const undo of restore.toReversed()) {
        undo();
      }
    },
    flush: () => tracker.flush(),
  };
};

export type KlaviyoInstallation = ReturnType<typeof installPage>;
const installations = createRegistry<Host, KlaviyoInstallation>();

/** Replace klaviyo.js for the klaviyo, _klOnsite and _learnq globals. */
export const installKlaviyo = (options: KlaviyoOptions) => {
  const host: Host = window;
  return installOnce(installations, host, () => installPage(host, options));
};
