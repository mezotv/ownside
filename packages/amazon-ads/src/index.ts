import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import { textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { consentFunction, sendConsent } from "./consent-helper.js";
import type { AmazonConsentFunction } from "./consent-helper.js";
import { AmazonTag, forgetIdentifiers } from "./tag.js";
import { deleteToken } from "./tokens.js";
import type {
  AmazonAttributes,
  AmazonCommand,
  AmazonConsentInput,
  AmazonFunction,
  AmazonQueueEntry,
  AmazonRegion,
  AmazonSettings,
  AmazonTcf,
  AmazonUserData,
  TokenRequest,
} from "./types.js";

export type * from "./types.js";
export type {
  AmazonConsentFunction,
  ConsentBuilder,
} from "./consent-helper.js";

interface CommonOptions extends AmazonSettings {
  /** False sends, stores and deletes nothing until `setConsent` is called. */
  consent?: boolean;
  /** Region of the advertising account. European visitors always use the EU endpoint. */
  region?: AmazonRegion;
}

// Commands that configure the tag. They apply again after a new grant.
const setup = new Set([
  "addpixel",
  "addtag",
  "addtcfv2",
  "disableaatsessioncookie",
  "setmatchid",
  "setregion",
]);
const isSetup = ([name, , nested]: Value[]) => {
  const command = textOf(name)?.toLowerCase() ?? "";
  return (
    setup.has(command) ||
    ((command === "withtag" || command === "pixel") &&
      textOf(nested)?.toLowerCase() === "addtcfv2")
  );
};

/** Own the queue and one run of the tag at a time. */
const createRunner = (
  { consent = true, ...settings }: CommonOptions,
  queue: AmazonQueueEntry[]
) => {
  const configuration: AmazonQueueEntry[] = [];
  let controller: AbortController | undefined;
  let disposed = false;
  let starting: Promise<void> | undefined;
  let tag: AmazonTag | undefined;
  const push = async (command: Value[]) => {
    if (disposed) {
      return;
    }
    if (isSetup(command)) {
      configuration.push([command, Date.now()]);
    }
    if (tag && !starting) {
      await tag.run(command);
    } else if (tag) {
      queue.push([command, Date.now()]);
    }
  };
  const begin = async (current: AmazonTag) => {
    await current.start(() => {
      starting = undefined;
      return queue.splice(0);
    });
  };
  const start = () => {
    controller = new AbortController();
    tag = new AmazonTag(controller.signal, settings);
    starting = begin(tag);
  };
  const stop = () => {
    controller?.abort();
    controller = undefined;
    starting = undefined;
    tag = undefined;
  };
  for (const [command, time] of queue) {
    if (isSetup([...command])) {
      configuration.push([command, time]);
    }
  }
  if (consent) {
    start();
  } else {
    queue.length = 0;
  }
  return {
    dispose() {
      disposed = true;
      stop();
    },
    get disposed() {
      return disposed;
    },
    async flush() {
      await starting;
      await tag?.flush();
    },
    push,
    setConsent(granted: boolean) {
      if (!granted) {
        stop();
        queue.length = 0;
        forgetIdentifiers();
      } else if (!disposed && !tag) {
        queue.push(...configuration);
        start();
      }
    },
    async started() {
      await starting;
    },
    get tag() {
      return tag;
    },
  };
};

/** Follow a grant while its consent signal goes out. A listener on the page can refuse then. */
const createSignaling = () => {
  let isOpen = false;
  let stored: AmazonConsentInput | undefined;
  /** Returns whether a signal was going out. */
  const cancel = () => {
    const wasOpen = isOpen;
    isOpen = false;
    return wasOpen;
  };
  return {
    cancel,
    get isOpen() {
      return isOpen;
    },
    /** Returns false if a refusal arrived in the meantime. */
    send(task: () => void) {
      isOpen = true;
      task();
      return cancel();
    },
    /** Store a signal for all Amazon tags, and remember it for a refusal. */
    store(input: AmazonConsentInput) {
      stored = input;
      return sendConsent({ ...input });
    },
    /** Replace the signal that this package stored with a denial, once. */
    withdraw() {
      const input = stored;
      stored = undefined;
      if (input) {
        sendConsent({
          ...input,
          enableAdStorage: false,
          enableUserData: false,
        });
      }
    },
  };
};

export interface AmazonAdsOptions extends CommonOptions {
  /** Store an Amazon Consent Signal before the tag starts. */
  amazonConsent?: AmazonConsentInput;
  /** Keep the session cookie. False opts out. Defaults to true. */
  sessionCookie?: boolean;
  /** Tag ID from the Amazon Ads console. */
  tagId: string;
}
export interface AmazonEventOptions {
  /** Report to this tag only. */
  tagId?: string;
}

export const createAmazonAds = ({
  amazonConsent,
  sessionCookie = true,
  tagId,
  ...options
}: AmazonAdsOptions) => {
  const id = tagId?.trim();
  if (!id) {
    throw new TypeError("Missing Amazon Ads tag ID");
  }
  const now = Date.now();
  const queue: AmazonQueueEntry[] = [[["addTag", id], now]];
  if (options.region) {
    queue.unshift([["setRegion", options.region], now]);
  }
  if (!sessionCookie) {
    queue.unshift([["disableAATSessionCookie", true], now]);
  }
  const signaling = createSignaling();
  if (amazonConsent && options.consent !== false) {
    signaling.store(amazonConsent);
  }
  const runner = createRunner(options, queue);
  let signal = amazonConsent;
  const event = (
    name: string,
    attributes: AmazonAttributes = {},
    { tagId: only }: AmazonEventOptions = {}
  ) => {
    runner.push(
      only
        ? ["withTag", only, "trackEvent", name, attributes]
        : ["trackEvent", name, attributes]
    );
  };
  return {
    /** Add another tag. Later events go to every tag. */
    addTag: (other: string, label?: string) =>
      runner.push(["addTag", other, label]),
    /** Store an Amazon Consent Signal, which this and Amazon's other tags follow. */
    amazonConsent(input: AmazonConsentInput) {
      signal = input;
      return runner.tag ? signaling.store(input) : null;
    },
    dispose: runner.dispose,
    event,
    flush: runner.flush,
    /** Match later events by hashed email address or phone number. */
    identify: (data: AmazonUserData) =>
      runner.push([
        "setUserData",
        { ...data, gdpr: data.gdpr && { ...data.gdpr } },
      ]),
    pageView: (attributes?: AmazonAttributes) => event("PageView", attributes),
    /** Stop or restart the tag. A denial also deletes its identifiers. */
    setConsent(granted: boolean) {
      if (!granted) {
        signaling.cancel();
        // Stop first, because a listener can refuse again on the denied signal.
        runner.setConsent(false);
        signaling.withdraw();
        return;
      }
      if (runner.tag || runner.disposed || signaling.isOpen) {
        return;
      }
      const isGranted = signaling.send(() => {
        if (signal) {
          signaling.store(signal);
        }
      });
      if (isGranted) {
        runner.setConsent(true);
      }
    },
    setMatchId: (value: string | null) => runner.push(["setMatchId", value]),
    /** Attach an IAB TCF v2 consent string to later events. */
    setTcf: (consent: AmazonTcf) => runner.push(["addTCFv2", { ...consent }]),
  };
};

interface Host extends Window {
  amzn?: AmazonFunction;
  amznConsent?: AmazonConsentFunction;
  deleteToken?: () => Promise<void>;
  renewToken?: (request: TokenRequest) => Promise<Fields | "no-op">;
  updateToken?: (request: TokenRequest) => Promise<Fields | "no-op">;
}
export interface AmazonAdsInstallOptions extends CommonOptions {
  /**
   * Expose `amznConsent` too, as `amzn-consent.js` does. It denies storage until
   * a signal arrives. Pass a signal to send it before the tag starts.
   */
  amazonConsent?: AmazonConsentInput | boolean;
  /** Attributes of the initial page view. */
  pageViewAttributes?: Fields;
  /** Tag ID to add, unless your snippet calls `amzn("addTag")` itself. */
  tagId?: string;
  /** Send a PageView event for `tagId`. Defaults to true. */
  trackPageView?: boolean;
}
export interface AmazonAdsInstallation {
  readonly amzn: AmazonFunction;
  dispose: () => void;
  flush: () => Promise<void>;
  setConsent: (granted: boolean) => void;
}

const registry = installations<Host, AmazonAdsInstallation>();

const install = (
  host: Host,
  {
    amazonConsent = false,
    pageViewAttributes = {},
    tagId,
    trackPageView = true,
    ...options
  }: AmazonAdsInstallOptions
): AmazonAdsInstallation => {
  if (host.amzn && !host.amzn.q) {
    throw new Error("The Amazon Ads tag is already installed");
  }
  const restore: (() => void)[] = [];
  const granted = options.consent !== false;
  const input =
    amazonConsent === true || amazonConsent === false
      ? undefined
      : amazonConsent;
  let exposed = false;
  const signaling = createSignaling();
  /** `applies` turns false when a listener refuses or disposes on the way. */
  const signalConsent = (applies: () => boolean) => {
    if (amazonConsent && !exposed) {
      const amznConsent = consentFunction();
      if (!applies()) {
        return;
      }
      exposed = true;
      restore.push(exposeGlobal(host, "amznConsent", amznConsent));
    }
    if (input) {
      signaling.store(input);
    }
  };
  if (granted) {
    signalConsent(() => true);
  }
  const queue: AmazonQueueEntry[] = [...(host.amzn?.q ?? [])];
  const now = Date.now();
  const configured: AmazonQueueEntry[] = [];
  // The page view that the options ask for. It waits until the tag has started with consent.
  const ownView: Value[] = ["trackEvent", "PageView", pageViewAttributes];
  let isWaiting = false;
  if (options.region) {
    configured.push([["setRegion", options.region], now]);
  }
  if (tagId?.trim()) {
    configured.push([["addTag", tagId.trim()], now]);
    if (trackPageView) {
      isWaiting = !granted;
      if (granted) {
        configured.push([ownView, now]);
      }
    }
  }
  queue.unshift(...configured);
  const runner = createRunner(options, queue);
  const amzn: AmazonFunction = async (...command: AmazonCommand) => {
    await runner.push([...command]);
  };
  amzn.version = host.amzn?.version ?? "0.0";
  const reveal = async () => {
    // Like the original, the function has a queue until the tag has started.
    amzn.q = queue;
    await runner.started();
    delete amzn.q;
  };
  reveal();
  restore.push(
    exposeGlobal(host, "amzn", amzn),
    exposeGlobal(host, "deleteToken", async () => {
      deleteToken();
      await Promise.resolve();
    }),
    exposeGlobal(
      host,
      "renewToken",
      async (request) => (await runner.tag?.renewToken(request)) ?? "no-op"
    ),
    exposeGlobal(
      host,
      "updateToken",
      async (request) => (await runner.tag?.updateToken(request)) ?? "no-op"
    )
  );
  return {
    amzn,
    dispose() {
      runner.dispose();
      for (const undo of restore) {
        undo();
      }
    },
    flush: runner.flush,
    setConsent(next) {
      if (!next) {
        // A withdrawal before the tag has started drops the queue.
        isWaiting ||= queue.some(([command]) => command === ownView);
        signaling.cancel();
        // Stop first, because a listener can refuse again on the denied signal.
        runner.setConsent(false);
        signaling.withdraw();
        return;
      }
      if (runner.disposed || signaling.isOpen) {
        return;
      }
      const applies = () => signaling.isOpen && !runner.disposed;
      if (!runner.tag && !signaling.send(() => signalConsent(applies))) {
        return;
      }
      runner.setConsent(true);
      if (isWaiting) {
        runner.push(ownView);
        isWaiting = false;
      }
    },
  };
};

/** Replace Amazon's script loader. The `amzn` stub keeps its place and its queue. */
export const installAmazonAds = (
  options: AmazonAdsInstallOptions = {}
): AmazonAdsInstallation => {
  const host: Host = window;
  return installOnce(registry, host, () => install(host, options));
};
