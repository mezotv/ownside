import { isCallable } from "@ownside/core/callable";
import { later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { isLocalPage } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";
import { observeBasicVitals } from "@ownside/core/vitals";

import { isSkippedPage, maskPath, withoutQuery } from "./addresses.js";
import type { Choices } from "./choices.js";
import { createDelivery } from "./delivery.js";
import type { EventKind } from "./delivery.js";
import { createEngagement } from "./engagement.js";
import { describeException, observeErrors } from "./errors.js";
import {
  addReplayStatus,
  applyHook,
  copyEvent,
  currentPath,
  describeOrigin,
  describePage,
  prepareEvent,
} from "./events.js";
import type { PreparedKind } from "./events.js";
import { createIdentity } from "./identity/index.js";
import type { IdentitySource } from "./identity/source.js";
import { decorateLinks, observeOutgoing } from "./links.js";
import { observeNetwork } from "./network.js";
import { warn } from "./options.js";
import type { DatabuddyOptions, DisabledReason, EventHook } from "./options.js";
import {
  rejectPageIds,
  sessionParameter,
  visitorParameter,
} from "./page-ids.js";
import { isSamePage, observeNavigation, whenActivated } from "./pages.js";
import { hasOptedOut, signalsPrivacy } from "./permission.js";
import { createPixel } from "./pixel.js";
import { createProfiles } from "./profiles.js";
import type { IdentifyOptions } from "./profiles.js";
import type { Replay } from "./recorder/index.js";
import { createRequests } from "./requests.js";
import type { RequestSettings } from "./requests.js";
import { observeScroll } from "./scroll.js";
import { createVisitor, profileKey, readProfile } from "./visitor.js";
import { trackVitals } from "./vitals.js";

const activity = [
  "pointerdown",
  "pointermove",
  "keydown",
  "touchstart",
  "touchmove",
  "wheel",
];

interface AutomatedWindow extends Window {
  _phantom?: object;
  callPhantom?: object;
  selenium?: object;
  webdriver?: boolean;
}
export const isAutomated = () => {
  const host: AutomatedWindow = window;
  return Boolean(
    navigator.webdriver ||
    host.webdriver ||
    /\b(?:HeadlessChrome|PhantomJS)\b/iu.test(navigator.userAgent) ||
    host.callPhantom ||
    host._phantom ||
    host.selenium ||
    document.documentElement.getAttribute("webdriver") === "true"
  );
};

export interface TrackerOptions extends DatabuddyOptions {
  apiUrl: string;
  choices: Choices;
  /** Asked again before every event. */
  isDisabled: () => boolean;
  /** Shared by all trackers of this page. */
  page: { wasPermitted: boolean };
}

const toCount = (value: number | undefined, fallback: number) =>
  value !== undefined && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
const toPropertyName = (attribute: string) =>
  attribute
    .slice("data-".length)
    .replaceAll(/-(?<letter>.)/gu, (_match, letter: string) =>
      letter.toUpperCase()
    );

const describeRequests = (
  options: TrackerOptions,
  allowed: () => boolean
): RequestSettings => ({
  allowed,
  apiUrl: options.apiUrl,
  initialRetryDelay: toCount(options.initialRetryDelay, 500),
  maxRetries:
    options.enableRetries === false ? 0 : toCount(options.maxRetries, 3),
  query: {
    ...(options.usePixel && { client_id: options.clientId }),
    sdk_name: options.sdk || "web",
    sdk_version: options.sdkVersion || "2.0.0",
  },
});
const describeDelivery = (options: TrackerOptions) => ({
  apiUrl: options.apiUrl,
  batchSize: options.batchSize || 10,
  batchTimeout: options.batchTimeout ?? 5000,
  clientId: options.clientId,
  initialRetryDelay: options.initialRetryDelay ?? 500,
  retry: options.enableRetries !== false,
  unloads: !options.usePixel,
  warn,
});

/** Track one visitor until the signal aborts. */
export const createTracker = (signal: AbortSignal, options: TrackerOptions) => {
  const { apiUrl, choices, clientId, isDisabled, maskPatterns } = options;
  const trackHashChanges = options.trackHashChanges ?? false;
  const isBot = !options.ignoreBotDetection && isAutomated();
  const isLocal = isLocalPage(location);
  const routeListeners: (() => void)[] = [];
  const sessionListeners: ((isNewVisitor: boolean) => void)[] = [];
  const engagement = createEngagement({
    captureScope: options.captureScope,
    maskPatterns,
    // oxlint-disable-next-line no-use-before-define
    mayCapture: () => visitor.mayCapture(),
  });

  let globals: Fields = {};
  let hasLeft = false;
  let identity: IdentitySource | undefined;
  let identityRound: AbortController | undefined;
  let isActive = false;
  let lastAddress = "";
  let measureScroll: (() => void) | undefined;
  let network: ReturnType<typeof observeNetwork> | undefined;
  let pageCount = 0;
  let pendingCalls: (() => void)[] = [];
  /** A page view that waits until the provider has confirmed the user. */
  let pendingView: (() => void) | undefined;
  let provider = options.identifyFrom;
  let replay: Replay | undefined;

  const isUsable = () => !signal.aborted && !isDisabled();
  const isSkipped = (address?: string): boolean => {
    // oxlint-disable-next-line no-use-before-define
    const isAllowed = !signal.aborted && visitor.isAllowed() && !isDisabled();
    if (!isAllowed || isBot || isLocal) {
      return true;
    }
    const base = location.href;
    const url =
      address && URL.canParse(address, base)
        ? new URL(address, base)
        : location;
    return isSkippedPage(url, options);
  };

  const requestSettings = describeRequests(
    options,
    // oxlint-disable-next-line no-use-before-define
    () => !signal.aborted && visitor.isAllowed() && !isDisabled()
  );
  const requests = options.usePixel
    ? createPixel(requestSettings)
    : createRequests(requestSettings);
  const delivery = createDelivery(signal, {
    ...describeDelivery(options),
    blocked: isSkipped,
    requests,
  });

  const releaseView = () => {
    const release = pendingView;
    pendingView = undefined;
    release?.();
  };
  const stopIdentity = () => {
    identityRound?.abort();
    identityRound = undefined;
    identity = undefined;
    // oxlint-disable-next-line no-use-before-define
    profiles.resume();
  };
  const cancel = () => {
    // oxlint-disable-next-line no-use-before-define
    profiles.cancel();
    delivery.cancel();
  };
  const visitor = createVisitor(
    {
      choices,
      cleanUrl: options.cleanUrl,
      page: options.page,
      stripParams: options.stripParams ?? [],
      ...(options.consentCookie && { consentCookie: options.consentCookie }),
      ...(isCallable(options.consent) && { consent: options.consent }),
    },
    isUsable,
    {
      cancel,
      onForget() {
        // oxlint-disable-next-line no-use-before-define
        profiles.suspend();
        pendingView = undefined;
        stopIdentity();
        globals = {};
        pendingCalls = [];
        engagement.reset();
        network?.discard();
        replay?.suspend();
      },
      onResume() {
        replay?.arm();
        engagement.reset();
        pageCount = 0;
        lastAddress = "";
        hasLeft = false;
        if (isActive) {
          // oxlint-disable-next-line no-use-before-define
          later(signal, 0, () => screenView());
        }
      },
      onSession(isNewVisitor) {
        if (!isNewVisitor) {
          engagement.reset();
          pageCount = 0;
          lastAddress = "";
        }
        for (const listener of sessionListeners) {
          listener(isNewVisitor);
        }
        replay?.onSession(isNewVisitor);
        const { sessionId } = visitor;
        window.dispatchEvent(
          new CustomEvent("databuddy:session-change", {
            detail: { clientId, reset: isNewVisitor, sessionId },
          })
        );
      },
    }
  );
  const replaceVisitor = (isOtherTab = false) => {
    const isAnnounced =
      visitor.providerId !== undefined || provider !== undefined;
    globals = {};
    rejectPageIds(options.cleanUrl);
    if (!visitor.isForgotten && !isOtherTab) {
      choices.forget(new URLSearchParams(location.search));
    }
    engagement.reset();
    visitor.parameters = {};
    if (!pendingView) {
      pageCount = 0;
      lastAddress = "";
    }
    // oxlint-disable-next-line no-use-before-define
    profiles.clear(isOtherTab);
    visitor.replace(isOtherTab);
    // oxlint-disable-next-line no-use-before-define
    profiles.reset(isAnnounced);
  };
  const profiles = createProfiles({
    clientId,
    isSkipped,
    replaceVisitor,
    requests,
    resetPage() {
      globals = {};
    },
    visitor,
  });

  const prepare = (kind: PreparedKind, event: Fields, address?: string) =>
    isSkipped(address)
      ? undefined
      : prepareEvent(options, kind, event, {
          ...profiles.ids(),
          profileId: visitor.profileId,
        });
  const send = (kind: EventKind, event: Fields, address?: string) => {
    const prepared = prepare(kind, event, address);
    if (prepared) {
      delivery.enqueue(kind, prepared);
    }
  };
  const context = () => describePage(options, visitor.parameters);
  const maskedPath = (address = location.href) =>
    maskPath(new URL(address, location.href).pathname, maskPatterns);
  const describeView = (name: string, details: Fields) =>
    addReplayStatus(
      { eventId: randomId(), name, ...details },
      replay?.status()
    );

  const summarize = (now: number) => {
    const { interactionCount, maxScrollDepth, timeOnPage } =
      engagement.summary(now);
    return {
      interaction_count: interactionCount,
      page_count: pageCount,
      scroll_depth: maxScrollDepth,
      time_on_page: timeOnPage,
    };
  };
  const describeEngagement = (now: number, exitType: string, path: string) => ({
    ...engagement.summary(now),
    exitType,
    pageIndex: pageCount,
    path,
    timestamp: now,
  });
  /** Finish the page that a client-side navigation has left. */
  const leaveRoute = (address: string) => {
    identity?.beforeUse?.();
    const now = Date.now();
    const cleaned = withoutQuery(address);
    const url = cleaned ? new URL(cleaned) : undefined;
    if (!isSkipped(address)) {
      send(
        "page",
        describeView("page_exit", {
          ...context(),
          ...globals,
          path: url && describeOrigin(url, maskPatterns),
          timestamp: now,
          ...summarize(now),
        }),
        address
      );
    }
    const path = url ? maskPath(url.pathname, maskPatterns) : "";
    send("engagement", describeEngagement(now, "spa", path), address);
  };

  const identityHost = {
    confirm: profiles.confirm,
    identify: (id: string, traits: Fields) =>
      profiles.identify(id, traits, {}, true),
    isPaused: () => isSkipped(),
    profileId: () => visitor.profileId,
    warn,
  };
  /** Ask the sign-in provider. A promise means that the stored user is unconfirmed. */
  const checkIdentity = () => {
    if (identity) {
      identity.check();
      return;
    }
    if (!provider || isSkipped()) {
      return;
    }
    identityRound = new AbortController();
    identity = createIdentity(
      AbortSignal.any([signal, identityRound.signal]),
      identityHost,
      provider,
      options.getWorkOSUser
    );
    identity.check();
    return visitor.providerId ? identity.settled?.() : undefined;
  };
  const holdView = (details: Fields, confirmed: Promise<void>) => {
    const { anonymousId } = visitor;
    const captured = copyEvent({ ...context(), ...globals }) ?? {};
    const address = lastAddress;
    const timestamp = Date.now();
    const release = () => {
      const isSame = visitor.anonymousId === anonymousId;
      const isConfirmed =
        visitor.providerId && visitor.profileId === visitor.providerId;
      const groups = Object.entries(globals).filter(
        ([name]) => name.startsWith("group_") && !Object.hasOwn(captured, name)
      );
      send(
        "page",
        describeView("screen_view", {
          timestamp,
          ...(isSame ? captured : context()),
          ...(isSame && isConfirmed && Object.fromEntries(groups)),
          ...details,
        }),
        address
      );
    };
    pendingView = release;
    const wait = async () => {
      await confirmed;
      if (pendingView === release) {
        releaseView();
      }
    };
    wait();
  };
  const screenView = (properties: Fields = {}) => {
    if (!visitor.isAllowed()) {
      return;
    }
    visitor.readParameters();
    visitor.refresh();
    const { href } = location;
    if (lastAddress && isSamePage(lastAddress, href, trackHashChanges)) {
      return;
    }
    if (lastAddress) {
      releaseView();
      leaveRoute(lastAddress);
      for (const listener of routeListeners) {
        listener();
      }
    }
    const confirmed = checkIdentity();
    hasLeft = false;
    lastAddress = href;
    pageCount += 1;
    engagement.reset();
    const details = { page_count: pageCount, ...properties };
    if (isSkipped()) {
      return;
    }
    if (confirmed) {
      holdView(details, confirmed);
      return;
    }
    send(
      "page",
      describeView("screen_view", {
        timestamp: Date.now(),
        ...context(),
        ...globals,
        ...details,
      })
    );
  };

  const unload = () => {
    if (delivery.isBlocked()) {
      cancel();
      return;
    }
    const { href } = location;
    if (lastAddress && !isSamePage(lastAddress, href, trackHashChanges)) {
      screenView();
    }
    releaseView();
    delivery.unload(true);
    if (hasLeft) {
      return;
    }
    hasLeft = true;
    identity?.beforeUse?.();
    measureScroll?.();
    const now = Date.now();
    const engaged = prepare(
      "engagement",
      describeEngagement(now, "unload", maskedPath())
    );
    if (engaged) {
      delivery.sendLast("engagement", engaged);
    }
    const exit = prepare(
      "page",
      describeView("page_exit", {
        timestamp: now,
        ...context(),
        ...globals,
        ...summarize(now),
      })
    );
    if (exit) {
      delivery.sendLast("page", exit);
    }
  };
  const observeLifecycle = () => {
    if (provider) {
      window.addEventListener(
        "storage",
        ({ key, newValue }) => {
          const { providerId } = visitor;
          const hasChanged =
            (key === null || key === profileKey) &&
            newValue !== providerId &&
            readProfile()?.id !== providerId;
          if (providerId && hasChanged) {
            profiles.suspendOtherTab();
          }
        },
        { signal }
      );
    }
    for (const type of activity) {
      window.addEventListener(
        type,
        ({ isTrusted }) => {
          if (isTrusted) {
            visitor.refresh();
          }
        },
        { capture: true, passive: true, signal }
      );
    }
    window.addEventListener("beforeunload", unload, { signal });
    window.addEventListener("pagehide", unload, { signal });
    window.addEventListener(
      "pageshow",
      ({ persisted }) => {
        if (persisted) {
          hasLeft = false;
          visitor.refresh();
          for (const listener of routeListeners) {
            listener();
          }
          lastAddress = "";
          screenView({ navigation_type: "back_forward_cache" });
        }
      },
      { signal }
    );
    engagement.start(signal);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden" && !delivery.isBlocked()) {
          releaseView();
          delivery.unload(false);
        }
      },
      { signal }
    );
  };

  const whenActive = (call: () => void) => {
    if (signal.aborted) {
      return;
    }
    if (isActive) {
      call();
    } else if (visitor.isAllowed()) {
      pendingCalls.push(call);
    }
  };
  const track = (name: string, properties?: Fields) => {
    if (isSkipped()) {
      return;
    }
    identity?.beforeUse?.();
    const details = { ...visitor.parameters, ...globals, ...properties };
    visitor.refresh();
    send("event", {
      eventId: randomId(),
      name,
      path: currentPath(options),
      properties: details,
      source: "browser",
      timestamp: Date.now(),
      websiteId: clientId,
    });
  };
  const reportError = (details: Fields) =>
    whenActive(() => {
      if (!isBot && !isDisabled()) {
        engagement.countError();
        send("error", {
          eventId: randomId(),
          path: maskedPath(),
          timestamp: Date.now(),
          ...details,
        });
      }
    });
  const observeAttributes = () => {
    document.addEventListener(
      "click",
      ({ target }) => {
        const element =
          target instanceof Element ? target.closest("[data-track]") : null;
        const attributes = [...(element?.attributes ?? [])].filter(
          ({ name }) => name.startsWith("data-") && name !== "data-track"
        );
        const names = ["data-track"];
        const [name] = names.map((key) => element?.getAttribute(key));
        if (name) {
          track(
            name,
            Object.fromEntries(
              attributes.map((attribute) => [
                toPropertyName(attribute.name),
                attribute.value,
              ])
            )
          );
        }
      },
      { signal }
    );
  };

  const flush = async () => {
    releaseView();
    await delivery.flush();
  };
  const activate = () => {
    if (isActive) {
      return;
    }
    isActive = true;
    observeNavigation(signal, trackHashChanges, () => screenView());
    observeLifecycle();
    later(signal, 0, () => screenView());
    if (options.trackOutgoingLinks) {
      observeOutgoing(signal, (link) => {
        const event = prepare("outgoing_link", {
          eventId: randomId(),
          timestamp: Date.now(),
          type: "outgoing_link",
          ...link,
          ...context(),
        });
        if (event) {
          delivery.sendDirect("/", event);
        }
      });
    }
    if (options.linkDomains?.length) {
      decorateLinks(signal, options.linkDomains, () => {
        // oxlint-disable-next-line no-use-before-define
        const { anonId, sessionId } = trackingIds(true);
        return anonId && sessionId
          ? [
              [visitorParameter, anonId],
              [sessionParameter, sessionId],
            ]
          : undefined;
      });
    }
    if (options.trackAttributes) {
      observeAttributes();
    }
    measureScroll = observeScroll(signal, engagement, visitor.mayCapture);
    if (options.trackInteractions !== false) {
      engagement.observe(signal);
    }
  };
  const onRoute = (listener: () => void) => {
    routeListeners.push(listener);
  };
  const observePerformance = () => {
    if (options.trackWebVitals) {
      onRoute(() => delivery.flush(["web_vital"]));
      trackVitals(
        signal,
        (vital, address) => send("web_vital", vital, address),
        maskedPath,
        onRoute,
        options.measureVitals ?? observeBasicVitals
      );
    }
    if (options.trackNetwork) {
      onRoute(() => delivery.flush(["network"]));
      sessionListeners.push(() => delivery.flush(["network"]));
      network = observeNetwork(signal, {
        allowed: visitor.isAllowed,
        ignored: [apiUrl],
        maskedPath,
        onReset: (listener) => {
          sessionListeners.push(listener);
        },
        onRoute,
        send: (span, address) => send("network", span, address),
      });
    }
  };
  const trackingIds = (isUserActive = false) => {
    if (signal.aborted || !visitor.isAllowed() || isDisabled() || isBot) {
      return { anonId: null, sessionId: null };
    }
    visitor.refresh(isUserActive);
    const { anonymousId = null, sessionId = null } = profiles.ids();
    return { anonId: anonymousId, sessionId };
  };

  const announceLocal = () => {
    const key = `did_local_install_ping:${clientId}`;
    const isNews = readStorage("sessionStorage", key) === null;
    if (isNews && writeStorage("sessionStorage", key, "1")) {
      requests.post("/install-ping", {}, { client_id: clientId });
    }
    console.info("[Databuddy] Visits from this local address aren't sent.");
  };

  signal.addEventListener("abort", () => {
    cancel();
    pendingView = undefined;
    pendingCalls = [];
    identityRound?.abort();
    identity = undefined;
  });
  if (visitor.isAllowed()) {
    if (isLocal && !isBot) {
      announceLocal();
    }
    visitor.load();
  }
  observePerformance();
  if (isCallable(options.replay) && !isLocal) {
    replay = options.replay(signal, {
      apiUrl,
      ids: profiles.ids,
      isAllowed: visitor.isAllowed,
      isBot,
      isDisabled,
      options,
      refresh: visitor.refresh,
    });
  } else if (options.replay && !isCallable(options.replay)) {
    warn(
      "Pass replay() from @ownside/databuddy/replay instead of a boolean or object."
    );
  }
  if (options.trackErrors) {
    observeErrors(signal, reportError);
  }
  let isPrerendered = true;
  whenActivated(signal, () => {
    activate();
    if (isPrerendered) {
      return;
    }
    for (const call of pendingCalls.splice(0)) {
      call();
    }
    flush();
  });
  isPrerendered = false;

  return {
    captureException(thrown: Error | Value) {
      whenActive(() => reportError(describeException(thrown)));
    },
    clear() {
      whenActive(() => {
        stopIdentity();
        pendingView = undefined;
        cancel();
        replaceVisitor();
      });
    },
    clearProfile() {
      whenActive(() => {
        stopIdentity();
        profiles.clear();
        releaseView();
      });
    },
    disabledReason(): DisabledReason {
      if (!visitor.isAllowed()) {
        if (hasOptedOut()) {
          return signalsPrivacy() ? "gpc" : "opt_out";
        }
        return "consent";
      }
      if (signal.aborted) {
        return "stopped";
      }
      if (isDisabled()) {
        return "config";
      }
      if (isBot) {
        return "bot";
      }
      return isLocal ? "localhost" : null;
    },
    flush,
    forget(isReported = true) {
      visitor.forget(new URLSearchParams(location.search), isReported);
    },
    /** Forget the visitor. The next event starts with a new one. */
    forgetVisitor() {
      visitor.forget();
    },
    getProfileId() {
      identity?.beforeUse?.();
      return visitor.isAllowed() ? visitor.profileId : null;
    },
    getTrackingIds(isUserActive = false) {
      identity?.beforeUse?.();
      return trackingIds(isUserActive);
    },
    identify(id: string, traits?: Fields, settings?: IdentifyOptions) {
      whenActive(() => profiles.identify(id, traits, settings));
    },
    recheckQueued(hook: EventHook) {
      delivery.update((kind, event) => applyHook(hook, kind, event));
    },
    refreshIdentity() {
      whenActive(() => identity?.check());
    },
    screenView(properties?: Fields) {
      whenActive(() => screenView(properties));
    },
    setGlobalProperties(properties: Fields) {
      whenActive(() => {
        if (visitor.isAllowed()) {
          globals = { ...globals, ...properties };
        }
      });
    },
    setGroupTraits(type: string, key: string, traits: Fields) {
      whenActive(() => profiles.setGroupTraits(type, key, traits));
    },
    setTraits(traits: Fields) {
      whenActive(() => {
        identity?.beforeUse?.();
        profiles.setTraits(traits);
      });
    },
    stopIdentity() {
      stopIdentity();
      if (visitor.providerId && visitor.isAllowed()) {
        profiles.confirm(null);
      }
      provider = undefined;
      releaseView();
    },
    stopReplay() {
      replay?.stop();
    },
    track(name: string, properties?: Fields) {
      whenActive(() => track(name, properties));
    },
    /** Hand over what waits, as if the page closed. */
    unload() {
      if (isActive) {
        network?.release();
        releaseView();
        delivery.unload(true);
      }
    },
  };
};
export type Tracker = ReturnType<typeof createTracker>;
