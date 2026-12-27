import { isCallable } from "@ownside/core/callable";
import { consentGate, exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import { isFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { createBridge } from "./bridge.js";
import type { AdrollBridge } from "./bridge.js";
import { forgetVisitor, startRun } from "./run.js";
import type { AdrollHost, Run, RunWork } from "./run.js";
import type {
  AdrollArguments,
  AdrollCommand,
  AdrollGlobals,
  AdrollQueue,
  AdrollQueueEntry,
  AdrollSettings,
  ConsentDecision,
  EventAttributes,
  IdentityAttributes,
} from "./types.js";

export type { AdrollBridge } from "./bridge.js";
export type * from "./types.js";
export type { CmpApi, GppApi, TcfApi } from "./platform.js";

export interface AdrollOptions extends AdrollSettings {
  /** Advertiser ID from the pixel snippet. */
  advertiserId: string;
  /** False sends nothing and stores nothing until `setConsent(true)`. */
  consent?: boolean;
  /** Pixel ID from the pixel snippet. */
  pixelId: string;
}

const clean = (id: string | undefined) =>
  (id ?? "").replaceAll(/[^A-Z0-9_]/gu, "");
const commands: AdrollCommand[] = [
  "get_cookie",
  "identify",
  "identify_email",
  "setProperties",
  "track",
];
const isCommand = (name: string): name is AdrollCommand =>
  commands.some((command) => command === name);
const isListener = (
  value: AdrollArguments[number]
): value is (id: string) => void => isCallable(value);
const dataOf = (value: AdrollArguments[number]): Value =>
  isListener(value) ? undefined : value;

const execute = (
  { track, tracker }: RunWork,
  command: AdrollCommand,
  [first, second]: AdrollArguments
) => {
  const text = textOf(dataOf(first));
  const fields = dataOf(first);
  switch (command) {
    case "get_cookie": {
      if (first !== undefined && isListener(first)) {
        tracker.cookieCallbacks.register(first, textOf(dataOf(second)));
      }
      break;
    }
    case "identify": {
      if (isFields(fields)) {
        tracker.identify(fields, textOf(dataOf(second)));
      }
      break;
    }
    case "identify_email": {
      if (text) {
        tracker.identifyEmail(text);
      }
      break;
    }
    case "setProperties": {
      if (isFields(fields)) {
        tracker.setProperties(fields);
      }
      break;
    }
    default: {
      const attributes = dataOf(second);
      if (text) {
        track(tracker.track(text, isFields(attributes) ? attributes : null));
      }
    }
  }
};

interface ControllerOptions extends AdrollOptions {
  /** Runs before each start of the pixel. */
  begin?: () => void;
  consentPlatform: boolean;
  globals: AdrollGlobals;
  /** Send a page view after each grant that has none waiting. */
  pageView: boolean;
  queue: AdrollQueueEntry[];
}
/** Hold commands until a decision lets the pixel start, and own one run at a time. */
const createController = ({
  advertiserId,
  begin,
  consent = true,
  consentPlatform,
  globals,
  pageView,
  pixelId,
  queue,
  ...settings
}: ControllerOptions) => {
  const account = {
    advertiserId: clean(advertiserId),
    pixelId: clean(pixelId),
  };
  if (!account.advertiserId || !account.pixelId) {
    throw new TypeError("Missing AdRoll advertiser ID or pixel ID");
  }
  let isDisposed = false;
  let run: Run | undefined;
  let rendered: RunWork | undefined;
  let isRefused = false;
  const loadTasks: (() => void)[] = [];
  let decision = settings.consentDecision;
  const askPageView = () => {
    if (pageView && !queue.some(([name]) => name === "track")) {
      queue.push(["track", ["pageView"]]);
    }
  };
  const gate = consentGate((signal) => {
    begin?.();
    isRefused = false;
    askPageView();
    run = startRun({
      ...account,
      consentPlatform,
      globals,
      refused(hadStarted) {
        isRefused = true;
        rendered = undefined;
        // Commands from before the first answer still wait for a grant.
        if (hadStarted) {
          queue.length = 0;
        }
      },
      rendered(work) {
        rendered = work;
        if (isRefused) {
          isRefused = false;
          askPageView();
        }
        for (const task of loadTasks.splice(0)) {
          task();
        }
        for (const [name, args] of queue) {
          if (isCommand(name)) {
            execute(work, name, args);
          }
        }
      },
      settings: { ...settings, ...(decision && { consentDecision: decision }) },
      signal,
    });
  });
  const stop = () => {
    run?.restore();
    run = undefined;
    rendered = undefined;
    queue.length = 0;
  };
  if (consent) {
    gate.consent(true);
  } else {
    // The visitor has not answered yet, so earlier identifiers stay.
    queue.length = 0;
  }
  return {
    /** Run a function when the pixel has started, or now if it has. */
    afterLoad(task: () => void) {
      if (rendered) {
        task();
      } else {
        loadTasks.push(task);
      }
    },
    applyConsent(next: ConsentDecision) {
      decision = next;
      run?.applyConsent(next);
    },
    dispose() {
      isDisposed = true;
      gate.dispose();
      stop();
    },
    async flush() {
      await run?.flush();
    },
    get run() {
      return run;
    },
    send(command: AdrollCommand, args: AdrollArguments) {
      if (rendered) {
        execute(rendered, command, args);
      } else if (gate.active && !isRefused) {
        queue.push([command, args]);
      }
    },
    setConsent(granted: boolean) {
      if (isDisposed) {
        return;
      }
      gate.consent(granted);
      if (!granted) {
        stop();
        forgetVisitor();
      }
    },
  };
};
export type Controller = ReturnType<typeof createController>;

/** Create a client that neither reads nor writes page globals. */
export const createAdroll = (options: AdrollOptions) => {
  const controller = createController({
    ...options,
    consentPlatform: false,
    globals: {},
    pageView: false,
    queue: [],
  });
  return {
    /** Apply a new decision from your consent platform or AdRoll's server. */
    applyConsent: controller.applyConsent,
    dispose: controller.dispose,
    event: (name: string, attributes?: EventAttributes) =>
      controller.send("track", [name, attributes]),
    flush: controller.flush,
    /** Send contact details and attributes. The email address is readable, not only hashed. */
    identify: (attributes: IdentityAttributes, source?: string) =>
      controller.send("identify", [attributes, source]),
    /** Send only the digests of an address. */
    identifyEmail: (email: string) =>
      controller.send("identify_email", [email]),
    pageView: (attributes?: EventAttributes) =>
      controller.send("track", ["pageView", attributes]),
    setConsent: controller.setConsent,
    /** Set attributes that every later event gets. */
    setProperties: (attributes: Fields) =>
      controller.send("setProperties", [attributes]),
  };
};

type Host = AdrollHost &
  AdrollGlobals & {
    __adroll?: AdrollBridge;
    __adroll_loaded?: boolean;
    adroll?: AdrollQueue;
    adroll_adv_id?: string;
    adroll_pix_id?: string;
  };
export interface AdrollInstallOptions extends Omit<
  AdrollOptions,
  "advertiserId" | "pixelId"
> {
  /** Defaults to `window.adroll_adv_id`. */
  advertiserId?: string;
  /**
   * Provide `__tcfapi` and `__gpp` when the page has no consent platform. On by default,
   * as in the original.
   */
  consentPlatform?: boolean;
  /** Defaults to `window.adroll_pix_id`. */
  pixelId?: string;
  /** Send a page view if the page has no AdRoll snippet. Defaults to true. */
  trackPageView?: boolean;
}
export interface AdrollInstallation {
  readonly adroll: AdrollQueue;
  /** Apply a new decision from your consent platform or AdRoll's server. */
  applyConsent: (decision: ConsentDecision) => void;
  dispose: () => void;
  flush: () => Promise<void>;
  setConsent: (granted: boolean) => void;
}

const registry = installations<Host, AdrollInstallation>();

const install = (
  host: Host,
  {
    advertiserId = host.adroll_adv_id ?? "",
    consentBanner = true,
    consentPlatform = true,
    pixelId = host.adroll_pix_id ?? "",
    trackPageView = true,
    ...options
  }: AdrollInstallOptions
): AdrollInstallation => {
  if (host.__adroll) {
    throw new Error("The AdRoll Pixel is already installed");
  }
  const existing = host.adroll;
  const queue: AdrollQueue = existing ?? [];
  const waiting = [...queue];
  const layer: Fields[] = [];
  const controller = createController({
    ...options,
    advertiserId,
    begin() {
      host.dataLayer ??= layer;
    },
    consentBanner,
    consentPlatform,
    globals: host,
    pageView: trackPageView && !existing,
    pixelId,
    queue: waiting,
  });
  // Pages keep references to the queue, so its methods change in place.
  const previous = { ...queue };
  const methods: Required<Pick<AdrollQueue, AdrollCommand>> = {
    get_cookie: (callback, name) =>
      controller.send("get_cookie", [callback, name]),
    identify: (attributes, source) =>
      controller.send("identify", [attributes, source]),
    identify_email: (email) => controller.send("identify_email", [email]),
    setProperties: (attributes) =>
      controller.send("setProperties", [attributes]),
    track: (event, attributes) => controller.send("track", [event, attributes]),
  };
  Object.assign(queue, methods);
  const restore = [
    exposeGlobal(host, "adroll", queue),
    exposeGlobal(host, "adroll_adv_id", clean(advertiserId)),
    exposeGlobal(host, "adroll_pix_id", clean(pixelId)),
    exposeGlobal(host, "__adroll", createBridge(controller, host)),
    exposeGlobal(host, "__adroll_loaded", true),
  ];
  return {
    adroll: queue,
    applyConsent: controller.applyConsent,
    dispose() {
      controller.dispose();
      delete queue.get_cookie;
      delete queue.identify;
      delete queue.identify_email;
      delete queue.setProperties;
      delete queue.track;
      Object.assign(queue, previous);
      for (const undo of restore) {
        undo();
      }
      // Another script may have begun to use the layer in the meantime.
      if (
        host.dataLayer === layer &&
        layer.every(({ event }) => String(event).startsWith("nextroll"))
      ) {
        delete host.dataLayer;
      }
    },
    flush: controller.flush,
    setConsent: controller.setConsent,
  };
};

/** Replace AdRoll's account script. The `adroll` queue keeps its place and its commands. */
export const installAdroll = (
  options: AdrollInstallOptions = {}
): AdrollInstallation => {
  const host: Host = window;
  return installOnce(registry, host, () => install(host, options));
};
