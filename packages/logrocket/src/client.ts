import { exposeGlobal, installOnce, later } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import { throttle } from "@ownside/replay/patch";

import { observeConnection } from "./connection.js";
import { observeConsole } from "./console-capture.js";
import { createSessionCookies } from "./cookies.js";
import { observeCustomStates } from "./custom-states.js";
import type { CustomStates } from "./custom-states.js";
import { addFailure, addMessage, observeFailures } from "./failures.js";
import type { FailureDetails } from "./failures.js";
import { observeFetch } from "./fetch-capture.js";
import type { UserTraits } from "./identity.js";
import { observeIonic } from "./ionic.js";
import { inspect, isMethod, isString, member, stringOf } from "./items.js";
import type { Item } from "./items.js";
import { scriptVersion } from "./metadata.js";
import { forgetNavigation } from "./navigation.js";
import { nested } from "./nested.js";
import { createNetwork } from "./network.js";
import type { ConsoleLevel, LogRocketOptions } from "./options.js";
import { createRecorder } from "./recorder.js";
import type { Recorder } from "./recorder.js";
import { createRedux } from "./redux.js";
import { quotaMessage } from "./relay.js";
import { ingestServerFor } from "./servers.js";
import type { Sink } from "./sink.js";
import { forgetVisitor } from "./stored.js";
import { observeRequests } from "./xhr-capture.js";

const mostWaiting = 1000;
const validID = /^[a-z0-9_-]+\/[a-z0-9_-]+$/u;
const returnDelay = 10;
const scrollInterval = 100;
const notStarted =
  "Must call LogRocket.init() before sessionURL becomes available.";

export type EventProperties = Readonly<
  Record<
    string,
    | boolean
    | number
    | string
    | readonly boolean[]
    | readonly number[]
    | readonly string[]
    | null
    | undefined
  >
>;
export interface ClientOptions extends LogRocketOptions {
  /** `<organization>/<application>`, as the project settings show it. */
  appID: string;
  /** False records and stores nothing until `setConsent(true)`. */
  consent?: boolean;
  /** Version that is reported for the SDK. */
  sdkVersion?: string;
}
export interface InstallOptions extends LogRocketOptions {
  /** Start right away. Without it, recording starts with `LogRocket.init()`. */
  appID?: string;
  consent?: boolean;
  /** Address of the script that this package replaces. It selects the ingestion server. */
  scriptUrl?: string;
  sdkVersion?: string;
}

interface PageGlobals {
  LogRocket?: LogRocketGlobal;
  Zone?: Item;
  _disableLogRocket?: boolean;
  _lr_loaded?: boolean;
  _lr_surl_cb?: LogRocketGlobal["getSessionURL"];
}
// SAFETY: These optional names belong to the LogRocket script and to Angular.
const page = () => window as Window & PageGlobals;

const isSupported = () =>
  !page()._disableLogRocket &&
  "MutationObserver" in window &&
  "supports" in HTMLScriptElement;
/** Angular would check the page again after each timer inside its zone. */
const outsideZone = (work: () => void) => {
  const zone = inspect(page().Zone);
  const root =
    member(zone, "root") ?? member(member(zone, "current"), "_parent");
  const run = member(root, "run");
  if (!isMethod(run)) {
    work();
    return;
  }
  try {
    // SAFETY: Zone.run() takes the function to run as its first argument.
    run.call(root, ...([work] as never[]));
  } catch (error) {
    console.warn("LogRocket: recording runs inside the Angular zone:", error);
    work();
  }
};
const pageDefaults = (): LogRocketOptions => {
  const config = member(inspect(window), "__SDKCONFIG__");
  const names = ["dashboardHost", "serverURL", "statsURL"] as const;
  return Object.fromEntries(
    names.flatMap((name) => {
      const address = stringOf(member(config, name));
      return address ? [[name, address]] : [];
    })
  );
};

