import { isCallable } from "@ownside/core/callable";
import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import type { observeVitals } from "@ownside/core/vitals";

import { createApi } from "./api.js";
import type { SentryApi } from "./api.js";
import { browserTracingIntegration } from "./browser-tracing.js";
import type { BrowserTracingOptions } from "./browser-tracing.js";
import type { FeedbackOptions } from "./feedback-options.js";
import { feedbackIntegration } from "./feedback-ui.js";
import type { InitOptions, Integration } from "./options.js";
import { tracingEnabled } from "./options.js";
import { anonymousCollection, withholdUser } from "./personal-data.js";
import type { ReplayOptions } from "./replay-options.js";
import { replayIntegration } from "./replay.js";
import { Runtime } from "./runtime.js";

export interface SentryOptions extends InitOptions {
  /** Send nothing and leave the page alone until consent is true. Defaults to true. */
  consent?: boolean;
  /** Allow user details, cookies, headers, bodies and query strings. Defaults to true. */
  personalData?: boolean;
  /** Trace page loads and requests. Defaults to true when a trace sample rate is set. */
  tracing?: boolean | BrowserTracingOptions;
  /** Record replays. Defaults to true when a replay sample rate is set. */
  replay?: boolean | ReplayOptions;
  /** Let visitors report problems. Defaults to false. */
  feedback?: boolean | FeedbackOptions;
  /** Allow replays, which copy the page the visitor sees. Defaults to true. */
  recordReplay?: boolean;
}

export interface SentryClient {
  /** Every function of the `Sentry` global, for this client only. */
  readonly sentry: SentryApi;
  /** Start or stop everything. Withdrawal discards what was not sent yet. */
  consent: (granted: boolean) => void;
  /** Allow or withhold data that can identify the visitor. This restarts the client. */
  allowPersonalData: (granted: boolean) => void;
  /** Allow or stop replays without touching error monitoring. This restarts the client. */
  recordReplay: (granted: boolean) => void;
  flush: (timeout?: number) => Promise<boolean>;
  dispose: () => void;
}

interface Permissions {
  personalData: boolean;
  recordReplay: boolean;
}
const wantsReplay = ({
  replaysOnErrorSampleRate: error,
  replaysSessionSampleRate: session,
}: InitOptions) => error !== undefined || session !== undefined;

const addIntegrations = (
  { integrations }: InitOptions,
  defaults: Integration[]
) =>
  isCallable(integrations)
    ? [integrations(defaults)].flat()
    : [...defaults, ...(integrations ?? [])];

/** Turn the options of this package into the options of Sentry.init. */
const toInitOptions = ({
  consent: _consent,
  feedback,
  personalData: _personalData,
  recordReplay: _recordReplay,
  replay,
  tracing,
  ...options
}: SentryOptions): InitOptions => {
  const extra: Integration[] = [];
  if (tracing ?? tracingEnabled(options)) {
    extra.push(
      browserTracingIntegration(tracing === true ? {} : tracing || {})
    );
  }
  if (replay ?? wantsReplay(options)) {
    extra.push(replayIntegration(replay === true ? {} : replay || {}));
  }
  if (feedback) {
    extra.push(feedbackIntegration(feedback === true ? {} : feedback));
  }
  return {
    ...options,
    integrations: (defaults) => {
      const chosen = addIntegrations(options, defaults);
      const present = new Set(chosen.map(({ name }) => name));
      return [...chosen, ...extra.filter(({ name }) => !present.has(name))];
    },
  };
};
/** Apply what the visitor allowed, also when the page itself calls Sentry.init. */
const applyPermissions = (
  options: InitOptions,
  { personalData, recordReplay }: Permissions
): InitOptions => {
  const allowed = personalData
    ? options
    : { ...options, _maskReplay: true, dataCollection: anonymousCollection };
  return recordReplay
    ? allowed
    : {
        ...allowed,
        integrations: (defaults) =>
          addIntegrations(options, defaults).filter(
            ({ name }) => name !== "Replay"
          ),
      };
};

const connect = (options: SentryOptions, measure?: typeof observeVitals) => {
  const permissions: Permissions = {
    personalData: options.personalData ?? true,
    recordReplay: options.recordReplay ?? true,
  };
  const runtime = new Runtime({
    adapt: (init) => applyPermissions(init, permissions),
    allowed: options.consent ?? true,
    prepare(client) {
      if (measure) {
        client.hub.measureVitals = measure;
      }
      if (!permissions.personalData) {
        withholdUser(client);
      }
      if (!permissions.recordReplay) {
        client.refuseIntegration("Replay");
      }
    },
  });
  const sentry = createApi(runtime);
  const allow = (name: keyof Permissions) => (granted: boolean) => {
    if (granted !== permissions[name]) {
      permissions[name] = granted;
      runtime.restart();
    }
  };
  const handle: SentryClient = {
    allowPersonalData: allow("personalData"),
    consent: (granted) => runtime.consent(granted),
    dispose: () => runtime.dispose(),
    flush: sentry.flush,
    recordReplay: allow("recordReplay"),
    sentry,
  };
  return { handle, start: () => sentry.init(toInitOptions(options)) };
};

/** Start Sentry for this page without any global. */
export const createSentry = (
  options: SentryOptions,
  measure?: typeof observeVitals
): SentryClient => {
  const { handle, start } = connect(options, measure);
  start();
  return handle;
};

const registry = installations<Window, SentryClient>();
declare global {
  interface Window {
    Sentry?: SentryApi;
    /** Called once when `window.Sentry` is ready, as with Sentry's loader script. */
    sentryOnLoad?: () => void;
  }
}
/**
 * Provide `window.Sentry` for existing snippets. With a DSN it also starts, otherwise
 * the page calls `Sentry.init` as before.
 */
export const installSentry = (options: SentryOptions = {}): SentryClient =>
  installOnce(registry, window, () => {
    const { handle, start } = connect(options);
    const restore = exposeGlobal(window, "Sentry", handle.sentry);
    const { dispose } = handle;
    handle.dispose = () => {
      restore();
      dispose();
    };
    if (options.dsn) {
      start();
    }
    window.sentryOnLoad?.();
    return handle;
  });
