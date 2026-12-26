import { consentGate } from "@ownside/core/client";

import type { RudderAnalytics } from "./api.js";
import {
  parseAlias,
  parseGroup,
  parseIdentify,
  parsePage,
  parseTrack,
} from "./arguments.js";
import type { QueuedCall } from "./calls.js";
import { Core, pageLifecycleOf } from "./core.js";
import type { IntegrationAnalytics, IntegrationClass } from "./destinations.js";
import { forgetVisitor } from "./entries.js";
import { onPageLeave } from "./leave.js";
import { Logger } from "./logger.js";
import type { ConsentOptions, RudderStackLoadOptions } from "./options.js";
import { forgetQueues } from "./retry-queue.js";
import { parseOptions, parseStorage } from "./settings.js";
import { fieldsOf, isFlag, sanitize } from "./values.js";
import type { Argument, Value } from "./values.js";

export type LoadCall = [
  writeKey: string,
  dataPlaneUrl: string,
  options?: RudderStackLoadOptions | undefined,
];
export interface ClientSetup {
  consent: boolean;
  deviceIntegrations: Readonly<Record<string, IntegrationClass>>;
  /** Publish the page object and return how to undo it. */
  expose?: (analytics: RudderAnalytics) => () => void;
  load?: LoadCall | undefined;
  /** Calls that the page queued before the client existed. */
  queued?: QueuedCall[];
}
export interface RudderStackClient extends Omit<RudderAnalytics, "consent"> {
  /** Grant or withdraw consent, or pass a decision to RudderStack's features. */
  consent: (decision: boolean | ConsentOptions) => void;
  /** Stop everything and restore the page global. */
  dispose: () => void;
  /** Wait until the waiting events were sent. */
  flush: () => Promise<void>;
}

/** Calls that prepare the client. A new grant of consent repeats them. */
const setupNames = new Set([
  "addCustomIntegration",
  "clearCustomContext",
  "consent",
  "ready",
  "setCustomContext",
]);
const isSetup = ([name]: QueuedCall) => setupNames.has(name);
/** A repeated decision must not send its events a second time. */
const withoutEvents = (call: QueuedCall): QueuedCall =>
  call[0] === "consent"
    ? [
        "consent",
        {
          // SAFETY: The options of a decision are data.
          ...fieldsOf(sanitize(call[1] as Value)),
          sendPageEvent: false,
          trackConsent: false,
        },
      ]
    : call;
const consentFirst = (calls: readonly QueuedCall[]) => [
  ...calls.filter(([name]) => name === "consent"),
  ...calls.filter(([name]) => name !== "consent"),
];

const clean = (values: Argument[]): Argument[] =>
  // SAFETY: Functions stay as they are, and other values are data.
  values.map((value) => sanitize(value as Value));

const trackUnload = (
  core: Core,
  { autoTrack, useBeacon }: RudderStackLoadOptions,
  loadedAt: number,
  signal: AbortSignal
) => {
  const { events, hasPage, options } = pageLifecycleOf(
    sanitize({ ...autoTrack })
  );
  const name = "Page Unloaded";
  const isWanted =
    !Array.isArray(events) || events.length === 0 || events.includes(name);
  if (!hasPage || !isWanted) {
    return;
  }
  if (useBeacon !== true) {
    core.logger.warn(
      'RudderStackAnalytics:: Page Unloaded event can only be tracked when the Beacon transport is active. Please enable "useBeacon" load API option.'
    );
    return;
  }
  const report = (canReturn: boolean) => {
    if (!canReturn && core.isLoaded) {
      const now = Date.now();
      core.track(
        parseTrack(
          name,
          { timeOnPage: now - loadedAt },
          { ...options, originalTimestamp: new Date(now).toISOString() }
        )
      );
    }
  };
  onPageLeave(signal, report, true);
};

const forget = (account: LoadCall | undefined) => {
  if (!account) {
    forgetVisitor({});
    return;
  }
  const [writeKey, , given] = account;
  const quiet = new Logger();
  quiet.setMinLogLevel("NONE");
  const { sameSiteCookie, secureCookie, setCookieDomain, storage } =
    given ?? {};
  const options = parseOptions({
    sameSiteCookie,
    secureCookie,
    setCookieDomain,
    storage,
  });
  forgetVisitor(parseStorage(options, quiet).cookie);
  forgetQueues(writeKey);
};

