import { isCallable } from "@ownside/core/callable";
import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeHistory } from "@ownside/core/navigation";
import { isText, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { observeElements } from "./elements.js";
import { errorReporter } from "./errors.js";
import { measureVisits } from "./performance.js";
import {
  findHandler,
  isDisabled,
  sessionSalt,
  unlessOff,
  whenOn,
} from "./settings.js";
import type {
  ExceptionOptions,
  PayloadBuilder,
  Thrown,
  UmamiOptions,
} from "./types.js";

export type {
  BeforeSend,
  ExceptionOptions,
  PayloadBuilder,
  Thrown,
  UmamiOptions,
} from "./types.js";

export interface ClientOptions extends UmamiOptions {
  consent?: boolean;
}

const defaultHost = "https://gateway.umami.is";
const navigationDelay = 300;

const withoutHash = (address: string) => address.split("#", 1)[0];

const createClient = (options: UmamiOptions) => {
  const { fetchCredentials = "omit", tag, websiteId } = options;
  const host = (options.hostUrl || defaultHost).replace(/\/$/u, "");
  const endpoint = `${host}/api/send`;
  const work = pendingWork();
  let blocked = false;
  let cache: string | undefined;
  let current: AbortSignal | undefined;
  let identity = options.distinctId || undefined;
  let referrer = "";
  let url = "";
  let reportError: ReturnType<typeof errorReporter> | undefined;

  const disabled = () => blocked || isDisabled(options);
  const handler = () => findHandler(options);

  const cleanAddress = (address: string) => {
    if (!address || !URL.canParse(address, location.href)) {
      return address;
    }
    const cleaned = new URL(address, location.href);
    if (whenOn(options.excludeSearch)) {
      cleaned.search = "";
    }
    if (whenOn(options.excludeHash)) {
      cleaned.hash = "";
    }
    return cleaned.href;
  };

  const pageFields = (): Fields => {
    const { origin } = location;
    const internal = referrer === origin || referrer.startsWith(`${origin}/`);
    return {
      hostname: location.hostname,
      id: identity,
      language: navigator.language,
      referrer: internal ? referrer.slice(origin.length) : referrer,
      salt: sessionSalt(options),
      screen: `${screen.width}x${screen.height}`,
      tag: tag || undefined,
      title: document.title,
      url,
      website: websiteId,
    };
  };

  const deliver = async (signal: AbortSignal, body: string) => {
    try {
      const response = await fetch(endpoint, {
        body,
        credentials: fetchCredentials,
        headers: {
          "Content-Type": "application/json",
          "x-umami-hostname": location.hostname,
          "x-umami-website-id": websiteId,
          ...(cache === undefined ? undefined : { "x-umami-cache": cache }),
        },
        keepalive: true,
        method: "POST",
        signal,
      });
      const reply = parseFields(await response.text());
      if (reply && !signal.aborted) {
        blocked = Boolean(reply.disabled);
        cache = textOf(reply.cache);
      }
    } catch {
      // Umami does not retry events.
    }
  };

  const send = async (
    payload: ReturnType<PayloadBuilder>,
    type = "event",
    hold?: (ready: Promise<unknown>) => void
  ) => {
    const signal = current;
    if (!signal || disabled()) {
      return;
    }
    let edited = payload;
    const edit = handler();
    if (edit && payload) {
      const result = edit(type, payload);
      if (result instanceof Promise) {
        hold?.(result);
      }
      edited = await result;
    }
    if (edited && !signal.aborted) {
      const body = JSON.stringify({ payload: edited, type });
      await deliver(signal, body);
    }
  };
  const queue: typeof send = async (...message) => {
    const sent = send(...message);
    await work.track(sent);
  };
  /** Nobody waits for automatic events, so report a failed handler to the page. */
  const sendAutomatic: typeof send = async (...message) => {
    try {
      await queue(...message);
    } catch (error) {
      globalThis.reportError(error);
    }
  };

  let visits: ReturnType<typeof measureVisits> | undefined;
  const updatePage = () => {
    const next = cleanAddress(location.href);
    if (next === url) {
      return false;
    }
    visits?.next();
    referrer = url;
    url = next;
    return true;
  };

  const track = async (
    event?: string | Fields | PayloadBuilder,
    data?: Fields
  ) => {
    if (event === undefined) {
      // Manual views also cover changes the history observer misses, such as a hash.
      if (current) {
        updatePage();
      }
      await queue(pageFields());
    } else if (isCallable(event)) {
      await queue(event(pageFields()));
    } else if (isText(event)) {
      await queue({ ...pageFields(), data, name: event });
    } else {
      await queue({ ...event });
    }
  };

  const identify = async (
    visitor: string | (Fields & { id?: string }),
    data?: Fields
  ) => {
    const id = isText(visitor) ? visitor : visitor.id;
    if (current && id !== undefined) {
      identity = id;
    }
    const details = isText(visitor) ? data : visitor;
    await queue({ ...pageFields(), data: details }, "identify");
  };

  const observePage = (signal: AbortSignal) => {
    const views = unlessOff(options.autoPageview);
    visits = whenOn(options.performance)
      ? measureVisits(signal, (measurements) => {
          sendAutomatic({ ...pageFields(), ...measurements }, "performance");
        })
      : undefined;
    const move = () => {
      if (updatePage() && views) {
        // Frameworks often set the new title shortly after they change the address.
        later(signal, navigationDelay, () => {
          sendAutomatic(pageFields());
        });
      }
    };
    if (views) {
      sendAutomatic(pageFields());
    }
    const stop = observeHistory(history, (change) => {
      if (change[2]) {
        move();
      }
    });
    signal.addEventListener("abort", stop, { once: true });
    window.addEventListener(
      "popstate",
      () => {
        if (withoutHash(cleanAddress(location.href)) !== withoutHash(url)) {
          move();
        }
      },
      { signal }
    );
    observeElements(signal, (name, data, hold) => {
      sendAutomatic({ ...pageFields(), data, name }, "event", hold);
    });
  };

  const gate = consentGate((signal) => {
    current = signal;
    url = cleanAddress(location.href);
    referrer = cleanAddress(document.referrer);
    signal.addEventListener("abort", () => {
      cache = undefined;
      current = undefined;
      visits = undefined;
      identity = options.distinctId || undefined;
      reportError = undefined;
    });
    if (whenOn(options.errors)) {
      reportError = errorReporter({
        cache: () => cache,
        disabled,
        environment: options.environment || "production",
        handler,
        page: pageFields,
        post: (body, known) =>
          fetch(endpoint, {
            body,
            credentials: fetchCredentials,
            headers: {
              "Content-Type": "application/json",
              ...(known ? { "x-umami-cache": known } : undefined),
            },
            keepalive: true,
            method: "POST",
            signal,
          }),
        release: options.release || "",
        signal,
        track: work.track,
        updateCache: (next) => {
          cache = next;
        },
      });
    }
    if (options.distinctId) {
      sendAutomatic({ ...pageFields(), data: undefined }, "identify");
    }
    if (!unlessOff(options.autoTrack) || disabled()) {
      return;
    }
    if (document.readyState === "complete") {
      observePage(signal);
    } else {
      document.addEventListener("readystatechange", () => observePage(signal), {
        capture: true,
        once: true,
        signal,
      });
    }
  });

  return {
    captureException: async (error: Thrown, details?: ExceptionOptions) => {
      const report = reportError?.(error, details);
      if (report) {
        await work.track(report);
      }
    },
    consent: gate.consent,
    dispose: gate.dispose,
    flush: work.settled,
    getSession: () => ({ cache, website: websiteId }),
    identify,
    track,
  };
};

export type UmamiClient = ReturnType<typeof createClient>;

/** Start Umami without adding anything to the page's globals. */
export const createUmami = ({
  consent = true,
  ...options
}: ClientOptions): UmamiClient => {
  if (!options.websiteId?.trim()) {
    throw new TypeError("Expected a website ID");
  }
  const client = createClient(options);
  client.consent(consent);
  return client;
};

type UmamiGlobal = Pick<
  UmamiClient,
  "captureException" | "getSession" | "identify" | "track"
>;
interface Host extends Window {
  umami?: UmamiGlobal;
  umamiConfig?: Partial<UmamiOptions>;
}
const registry = createRegistry<Host, UmamiClient>();

/** Expose window.umami. Settings in window.umamiConfig fill in missing options. */
export const installUmami = (options: Partial<ClientOptions> = {}) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.umami?.track) {
      throw new Error("Umami is already installed");
    }
    const { consent = true, ...settings } = options;
    const client = createUmami({
      websiteId: "",
      ...host.umamiConfig,
      ...settings,
      consent: false,
    });
    const { captureException, getSession, identify, track } = client;
    const restore = exposeGlobal(host, "umami", {
      captureException,
      getSession,
      identify,
      track,
    });
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      restore();
    };
    client.consent(consent);
    return client;
  });
};
