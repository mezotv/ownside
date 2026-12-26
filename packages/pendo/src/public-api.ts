import { isCallable } from "@ownside/core/callable";
import type { Fields, Value } from "@ownside/core/values";
import { copyValue, isText } from "@ownside/core/values";

import type { Runner } from "./client.js";
import { createGuideApi } from "./guide-api.js";
import { isAnonymousId, placeholderVisitor } from "./identity.js";
import { createPageChecks } from "./page-checks.js";
import { createPageLog } from "./page-log.js";
import type {
  PendoOptions,
  Setting,
  SettingRecord,
  UrlTransform,
} from "./settings.js";
import { readText } from "./text-rules.js";
import { version } from "./version.js";

export interface PendoGlobal extends SettingRecord {
  _q?: Value[][];
}
/** Run the calls that the snippet kept. */
export const drainQueue = (target: PendoGlobal) => {
  for (const [name, ...values] of target._q?.splice(0) ?? []) {
    const method = isText(name) ? target[name] : undefined;
    if (isCallable(method)) {
      // SAFETY: Every public method accepts what the page passed to the snippet.
      (method as (...parts: Value[]) => void)(...values);
    }
  }
};
const createLocation = (runner: Runner) => {
  const named = {
    addTransforms: (transforms: UrlTransform[]) =>
      runner.run(({ address }) => address.addTransforms(transforms)),
    clearTransforms: () =>
      runner.run(({ address }) => address.clearTransforms()),
    getHref: () => runner.agent()?.address.current() ?? location.href,
    setUrl: (source: string | URL | (() => string | URL)) =>
      runner.run(({ address }) => address.setUrl(source)),
    useBrowserUrl: () => runner.run(({ address }) => address.useBrowserUrl()),
  };
  const byName = new Map(Object.entries(named));
  /** Pendo also takes the name of one of these functions as the first argument. */
  const call = (name: string, ...values: Value[]) => {
    const method = byName.get(name);
    // SAFETY: Each function checks what the page passes to it.
    return (method as ((...parts: Value[]) => Value) | undefined)?.(...values);
  };
  return Object.assign(call, named);
};
/** Pages can call parts that are not included, such as the old launcher. */
// oxlint-disable-next-line no-empty-function -- The original has the same functions without effect.
const absent = () => {};
export const createPublicApi = (target: PendoGlobal, runner: Runner) => {
  const identity = () => runner.agent()?.identity;
  const visitor = () => identity()?.visitor();
  const account = () => identity()?.account();
  const identify = (id: Value, accountId?: Value) =>
    runner.run((agent) => agent.identify(id, accountId));
  const log = createPageLog(() => runner.agent()?.store);
  const currentUrl = () => runner.agent()?.guides.address() ?? location.href;
  const api = {
    ...createGuideApi(runner.agent),
    ...createPageChecks(runner.agent),
    ...log,
    DEFAULT_VISITOR_ID: placeholderVisitor,
    VERSION: version,
    clearSession: () => runner.run((agent) => agent.clearSession()),
    disableDebugging: () => "debugging already disabled",
    /** The debugger is a tool of Pendo that this package does not have. */
    enableDebugging: absent,
    events: runner.pageEvents.api,
    flushEventCache: absent,
    flushNow: () => {
      void runner.flush();
    },
    frames: {
      setFrameVisibility: (visibility: "hidden" | "unknown" | "visible") => {
        runner.agent()?.guides.frames.setVisibility(visibility);
      },
    },
    getAccountId: account,
    getConfigValue: (name: string): Setting | undefined =>
      isText(name) ? runner.agent()?.config.setting(name) : undefined,
    getCurrentUrl: currentUrl,
    getNormalizedUrl: currentUrl,
    getSegmentFlag: (name: string) =>
      runner.agent()?.segmentFlags.read(name) ?? false,
    getSerializedMetadata: (): Fields =>
      copyValue(runner.agent()?.metadata.current() ?? {}),
    getText: (node: Node, limit?: number) => readText(node, { limit }),
    getURL: () => runner.agent()?.address.current() ?? location.href,
    getVersion: () => version,
    getVisitorId: visitor,
    get_account_id: account,
    get_visitor_id: visitor,
    hideLauncher: absent,
    identify,
    initialize(options?: PendoOptions) {
      runner.initialize(options);
      drainQueue(target);
    },
    isAnonymousVisitor: (id: Value = visitor()) => isAnonymousId(id),
    isDebuggingEnabled: (asFlag = false) => (asFlag ? false : "No"),
    isReady: () => runner.agent() !== undefined,
    isSendingEvents: () => runner.agent() !== undefined && !runner.isLocked(),
    location: createLocation(runner),
    objectMetadata: (id: string, type: string, metadata: Fields) =>
      runner.run((agent) => agent.objectMetadata(id, type, metadata)),
    pageLoad: (url?: string) => runner.run((agent) => agent.pageLoad(url)),
    set_account_id: (id: Value) => identify(visitor(), id),
    set_visitor_id: (id: Value) => identify(id),
    showLauncher: absent,
    startSendingEvents() {
      if (runner.isLocked()) {
        runner.unlock();
        return "Pendo Web SDK unlocked.  Events will be written.";
      }
    },
    stopSendingEvents() {
      runner.lock();
      return "Pendo Web SDK locked.  No more events will be written.";
    },
    teardown: () => runner.teardown(),
    toggleLauncher: absent,
    track: (name: Value, props?: Value, eventProperties?: Value) =>
      runner.run((agent) => agent.track(name, props, eventProperties)),
    trackAgent: (type: Value, props?: Value, eventProperties?: Value) =>
      runner.run((agent) => agent.trackAgent(type, props, eventProperties)),
    updateCookieConsent: (tiers: Value, options?: Fields) =>
      runner.updateCookieConsent(tiers, options),
    updateOptions: (options: Value) =>
      runner.run((agent) => agent.updateOptions(options)),
    url: {
      /** The address as Pendo reports it, with the parameters that the page allows. */
      externalizeURL: (address?: string, query?: string, allowed?: string[]) =>
        runner
          .agent()
          ?.address.externalize(
            address || undefined,
            query || undefined,
            allowed || undefined
          ) ??
        (address || location.href),
      get: () => runner.agent()?.address.current() ?? location.href,
    },
  };
  /** Values that change while the page is open. */
  const live = {
    accountId: account,
    apiKey: () => runner.agent()?.apiKey,
    guides: () => api.getActiveGuides({ channel: "*" }),
    lastGuideStepSeen: () => runner.agent()?.guides.state.last(),
    normalizedUrl: () => runner.agent()?.guides.matchedAddress(),
    segmentFlags: () => runner.agent()?.segmentFlags.names() ?? [],
    visitorId: visitor,
  };
  const previous = new Map(
    [...Object.keys(api), ...Object.keys(live)].map((name) => [
      name,
      target[name],
    ])
  );
  Object.assign(target, api);
  for (const [name, read] of Object.entries(live)) {
    Object.defineProperty(target, name, {
      configurable: true,
      enumerable: true,
      get: read,
    });
  }
  return () => {
    for (const [name, value] of previous) {
      Reflect.deleteProperty(target, name);
      if (value !== undefined) {
        target[name] = value;
      }
    }
  };
};
