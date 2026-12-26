import { quietly } from "@ownside/core/async";
import { randomId } from "@ownside/core/crypto";
import { fieldsOf, isFields, isPresent, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { trackClicks } from "./clicks.js";
import { computeDigests } from "./digests.js";
import type { Emitter } from "./emitter.js";
import { activity } from "./focus.js";
import { domainObserver } from "./form-fields.js";
import { trackForms } from "./forms.js";
import { heartbeat } from "./heartbeat.js";
import type { Heartbeat } from "./heartbeat.js";
import { organisationLookup } from "./organisation.js";
import { pageTracker } from "./pages.js";
import type { PageListener } from "./pages.js";
import { relayEvents } from "./relay.js";
import { failureReporter, healthCounter } from "./reporter.js";
import { sessionKeeper } from "./session.js";
import type { SessionKeeper } from "./session.js";
import {
  fetchSettings,
  isDomainAllowed,
  isPageAllowed,
  mergeSettings,
} from "./settings.js";
import type { Store } from "./store.js";
import { createTransport, version } from "./transport.js";
import { ownSource, visitorKeeper } from "./visitor.js";
import type { VisitorKeeper } from "./visitor.js";

const mostIdleBeats = 2;

export interface TrackerOptions {
  clicks: boolean;
  deviceDigests: boolean;
  emitter: Emitter;
  endpoint: string;
  formScope: Document | Element | undefined;
  ownSettings: Fields;
  partners: boolean;
  siteId: string;
  warn: (message: string) => void;
}
interface RecordOptions {
  id?: string;
  name?: string;
  organisation?: Fields;
  session?: Fields;
  timestamp?: string;
}

export const domainOf = (value: string) => {
  const text = value.trim().toLowerCase();
  const domain = text.includes("://")
    ? (URL.parse(text)?.hostname ?? "")
    : text;
  return domain.includes(".") && !/[\s@]/u.test(domain) ? domain : undefined;
};
const isSimple = (value: Value) => !isPresent(value) || Object(value) !== value;

/** Everything that runs while the visitor allows it. Aborting the signal ends all of it. */
export const startTracker = (
  signal: AbortSignal,
  initial: Store,
  options: TrackerOptions
) => {
  const { emitter, endpoint, partners, siteId, warn } = options;
  let settings = options.ownSettings;
  let hasSettings = false;
  let isCollecting = false;
  let lastFocus = 0;
  let idleBeats = 0;
  let resting: AbortController | undefined;

  /**
   * Whether the rules let an event about a page leave. As in the original, the
   * account's rules do not hold back the domains of email addresses.
   */
  const isAllowed = (url: string, type = "") =>
    isPageAllowed(options.ownSettings, url) &&
    (type === "observe" || isPageAllowed(settings, url));
  const failures = failureReporter();
  const health = healthCounter();
  const transport = createTransport(signal, {
    endpoint,
    failed: failures.report,
    finish() {
      failures.finish();
      health.finish();
    },
    isAllowed: ({ page, type }) =>
      isAllowed(textOf(fieldsOf(page).url) ?? "", textOf(type)),
    lost: health.count,
    siteId,
  });
  const pages = pageTracker(signal);
  const isOpen = (type?: string) =>
    isAllowed(textOf(pages.current().url) ?? "", type);
  /** An event names its own page anyway, so only other pages need the account's rules. */
  const isNamed = (url: string) =>
    isAllowed(url, url === textOf(pages.current().url) ? "observe" : "");
  const openSession = (store: Store): SessionKeeper =>
    sessionKeeper(signal, store, partners, isNamed);
  let session = openSession(initial);
  let visitor: VisitorKeeper = visitorKeeper(initial, partners);

  const announce = () => {
    if (!isCollecting && hasSettings && isOpen()) {
      isCollecting = true;
      emitter.emit("collecting", { page: pages.current() });
    }
  };
  /** Send an event as it is, without counting it as activity. */
  const send = (
    type: string,
    properties: Fields,
    { id, name = "", organisation, session: visit, timestamp }: RecordOptions
  ) => {
    if (signal.aborted || !isOpen(type)) {
      return;
    }
    const event: Fields = {
      id: id ?? randomId(),
      name,
      page: pages.current(),
      properties,
      session: visit,
      timestamp: timestamp ?? new Date().toISOString(),
      type,
      user: visitor.get(),
      ...(organisation && { organisation }),
    };
    emitter.emit(type, event);
    transport.add(event);
  };
  /** A new session needs a page view of its own before any other event. */
  const isNewSession = ({ id }: Fields) =>
    pages.sessionId !== undefined && pages.sessionId !== id;
  const record = (
    type: string,
    properties: Fields,
    details: RecordOptions = {}
  ) => {
    if (signal.aborted || !isOpen(type)) {
      return;
    }
    session.extend();
    if (isNewSession(session.get())) {
      pages.enter();
    }
    send(type, properties, { ...details, session: session.get() });
  };

  const rest = ({ pause, resume }: Pick<Heartbeat, "pause" | "resume">) => {
    pause();
    resting?.abort();
    resting = new AbortController();
    const until = AbortSignal.any([signal, resting.signal]);
    const wake = () => {
      if (document.visibilityState === "visible") {
        resting?.abort();
        idleBeats = 0;
        if (session.peek()) {
          resume();
        }
      }
    };
    for (const name of activity) {
      window.addEventListener(name, wake, { passive: true, signal: until });
    }
    document.addEventListener("visibilitychange", wake, { signal: until });
  };

  const beats = heartbeat(signal, (sequence) => {
    const focus = pages.focus();
    const isActive = focus > lastFocus;
    lastFocus = focus;
    idleBeats = isActive ? 0 : idleBeats + 1;
    if (isActive) {
      session.extend();
      if (isNewSession(session.get())) {
        pages.enter();
        return;
      }
    }
    const visit = isActive ? session.get() : session.peek();
    if (!visit) {
      beats.stop();
      return;
    }
    send(
      "heartbeat",
      {
        sequence,
        sessionEngagementTime: session.engagementTime(),
        totalFocusTimeOnPage: focus,
      },
      { session: visit }
    );
    if (idleBeats >= mostIdleBeats) {
      rest(beats);
    }
  });
  failures.connect((report) => record("sdk_error", report));
  health.connect((report) => record("sdk_health", report));
  const listener: PageListener = {
    limited: () => health.count("pageview_rate_limited"),
    report(view, stage) {
      const details = {
        id: String(view.pageViewId),
        timestamp: String(view.timestamp),
      };
      if (stage === "enter") {
        isCollecting = false;
        announce();
        session.extend();
        const visit = session.get();
        pages.sessionId = String(visit.id);
        send("pageview", view, { ...details, session: visit });
        lastFocus = 0;
        idleBeats = 0;
        resting?.abort();
        beats.start();
      } else {
        const id = pages.sessionId;
        session.extend();
        const visit = { ...session.get(), ...(id && { id }) };
        send("pageview", view, { ...details, session: visit });
      }
      emitter.emit("pageview", view);
    },
  };
  const organisation = organisationLookup(signal, {
    deviceId: visitor.deviceId,
    endpoint,
    failed: failures.report,
    isAllowed: () => isAllowed(location.href),
    siteId,
    warn,
  });
  const observe = domainObserver((snid) => record("observe", { snid }));

  const loadSettings = async () => {
    const { failure, settings: account } = await fetchSettings(
      signal,
      endpoint,
      siteId,
      failures.report
    );
    if (signal.aborted) {
      return;
    }
    if (failure) {
      health.count(failure);
    }
    if (account) {
      settings = mergeSettings(account, options.ownSettings);
    }
    if (!isDomainAllowed(settings)) {
      // The original prints this without its debug mode as well.
      console.warn(
        `[Claydar] Domain "${location.hostname}" is not in allowedDomains. Check your domain configuration.`
      );
    }
    hasSettings = true;
    announce();
  };
  const follow = (type: string, isSent: boolean) => (details: Fields) => {
    if (isSent) {
      record(type, details);
    }
    emitter.emit(type, details);
  };
  const track = (name: string, properties: Fields = {}, source = ownSource) =>
    record("track", { ...properties, $source: source }, { name });
  const reset = () => {
    visitor.forget();
    session.end();
  };
  const run = async () => {
    await loadSettings();
    if (signal.aborted) {
      return;
    }
    const { clickTracking, downloadTracking, formTracking } = fieldsOf(
      settings.features
    );
    if (options.formScope) {
      trackForms(signal, {
        abandoned: follow("form_abandon", Boolean(formTracking)),
        scope: options.formScope,
        started: (form) => emitter.emit("form_start", form),
        submitted: follow("form_submit", Boolean(formTracking)),
        value: observe,
      });
    }
    if (options.clicks && (clickTracking || downloadTracking)) {
      const report =
        (type: string, isSent: boolean) => (properties: Fields) => {
          if (isSent) {
            record(type, properties);
            emitter.emit(type, { properties });
          }
        };
      trackClicks(signal, {
        clicked: report("click", Boolean(clickTracking)),
        downloaded: report("download", Boolean(downloadTracking)),
        limited: () => health.count("click_rate_limited"),
      });
    }
    emitter.emit("initialized", { version });
    quietly(organisation.share(fieldsOf(settings.integrations).ga));
    if (partners) {
      relayEvents(signal, { email: observe, reset, track });
    }
  };

  return {
    begin() {
      if (options.deviceDigests) {
        computeDigests(signal);
      }
      pages.start(listener);
      quietly(run());
    },
    company(domain: string, traits: Fields = {}) {
      const name = domainOf(String(domain));
      if (!name) {
        warn(`company() needs a valid domain, not "${domain}"`);
        return;
      }
      const simple = Object.entries(traits).filter(([, value]) =>
        isSimple(value)
      );
      record(
        "company",
        {},
        { organisation: { domain: name, traits: Object.fromEntries(simple) } }
      );
    },
    failed: failures.report,
    flush: transport.flush,
    identify(email: string, traits: Fields = {}) {
      const known = { ...traits, $source: ownSource, email };
      visitor.addTraits(known);
      record("identify", { user: { ...visitor.get(), email, traits: known } });
      emitter.emit("identify", known);
    },
    lookup: organisation.lookup,
    observe,
    page: pages.manual,
    register(traits: Fields) {
      if (isFields(traits)) {
        visitor.addTraits(traits);
      }
    },
    reset,
    session: () => session.get(),
    get settings() {
      return settings;
    },
    settled: transport.settled,
    track,
    /** Continue with another store after the visitor's choice. */
    use(store: Store) {
      session.stop();
      session = openSession(store);
      visitor = visitorKeeper(store, partners);
    },
  };
};
export type Tracker = ReturnType<typeof startTracker>;