/** Everything that `window.LogRocket` offers, bound to one page. */
const createLogRocketGlobal = (
  sdkVersion: string,
  defaults: LogRocketOptions,
  consent: boolean
) => {
  const root = new AbortController();
  const loadTime = Date.now();
  let isGranted = consent;
  let isDisabled = !isSupported();
  let isPrinting = false;
  let config: { appID: string; options: LogRocketOptions } | undefined;
  let life: AbortController | undefined;
  let recorder: Recorder | undefined;
  let states: CustomStates | undefined;
  let isCached = false;
  /** The page is shown again, and recording starts within a moment. */
  let isReturning = false;
  let waiting: ((target: Recorder) => void)[] = [];
  /** Who the visitor is, as the page last said it. The next grant applies it again. */
  let identity: ((target: Recorder) => void) | undefined;
  let hasWithdrawn = false;
  /** Lasts until consent is withdrawn, also over a stop by the page. */
  let permission = nested(root.signal);

  const print = (level: "error" | "warn", message: string) => {
    isPrinting = true;
    try {
      console[level](message);
    } finally {
      isPrinting = false;
    }
  };
  const run = (task: (target: Recorder) => void) => {
    if (isDisabled || !isGranted) {
      return;
    }
    if (recorder) {
      try {
        task(recorder);
      } catch (error) {
        console.error("LogRocket", error);
      }
    } else if (isCached && !isReturning) {
      // LogRocket records nothing while the browser keeps the page for the back button.
    } else if (waiting.length < mostWaiting) {
      waiting.push(task);
    } else if (!isCached) {
      isDisabled = true;
      waiting = [];
      print(
        "warn",
        "LogRocket: init() was not called. The queue has overflowed."
      );
    }
  };
  const add: Sink["add"] = (type, build, options) => {
    const time = options?.time ?? Date.now();
    run(({ sink }) => sink.add(type, build, { ...options, time }));
  };
  const redux = createRedux(add);

  const stop = () => {
    recorder?.stop();
    recorder = undefined;
    life?.abort();
    life = undefined;
    waiting = [];
    isCached = false;
  };
  const capture = (options: LogRocketOptions, signal: AbortSignal) => {
    const { network: networkOptions = {} } = options;
    if (options.shouldDetectExceptions ?? true) {
      observeFailures(add, signal);
    }
    if (networkOptions.isEnabled ?? true) {
      let isInsideFetch = false;
      const isRecording = () => !recorder?.status.isDisabled;
      const network = createNetwork(
        add,
        { ...networkOptions, recordBodies: options.recordBodies === true },
        isRecording,
        signal
      );
      const isOwn = (url: string) => {
        const settings = recorder?.settings;
        return (
          settings !== undefined &&
          (url.startsWith(settings.serverURL) ||
            url.startsWith(settings.statsURL))
        );
      };
      observeFetch(
        network,
        isOwn,
        (work) => {
          isInsideFetch = true;
          try {
            return work();
          } finally {
            isInsideFetch = false;
          }
        },
        signal
      );
      observeRequests({
        isOwn,
        isRecording: () => !isInsideFetch,
        network,
        sessionURL: () => recorder?.recordingURL,
        shouldAugmentNPS: options.shouldAugmentNPS ?? true,
        shouldCloneResponse: networkOptions.responseSanitizer !== undefined,
        shouldParseXHRBlob: networkOptions.shouldParseXHRBlob ?? false,
        signal,
      });
      observeIonic(network, signal);
      observeConnection(add, signal);
    }
    observeConsole(add, options.console ?? {}, () => isPrinting, signal);
    states = observeCustomStates(signal);
  };
  const record = (isReload: boolean) => {
    if (!config || !life) {
      return;
    }
    recorder = createRecorder({
      ...config,
      isReload,
      loadTime,
      permission: permission.signal,
      print,
      sdkVersion,
      signal: life.signal,
      states,
    });
    const tasks = waiting;
    waiting = [];
    for (const task of tasks) {
      run(task);
    }
  };
  const begin = () => {
    if (!config || life || isDisabled || !isGranted) {
      return;
    }
    const { appID, options } = config;
    if (appID.startsWith("au2drp/")) {
      isDisabled = true;
      print("warn", `LogRocket: ${quotaMessage} Disabling ...`);
      return;
    }
    outsideZone(() => {
      life = nested(root.signal);
      capture(options, life.signal);
      record(false);
    });
  };
  const clearStored = () => {
    forgetNavigation();
    if (config) {
      const { appID, options } = config;
      createSessionCookies({
        appID,
        crossSite: options.cookiePolicy === "crossSite",
        rootHostname: options.rootHostname,
      }).clear();
      forgetVisitor(appID);
    }
  };
  /** Allow or stop recording. Withdrawal removes everything that was stored. */
  const setConsent = (granted: boolean) => {
    if (!granted) {
      isGranted = false;
      hasWithdrawn = true;
      stop();
      permission.abort();
      permission = nested(root.signal);
      clearStored();
      return;
    }
    if (isGranted) {
      return;
    }
    isGranted = true;
    begin();
    if (identity) {
      run(identity);
    }
  };
  const leave = ({ persisted }: PageTransitionEvent) => {
    if (!recorder) {
      return;
    }
    recorder.unload();
    if (persisted) {
      recorder.stop();
      recorder = undefined;
      isCached = true;
      isReturning = false;
    }
  };
  const comeBack = () => {
    isReturning = true;
    later(root.signal, returnDelay, () => {
      if (isCached) {
        isCached = false;
        record(true);
      }
    });
  };
  window.addEventListener("pagehide", leave, {
    capture: true,
    signal: root.signal,
  });
  window.addEventListener(
    "pageshow",
    ({ persisted }) => {
      if (persisted) {
        comeBack();
      }
    },
    { signal: root.signal }
  );
  document.addEventListener("resume", comeBack, { signal: root.signal });

  let scrolled: Node | undefined;
  const scrolls = throttle(() => {
    if (scrolled) {
      recorder?.recordScroll(scrolled);
    }
  }, scrollInterval);
  const write =
    (level: ConsoleLevel) =>
    (...values: unknown[]) => {
      const args = values.map(inspect);
      add("core.LogEvent", () => {
        const { console: consoleOptions } = config?.options ?? {};
        if (level === "error" && consoleOptions?.shouldAggregateConsoleErrors) {
          addMessage(add, args[0], args, { isConsole: true });
        }
        return { args, logLevel: level.toUpperCase() };
      });
    };

  return {
    captureException<Thrown>(error: Thrown, details: FailureDetails = {}) {
      addFailure(add, inspect(error), inspect(details));
    },
    captureMessage(message: string, details: FailureDetails = {}) {
      addMessage(add, message, [message], { details: inspect(details) });
    },
    /** The same as `setConsent`, under the name that the other packages use. */
    consent: setConsent,
    debug: write("debug"),
    dispose() {
      stop();
      identity = undefined;
      scrolls.cancel();
      root.abort();
      isDisabled = true;
    },
    error: write("error"),
    /** Send what is recorded so far, once the server has answered with its settings. */
    async flush() {
      await recorder?.flush();
    },
    /** Call back with the address of each session once it can be opened. */
    getSessionURL(listener: (url: string) => void) {
      if (!isMethod(inspect(listener))) {
        throw new Error("LogRocket: must pass callback to getSessionURL()");
      }
      run((target) => target.getSessionURL(listener));
    },
    getVersion(listener: (version: string) => void) {
      listener(`${sdkVersion}-${scriptVersion}`);
    },
    identify(user?: string | number | UserTraits, traits?: UserTraits) {
      const task = (target: Recorder) =>
        target.identify(inspect(user), inspect(traits));
      identity = task;
      run(task);
    },
    info: write("info"),
    /** Start to record. Only the first call counts. */
    init(appID: string, options: LogRocketOptions = {}) {
      if (config) {
        return;
      }
      if (!isString(inspect(appID)) || !validID.test(appID)) {
        throw new Error(
          "LogRocket: must pass a valid application id to the LogRocket instance."
        );
      }
      config = {
        appID,
        options: { ...pageDefaults(), ...defaults, ...options },
      };
      if (hasWithdrawn) {
        clearStored();
      }
      begin();
    },
    get isDisabled() {
      return isDisabled;
    },
    log: write("log"),
    /** Report that the content of a page inside a single-page application is ready. */
    navigationComplete() {
      const time = Date.now();
      run((target) => target.navigationComplete(time));
    },
    get recordingID() {
      if (isDisabled) {
        return null;
      }
      return recorder && !recorder.status.isUnloaded
        ? `${recorder.info.recordingID}/${recorder.info.sessionID}`
        : notStarted;
    },
    get recordingURL(): string | null {
      if (isDisabled) {
        return null;
      }
      return recorder && !recorder.status.isUnloaded
        ? recorder.recordingURL
        : notStarted;
    },
    /** A Redux store enhancer that records state and actions. */
    reduxEnhancer: redux.enhancer,
    /** Redux middleware that records state and actions. */
    reduxMiddleware: redux.middleware,
    get sessionURL(): string | null {
      return this.recordingURL;
    },
    setConsent,
    /** Activate a session that began with `autoStart: false`. */
    start() {
      add("Activate", () => ({}));
    },
    startNewSession() {
      // The new session does not know the user of the one before.
      identity = undefined;
      if (recorder) {
        recorder.startNewSession();
      } else {
        console.error(
          "LogRocket: startNewSession() has no effect before init()"
        );
      }
    },
    get tabID() {
      return recorder?.info.tabID;
    },
    get threadID() {
      return recorder?.info.threadID;
    },
    track(event: string, properties: EventProperties = {}) {
      run((target) =>
        target.customEvents.track(inspect(event), inspect(properties))
      );
    },
    /** Record the scroll position of an element whose events do not reach the document. */
    trackScrollEvent(node: Node) {
      if (inspect(node) instanceof Node) {
        scrolled = node;
        scrolls.call();
      }
    },
    /** Stop recording for good. */
    uninstall() {
      stop();
      isDisabled = true;
    },
    get version() {
      return `${sdkVersion}-${scriptVersion}`;
    },
    warn: write("warn"),
  };
};
export type LogRocketGlobal = ReturnType<typeof createLogRocketGlobal>;
export type LogRocketClient = LogRocketGlobal;

