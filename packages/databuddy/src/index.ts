import { isCallable } from "@ownside/core/callable";
import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import type { Fields, Value } from "@ownside/core/values";

import { createChoices } from "./choices.js";
import type { DatabuddyOptions, DisabledReason, EventHook } from "./options.js";
import { forgetRejection } from "./page-ids.js";
import { cookieAllows, hasOptedOut, storeOptOut } from "./permission.js";
import type { IdentifyOptions } from "./profiles.js";
import { defaultApi } from "./requests.js";
import { createTracker } from "./tracker.js";
import type { Tracker } from "./tracker.js";

export type { IdentityProvider } from "./identity/index.js";
export type { GetWorkOSUser, WorkOSUser } from "./identity/workos.js";
export type { DatabuddyOptions, DisabledReason, EventHook } from "./options.js";
export type { CleanUrl } from "./page-ids.js";
export type { IdentifyOptions } from "./profiles.js";
export type { ReplayOptions, ReplayPlugin } from "./recorder/index.js";

export interface TrackingIds {
  anonId: string | null;
  sessionId: string | null;
}

const announce = () => {
  window.dispatchEvent(
    new CustomEvent("databuddy:consent", {
      detail: hasOptedOut() ? "denied" : "granted",
    })
  );
};

/** `renew` puts the page's settings back, for a visitor who opts in after `options.disabled`. */
const createClient = (options: DatabuddyOptions, renew: () => void) => {
  const { consent = true } = options;
  const apiUrl = options.apiUrl || defaultApi;
  const { clientId } = options;
  const page = { wasPermitted: false };
  /** The page can change `options.disabled` at any time, as consent tools do. */
  const isDisabled = () => Boolean(options.disabled);
  const choices = createChoices({
    apiUrl,
    clientId,
    ...(options.consentCookie && { consentCookie: options.consentCookie }),
    ...(isCallable(consent) && { consent }),
  });
  let grant: AbortSignal | undefined;
  let round = new AbortController();
  let tracker: Tracker | undefined;
  let isStopped = false;

  const start = () => {
    if (!grant || grant.aborted || tracker || isDisabled() || !clientId) {
      return;
    }
    round = new AbortController();
    tracker = createTracker(AbortSignal.any([grant, round.signal]), {
      ...options,
      apiUrl,
      choices,
      isDisabled,
      page,
    });
  };
  const stop = () => {
    round.abort();
    tracker = undefined;
  };
  const gate = consentGate((signal) => {
    grant = signal;
    if (!isStopped) {
      start();
    }
  });
  if (isDisabled() && !cookieAllows(options.consentCookie)) {
    choices.forget(new URLSearchParams(location.search));
  }
  gate.consent(consent !== false);

  const readReason = (): DisabledReason => {
    if (tracker) {
      return tracker.disabledReason();
    }
    if (hasOptedOut()) {
      return "opt_out";
    }
    if (isDisabled() || !clientId) {
      return "config";
    }
    return isStopped ? "stopped" : "consent";
  };

  return {
    /** Report an error that the page has caught. */
    captureException(error: Error | Value) {
      tracker?.captureException(error);
    },
    /** Forget the visitor and continue with a new one, for example after signing out. */
    clear() {
      tracker?.clear();
    },
    /** Continue anonymously with the same visitor. */
    clearProfile() {
      tracker?.clearProfile();
    },
    /**
     * Grant or withdraw consent. Withdrawal drops waiting events and removes the visitor
     * from storage. The `consent` option as a function decides on its own.
     */
    consent(granted: boolean) {
      if (!granted) {
        if (tracker) {
          tracker.forget(false);
        } else {
          choices.forget(new URLSearchParams());
        }
        stop();
        choices.dropMarks();
        forgetRejection();
      }
      gate.consent(granted);
    },
    /** Why nothing is tracked, or null. */
    get disabledReason() {
      return readReason();
    },
    dispose() {
      stop();
      choices.dispose();
      gate.dispose();
    },
    /** Send waiting events now. */
    async flush() {
      await tracker?.flush();
      await choices.settled();
    },
    /** Remove the visitor from storage. Tracking goes on with a new one. */
    forgetVisitor() {
      if (tracker) {
        tracker.forgetVisitor();
      } else {
        choices.forget(new URLSearchParams());
      }
    },
    getProfileId: () => tracker?.getProfileId() ?? null,
    getTrackingIds: (isActive = false): TrackingIds =>
      tracker?.getTrackingIds(isActive) ?? { anonId: null, sessionId: null },
    /** Connect the visitor to a user of your site. */
    identify(id: string, traits?: Fields, settings?: IdentifyOptions) {
      tracker?.identify(id, traits, settings);
    },
    /** Take back an earlier opt-out. */
    optIn() {
      storeOptOut(false);
      if (isDisabled()) {
        stop();
        renew();
        isStopped &&= isDisabled();
      }
      start();
      announce();
    },
    /** Stop tracking, forget the visitor and ask Databuddy to delete their data. */
    optOut() {
      storeOptOut(true);
      tracker?.forget();
      if (!tracker && gate.active) {
        choices.forget(new URLSearchParams(location.search), {});
        choices.report();
      }
      stop();
      announce();
    },
    /** Edit or drop events that have not been delivered. */
    recheckQueued(hook: EventHook) {
      tracker?.recheckQueued(hook);
    },
    /** Ask the sign-in provider again. */
    refreshIdentity() {
      tracker?.refreshIdentity();
    },
    /** Report a page view, unless the address is still the same. */
    screenView(properties?: Fields) {
      tracker?.screenView(properties);
    },
    /** Add properties to every page view and custom event. */
    setGlobalProperties(properties: Fields) {
      tracker?.setGlobalProperties(properties);
    },
    setGroupTraits(type: string, key: string, traits: Fields) {
      tracker?.setGroupTraits(type, key, traits);
    },
    setTraits(traits: Fields) {
      tracker?.setTraits(traits);
    },
    /** Stop tracking until the page loads again. Waiting events are dropped. */
    stop() {
      isStopped = true;
      stop();
    },
    /** Stop following the sign-in provider. */
    stopIdentity() {
      tracker?.stopIdentity();
    },
    stopReplay() {
      tracker?.stopReplay();
    },
    track(name: string, properties?: Fields) {
      tracker?.track(name, properties);
    },
    /** Hand waiting events to the browser, which sends them even if the page closes. */
    unload() {
      tracker?.unload();
    },
  };
};
export type DatabuddyClient = ReturnType<typeof createClient>;