/** The methods of the vendor on top of a core that consent can replace. */
export const createClient = ({
  consent: isGranted,
  deviceIntegrations,
  expose,
  load: initial,
  queued = [],
}: ClientSetup): RudderStackClient => {
  const pageViewId = crypto.randomUUID();
  const loadedAt = Date.now();
  const kept = queued
    .filter((call) => isSetup(call))
    .map((call) => withoutEvents(call));
  let account = initial;
  let core: Core | undefined;
  let controller = new AbortController();
  let isRefused = false;
  // Events that a snippet queued need consent at this moment.
  let waiting = isGranted ? queued : kept;

  const start = (target: Core, call: LoadCall) => {
    if (target.isStarted) {
      return;
    }
    const [writeKey, dataPlaneUrl, options = {}] = call;
    account = call;
    trackUnload(target, options, loadedAt, controller.signal);
    target.load({ dataPlaneUrl, options, pageViewId, writeKey });
  };
  /** Run a call that a later grant of consent repeats. */
  const prepare = (call: QueuedCall, run: (target: Core) => void) => {
    kept.push(withoutEvents(call));
    if (core) {
      run(core);
    }
  };

  const analytics: RudderAnalytics = {
    addCustomIntegration: (id, integration) =>
      prepare(["addCustomIntegration", id, integration], (target) =>
        target.addCustomIntegration(id, integration)
      ),
    alias: (...values) => core?.alias(parseAlias(...clean(values))),
    clearCustomContext: () =>
      prepare(["clearCustomContext"], (target) => target.clearCustomContext()),
    consent: (options) =>
      prepare(["consent", options], (target) =>
        target.consent(sanitize(options))
      ),
    endSession: () => core?.endSession(),
    getAnalyticsInstance: () => analytics,
    getAnonymousId: (options) => core?.getAnonymousId(options),
    getCustomContext: () => core?.getCustomContext() ?? {},
    getGroupId: () => core?.getGroupId() ?? "",
    getGroupTraits: () => core?.getGroupTraits() ?? {},
    getSessionId: () => core?.getSessionId() ?? null,
    getUserId: () => core?.getUserId() ?? "",
    getUserTraits: () => core?.getUserTraits() ?? {},
    group: (...values) => core?.group(parseGroup(...clean(values))),
    identify: (...values) => core?.identify(parseIdentify(...clean(values))),
    load(writeKey, dataPlaneUrl, options) {
      const call: LoadCall = [writeKey, dataPlaneUrl, options];
      if (core) {
        start(core, call);
      } else {
        account ??= call;
        if (isRefused) {
          // Only this call names the account whose events may still wait.
          forget(account);
        }
      }
    },
    page: (...values) => core?.page(parsePage(...clean(values))),
    ready: (listener) =>
      prepare(["ready", listener], (target) => target.ready(listener)),
    reset: (options) => core?.reset(options),
    setAnonymousId: (id, linker) => core?.setAnonymousId(id, linker),
    setAuthToken: (token) => core?.setAuthToken(token),
    setCustomContext: (context) =>
      prepare(["setCustomContext", context], (target) =>
        target.setCustomContext(context)
      ),
    setDefaultInstanceKey() {
      // One client serves every key.
    },
    startSession: (id) => core?.startSession(id),
    track: (...values) => core?.track(parseTrack(...clean(values))),
  };
  const integrationAnalytics: IntegrationAnalytics = {
    alias: analytics.alias,
    getAnonymousId: () => analytics.getAnonymousId(),
    getGroupId: analytics.getGroupId,
    getGroupTraits: analytics.getGroupTraits,
    getSessionId: analytics.getSessionId,
    getUserId: analytics.getUserId,
    getUserTraits: analytics.getUserTraits,
    group: analytics.group,
    identify: analytics.identify,
    page: analytics.page,
    track: analytics.track,
  };
  const hide = expose?.(analytics);

  const gate = consentGate((signal) => {
    controller = new AbortController();
    signal.addEventListener("abort", () => controller.abort(), { once: true });
    core = new Core({
      analytics: () => analytics,
      integrationAnalytics,
      integrationClasses: deviceIntegrations,
      queued: consentFirst(waiting),
      signal,
    });
    waiting = kept;
    if (account) {
      start(core, account);
    }
  });
  const stop = () => {
    core = undefined;
  };
  gate.consent(isGranted);

  return {
    ...analytics,
    consent(decision) {
      if (!isFlag(decision)) {
        analytics.consent(decision);
        return;
      }
      isRefused = !decision;
      gate.consent(decision);
      if (isRefused) {
        stop();
        forget(account);
      }
    },
    dispose() {
      gate.dispose();
      stop();
      hide?.();
    },
    async flush() {
      await core?.flush();
    },
  };
};