/** Record this page with typed options and without a global. */
export const createLogRocket = ({
  appID,
  consent = true,
  sdkVersion = "script",
  ...options
}: ClientOptions): LogRocketClient => {
  const client = createLogRocketGlobal(sdkVersion, {}, consent);
  client.init(appID, options);
  return client;
};

const registry = installations<Window, LogRocketGlobal>();
/** Provide `window.LogRocket` for existing snippets. */
export const installLogRocket = ({
  appID,
  consent = true,
  scriptUrl,
  sdkVersion = "script",
  ...options
}: InstallOptions = {}): LogRocketGlobal =>
  installOnce(registry, window, () => {
    const ingestServer = scriptUrl ? ingestServerFor(scriptUrl) : undefined;
    const client = createLogRocketGlobal(
      sdkVersion,
      { ...(ingestServer && { ingestServer }), ...options },
      consent
    );
    const { dispose, init } = client;
    const restores = [
      exposeGlobal(page(), "LogRocket", client),
      exposeGlobal(page(), "_lr_surl_cb", client.getSessionURL),
      exposeGlobal(page(), "_lr_loaded", true),
    ];
    client.dispose = () => {
      dispose();
      for (const restore of restores) {
        restore();
      }
    };
    // A wrong ID must not stop the code that follows the call on the page.
    client.init = (...args) => {
      try {
        init(...args);
      } catch (error) {
        reportError(error);
      }
    };
    if (appID !== undefined) {
      client.init(appID);
    }
    return client;
  });
