import { later } from "@ownside/core/client";
import { watchSecrets } from "@ownside/core/forms";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, isText } from "@ownside/core/values";

import { createAddress } from "./address.js";
import type { AutocaptureScope } from "./autocapture.js";
import { startAutocapture } from "./autocapture.js";
import { watchCampaign } from "./campaign.js";
import type { AccountSettings } from "./config.js";
import { createConfig, isData } from "./config.js";
import { createConsentTiers } from "./consent-tiers.js";
import type { Context, Report } from "./context.js";
import { createDelivery } from "./deliver.js";
import { createObjectMetadata } from "./described-objects.js";
import { noteBuild, noteEvents, noteSeller } from "./event-notes.js";
import { watchEventProperties } from "./event-properties.js";
import type { Visit } from "./events.js";
import { createEventLog } from "./events.js";
import { startFrustration } from "./frustration.js";
import type { PendoPage } from "./guide-scripts.js";
import { createGuides } from "./guides.js";
import type { HelpProvider } from "./help-providers.js";
import { createHub } from "./hub.js";
import {
  changesAccount,
  cookielessVisitor,
  createIdentity,
  isIdentifier,
  joinsVisitor,
  placeholderVisitor,
} from "./identity.js";
import { createMetadata } from "./metadata.js";
import { watchPageEnd } from "./page-end.js";
import type { PageEvents } from "./page-events.js";
import { isPartner } from "./partner.js";
import { promoteMetadata } from "./promoted-metadata.js";
import { watchPrompts } from "./prompt-analytics.js";
import { watchSegmentFlags } from "./segment-flags.js";
import { observeShadowRoots } from "./selectors.js";
import { watchSessions } from "./session.js";
import type { PendoOptions, SettingRecord } from "./settings.js";
import { createSignedMetadata } from "./signed-metadata.js";
import { createStore, createTabStore } from "./store.js";
import { watchTabCopies } from "./tab-copies.js";
import type { Topics, TrackedEvent } from "./topics.js";
import { createTracer } from "./tracer.js";
import { createUnsentParcels } from "./unsent.js";

const usualDataHost = "https://app.pendo.io";
const withScheme = (host: string) =>
  host.includes("://") ? host : `https://${host}`;

export interface AgentOptions {
  account: AccountSettings;
  autocapture: AutocaptureScope;
  /** The settings that the page puts on `window.pendo`. */
  global?: (() => SettingRecord) | undefined;
  helpProviders?: HelpProvider[] | undefined;
  options: PendoOptions;
  /** What scripts of the page get as `pendo`. */
  page?: (() => PendoPage | undefined) | undefined;
  pageEvents: PageEvents;
  report: Report;
  signal: AbortSignal;
  visit: Visit;
}

/** Pendo marks properties that are not a record instead of dropping them. */
const asProperties = (value: Value): Fields =>
  // SAFETY: A list is sent as it is, and nothing reads its members before that.
  value instanceof Object ? (value as Fields) : { __err__: value };
const added = (value: Value) =>
  value === undefined ? undefined : asProperties(value);

const loadTime = () => {
  const [entry] = performance.getEntriesByType("navigation");
  return entry instanceof PerformanceNavigationTiming
    ? entry.loadEventStart - entry.fetchStart
    : -1;
};

/**
 * Set up Pendo for one visitor: identity, events, sessions and page loads. Listeners of
 * the page run from `start` on, so the page can reach the agent before that.
 */