/** Create a Databuddy client. It tracks pages while consent is granted. */
export const createDatabuddy = (options: DatabuddyOptions): DatabuddyClient => {
  const { disabled = false } = options;
  return createClient(options, () => {
    options.disabled = disabled;
  });
};

type PageMethods = Pick<
  DatabuddyClient,
  | "captureException"
  | "clear"
  | "clearProfile"
  | "forgetVisitor"
  | "getProfileId"
  | "getTrackingIds"
  | "identify"
  | "recheckQueued"
  | "refreshIdentity"
  | "screenView"
  | "setGlobalProperties"
  | "setGroupTraits"
  | "setTraits"
  | "stop"
  | "stopIdentity"
  | "track"
>;
/** The global that the Databuddy script provides. */
export interface DatabuddyPage extends PageMethods {
  destroy: () => void;
  readonly disabledReason: DisabledReason;
  features: string[];
  flush: () => void;
  options: DatabuddyOptions;
}
export interface DatabuddyReplayPage {
  features: string[];
  options: DatabuddyOptions;
  stop: () => void;
}
interface DatabuddyHost extends Window {
  databuddy?: DatabuddyPage | undefined;
  databuddyConfig?: Partial<DatabuddyOptions>;
  databuddyOptIn?: () => void;
  databuddyOptOut?: () => void;
  databuddyReplay?: DatabuddyReplayPage | undefined;
  db?: DatabuddyPage | undefined;
}

/** The original shows these in `databuddy.options`. */
const defaults = {
  batchSize: 10,
  batchTimeout: 5000,
  disabled: false,
  enableRetries: true,
  initialRetryDelay: 500,
  maxRetries: 3,
  samplingRate: 1,
  sdk: "web",
  sdkVersion: "2.0.0",
} satisfies Partial<DatabuddyOptions>;
const features = ["before_send", "consent", "opt_out_reports"];
const installations = createRegistry<DatabuddyHost, DatabuddyClient>();

/** Provide the globals of the Databuddy script and apply `window.databuddyConfig`. */
export const installDatabuddy = (
  options: DatabuddyOptions,
  host: DatabuddyHost = window
) =>
  installOnce(installations, host, () => {
    const readSettings = (): DatabuddyOptions => ({
      ...defaults,
      ...host.databuddyConfig,
      ...options,
    });
    const settings = readSettings();
    const client = createClient(settings, () => {
      Object.assign(settings, readSettings());
    });
    const page: DatabuddyPage = {
      captureException: client.captureException,
      clear: client.clear,
      clearProfile: client.clearProfile,
      destroy() {
        client.unload();
        // oxlint-disable-next-line no-use-before-define
        handle.dispose();
      },
      get disabledReason() {
        return client.disabledReason;
      },
      features,
      flush() {
        client.flush();
      },
      forgetVisitor: client.forgetVisitor,
      getProfileId: client.getProfileId,
      getTrackingIds: client.getTrackingIds,
      identify: client.identify,
      options: settings,
      recheckQueued: client.recheckQueued,
      refreshIdentity: client.refreshIdentity,
      screenView: client.screenView,
      setGlobalProperties: client.setGlobalProperties,
      setGroupTraits: client.setGroupTraits,
      setTraits: client.setTraits,
      stop: client.stop,
      stopIdentity: client.stopIdentity,
      track: client.track,
    };
    const restore = [
      exposeGlobal(host, "databuddy", page),
      exposeGlobal(host, "db", page),
      exposeGlobal(host, "databuddyOptIn", client.optIn),
      exposeGlobal(host, "databuddyOptOut", client.optOut),
    ];
    if (isCallable(settings.replay)) {
      const undo = exposeGlobal(host, "databuddyReplay", {
        features,
        options: settings,
        stop() {
          client.stopReplay();
          undo();
        },
      });
      restore.push(undo);
    }
    const { dispose } = client;
    const handle = {
      ...client,
      get disabledReason() {
        return client.disabledReason;
      },
      dispose() {
        dispose();
        for (const undo of restore) {
          undo();
        }
      },
    };
    return handle;
  });