export const createAgent = ({
  account,
  autocapture,
  global,
  helpProviders,
  options,
  page,
  pageEvents,
  report,
  signal,
  visit,
}: AgentOptions) => {
  const config = createConfig(account, global);
  config.setPage(options);
  const apiKey = config.text("publicAppId");
  if (!apiKey) {
    throw new TypeError("Expected a Pendo API key");
  }
  const cookieless = config.flag("doNotTrackGuides");
  if (cookieless) {
    config.setPage({
      disableCookies: true,
      excludeNonGuideAnalytics: true,
      visitor: { id: cookielessVisitor },
    });
    config.setPageField("account", undefined);
    config.setPageField("parentAccount", undefined);
  }
  const reportFailure = (failure: Error) =>
    report("A Pendo listener failed", failure);
  const hub = createHub<Topics>(reportFailure);
  const consent = createConsentTiers(() =>
    config.value("cookieConsentCollection")
  );
  // Tiers of the account alone restrict nothing, only those of the page do.
  const pageTiers = config.page().cookieConsentTiers;
  if (isData(pageTiers) && pageTiers) {
    consent.set(pageTiers);
  }
  const host = withScheme(config.text("dataHost") ?? usualDataHost);
  if (!/^https?:\/\//iu.test(host)) {
    throw new TypeError("Expected a data host with an http or https address");
  }
  const store = createStore({ apiKey, config, consent, signal });
  const tabStore = createTabStore(config, signal);
  const tracer = createTracer(tabStore, visit.frameId);
  const signed = createSignedMetadata(config);
  if (
    signed.accept({ jwt: options.jwt, signingKeyName: options.signingKeyName })
  ) {
    // The token says who the visitor is, so an identity from before does not count.
    config.setPageField("forceAnonymous", true);
  }
  const address = createAddress({ config, report, signal });
  address.configure(options.location ?? {});
  const identity = createIdentity({
    apiKey,
    config,
    consent,
    onChange: (change) => {
      hub.trigger("identify", change);
    },
    store,
  });
  const metadata = createMetadata({
    config,
    consent,
    identity,
    onChange: (change) => {
      hub.trigger("metadata", change);
    },
    signed,
  });
  const events = createEventLog({
    address,
    config,
    consent,
    hub,
    identity,
    queue: {
      apiKeys: [apiKey, ...config.list("additionalPublicAppIds").map(String)],
      deliver: createDelivery({ config, host: () => host }),
      isPartner: isPartner(config),
      postOnly: () => config.flag("sendEventsWithPostOnly"),
      signal,
      signed,
      unsent: config.flag("analytics.localStorageUnload")
        ? createUnsentParcels(store)
        : undefined,
    },
    tracer,
    visit,
  });
  const context: Context = {
    address,
    apiKey,
    config,
    consent,
    events,
    host,
    hub,
    identity,
    metadata,
    report,
    signal,
    signed,
    store,
    tabStore,
    tracer,
  };
  const sendsMetadata = !config.flag("blockWebSDKMetadata");
  hub.on("identify", (change) => {
    if (joinsVisitor(change) || changesAccount(change)) {
      const { wasCleared: _, ...props } = change;
      events.collect("identify", props);
      events.flushLater();
    }
  });
  hub.on("metadata", ({ hashChanged, options: described }) => {
    if (sendsMetadata && hashChanged) {
      events.collect("meta", described);
      events.flushLater();
    }
  });
  hub.on("identify", (change) => metadata.follow(change));
  if (
    config.flag("preferMutationObserver") &&
    config.flag("observeShadowRoots")
  ) {
    observeShadowRoots(signal);
  }
  watchSecrets(signal);
  watchTabCopies(context);
  const frustration = startFrustration(context);
  noteBuild(context);
  watchSessions({ config, hub, store });
  watchCampaign({ config, consent, hub, store });
  const { facts } = startAutocapture(context, autocapture, frustration);
  watchPageEnd(context);
  promoteMetadata(context);
  pageEvents.subscribe(options.events);
  pageEvents.connect(hub);
  noteEvents(context, pageEvents);
  noteSeller(context);
  const segmentFlags = watchSegmentFlags(context);
  /** What frames tell each other besides guides: consent, visitors and metadata. */
  const onPeer = (name: string, message: Fields = {}, isSameApp = false) => {
    const tiers = config.value("cookieConsentTiers");
    if (name === "joined") {
      if (tiers) {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        guides.frames.share("receiveCookieConsent", { tiers });
      }
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      shareIdentity(identity.visitor(), identity.account());
    } else if (name === "receiveGuideSeen") {
      // SAFETY: Frames send the event as they track it, and listeners only read it.
      hub.trigger("guideEvent", fieldsOf(message.guideSeen) as TrackedEvent);
    } else if (isSameApp && name === "receiveOptions" && message.options) {
      metadata.update(message.options, true);
    } else if (isSameApp && name === "receiveIdentity") {
      identity.identify(message.visitorId, message.accountId);
    } else if (
      isSameApp &&
      name === "receiveCookieConsent" &&
      JSON.stringify(message.tiers) !== JSON.stringify(tiers)
    ) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      applyConsent(message.tiers);
    }
  };
  const guides = createGuides({
    context,
    helpProviders,
    onPeer,
    page,
    pageEvents,
  });
  const sharesIdentity = () =>
    config.flag("frameIdentitySync") &&
    (!config.flag("frameIdentityTopDownOnly") || guides.frames.isLeader());
  const shareIdentity = (visitorId: Value, accountId: Value) => {
    if (sharesIdentity() && (visitorId || accountId)) {
      guides.frames.share("receiveIdentity", { accountId, visitorId });
    }
  };
  hub.on("metadata", ({ options: described, storeChanged }) => {
    if (storeChanged && sharesIdentity()) {
      guides.frames.share("receiveOptions", { options: described });
    }
  });
  hub.on("identify", ({ account_id: accountId, visitor_id: visitorId }) =>
    shareIdentity(visitorId, accountId)
  );
  watchEventProperties(context, guides.features);
  watchPrompts(context, guides.address);

  let lastLoad: string | undefined;
  const pageLoad = (custom?: Value) => {
    const next = isText(custom) ? custom : address.current();
    if (!next || next === lastLoad) {
      return;
    }
    lastLoad = next;
    const allowed = config.value("storage.allowKeys");
    const props: Fields = { load_time: loadTime() };
    if (window.parent !== window) {
      props.is_frame = true;
    }
    if (allowed !== "*") {
      props.allowed_storage_keys = Array.isArray(allowed) ? allowed : [allowed];
    }
    events.collect("load", props, { url: next });
    events.flushLater();
    hub.trigger("urlChanged", null);
  };
  if (!identity.persists()) {
    identity.forget("visitorId", "accountId", "oldVisitorId", "meta");
  }
  const identify = (visitor: Value, accountId?: Value) => {
    if (isFields(visitor)) {
      metadata.update(visitor);
    } else {
      identity.identify(visitor, accountId);
    }
  };
  const clearSession = (track = true) => identity.clear(track);
  const applyConsent = (tiers: Value, described?: Fields) => {
    const allowedBefore = consent.current()?.identity;
    config.setPageField("cookieConsentTiers", tiers);
    consent.set(tiers);
    events.keepAllowed();
    const state = consent.current();
    if (state && state.identity !== allowedBefore) {
      if (!state.identity) {
        clearSession(false);
      } else if (described && identity.persists()) {
        metadata.update(described);
      }
    }
    hub.trigger("consentChanged", { options: described ?? {}, state });
    return state;
  };
  const updateCookieConsent = (tiers: Value, described?: Fields) => {
    guides.frames.share("receiveCookieConsent", { tiers });
    return applyConsent(tiers, described);
  };
  const start = () => {
    metadata.update({
      account: fieldsOf(config.value("account")),
      parentAccount: fieldsOf(config.value("parentAccount")),
      visitor: fieldsOf(config.value("visitor")),
      ...(options.jwt &&
        options.signingKeyName && {
          jwt: options.jwt,
          signingKeyName: options.signingKeyName,
        }),
    });
    const { visitorId } = options;
    if (isIdentifier(visitorId) && visitorId !== placeholderVisitor) {
      identity.identify(visitorId);
    }
    address.watch(pageLoad);
    hub.trigger("ready", null);
    pageLoad();
    if (cookieless) {
      store.clearAll();
    }
  };
  return {
    ...context,
    clearSession,
    facts,
    flush: () => events.flush(),
    guides,
    identify,
    objectMetadata: createObjectMetadata(context),
    pageLoad,
    segmentFlags,
    start,
    /** Send what waits and tell every feature that the page is over. */
    stop() {
      hub.trigger("appHidden", null);
      hub.trigger("appUnloaded", null);
    },
    track(name: Value, props?: Value, eventProperties?: Value) {
      if (isText(name) && name) {
        events.collect("track", asProperties(props), {
          eventProperties: added(eventProperties),
          name,
        });
      }
    },
    /** Send events of an AI agent, such as a prompt or an answer to it. */
    trackAgent(type: Value, props?: Value, eventProperties?: Value) {
      if (isText(type) && type) {
        events.collect(type, asProperties(props), {
          agentic: true,
          eventProperties: added(eventProperties),
        });
      }
    },
    updateCookieConsent,
    updateOptions: (next: Value) => metadata.update(next),
  };
};
export type Agent = ReturnType<typeof createAgent>;

/** Wait until the page has loaded, as Pendo does before it starts. */
export const whenLoaded = (signal: AbortSignal, start: () => void) => {
  if (document.readyState === "complete") {
    start();
    return;
  }
  addEventListener("load", () => later(signal, 0, start), {
    once: true,
    signal,
  });
};
/** Wait until people can see the page. */
export const whenVisible = (signal: AbortSignal, start: () => void) => {
  if (document.visibilityState === "visible") {
    start();
    return;
  }
  const settled = new AbortController();
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") {
        settled.abort();
        start();
      }
    },
    { signal: AbortSignal.any([signal, settled.signal]) }
  );
};
