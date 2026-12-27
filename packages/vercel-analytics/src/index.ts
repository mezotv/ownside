import {
  consentGate,
  exposeGlobal,
  installOnce,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeHistory } from "@ownside/core/navigation";
import { textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { attributionStore } from "./attribution.js";
import type { Subject } from "./attribution.js";
import { createLog, tooLong } from "./debug.js";
import { collectFlags } from "./flags.js";
import type {
  AnalyticsCommand,
  AnalyticsEvent,
  AnalyticsOptions,
  EndpointName,
  EventOptions,
  EventProps,
  PageView,
} from "./types.js";

export type {
  AnalyticsCommand,
  AnalyticsEvent,
  AnalyticsOptions,
  BeforeSend,
  EventOptions,
  EventProps,
  Flags,
  PageView,
} from "./types.js";

export const scriptVersion = "0.1.3";
const ownEndpoint = "/_vercel/insights";

const isBot = () =>
  navigator.webdriver || navigator.userAgent.includes("Headless");

/** Show the framework's path instead of a rewritten one. Its query belongs to the old address. */
const pageAddress = (path: string | undefined) => {
  const url = new URL(location.href);
  if (!path || url.pathname === path) {
    return location.href;
  }
  url.pathname = path;
  url.search = "";
  return url.href;
};

const withData = (data: Value): Pick<AnalyticsEvent, "__cdp"> =>
  data === undefined ? {} : { __cdp: data };

const request = async (signal: AbortSignal, url: string, init: RequestInit) => {
  try {
    await fetch(url, { ...init, keepalive: true, signal });
  } catch {
    // Vercel does not retry requests.
  }
};

const createClient = (
  options: AnalyticsOptions,
  queued: AnalyticsCommand[] = []
) => {
  const { debug = false } = options;
  const attribution = attributionStore();
  const log = createLog(debug);
  const work = pendingWork();
  const enabled = debug || !isBot();
  let { beforeSend } = options;
  let current: AbortSignal | undefined;
  let firstView = true;
  let path: string | undefined;
  let route: string | undefined;

  const endpointFor = (name: EndpointName) =>
    options.endpoints?.[name] ?? `${options.endpoint ?? ownEndpoint}/${name}`;

  const post = async (name: EndpointName, body: Fields) => {
    if (debug) {
      log(`[${name}]`, body);
    } else if (current) {
      await request(current, endpointFor(name), {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
    }
  };

  /** Vercel sends views and events after the current task, so identify calls overtake them. */
  const postNext = async (name: EndpointName, body: Fields) => {
    await Promise.resolve();
    await post(name, body);
  };

  /** Let the page edit or drop an event. A failing handler drops it too. */
  const review = (event: AnalyticsEvent) => {
    if (!beforeSend) {
      return event;
    }
    try {
      const edited = beforeSend(event);
      if (edited === false || edited === null) {
        log("beforeSend dropped an event", event);
        return;
      }
      return edited ?? event;
    } catch (error) {
      globalThis.reportError?.(error);
    }
  };
  const describe = (url: string): Fields => ({
    o: url,
    sdkn: options.sdkName,
    sdkv: options.sdkVersion,
    sv: scriptVersion,
    ...(route && { dp: route }),
  });

  const send = (
    event: Omit<AnalyticsEvent, "url">,
    withReferrer: boolean,
    { flags, __cdp }: EventOptions = {}
  ) => {
    const reviewed = review({
      ...event,
      url: pageAddress(path),
      ...withData(__cdp),
    });
    // The handler may have withdrawn consent.
    if (!reviewed || !current) {
      return;
    }
    const { referrer } = document;
    const body = describe(reviewed.url);
    if (withReferrer && !referrer.includes(location.host)) {
      body.r = referrer;
    }
    Object.assign(body, attribution.describe());
    const payload = reviewed.payload ?? event.payload;
    if (event.type === "event" && payload) {
      body.en = payload.name;
      body.ed = payload.data;
    }
    const complete = {
      ...body,
      f: collectFlags(flags),
      ...withData(reviewed.__cdp),
    };
    work.track(
      postNext(event.type === "pageview" ? "view" : "event", complete)
    );
  };

  const track = (name: string, data?: EventProps, extra?: EventOptions) => {
    if (current && !(debug && tooLong(log, name, data))) {
      send({ payload: { data, name }, type: "event" }, true, extra);
    }
  };
  const pageview = (view: PageView = {}) => {
    path = view.path || path;
    route = view.route || route;
    if (current) {
      // Navigation within the page has no referrer.
      send({ type: "pageview" }, firstView, { __cdp: view.__cdp });
      firstView = false;
    }
  };

  const attribute = (
    name: "group" | "identify",
    subject: Subject,
    id: string,
    traits?: EventProps,
    extra?: Pick<EventOptions, "__cdp">
  ) => {
    if (!current || !id) {
      return;
    }
    const reviewed = review({
      payload: { data: { ...traits, [subject]: id }, name },
      type: "event",
      url: pageAddress(path),
      ...withData(extra?.__cdp),
    });
    if (!reviewed || !current) {
      return;
    }
    const { [subject]: edited, ...details } = reviewed.payload?.data ?? {};
    const finalId = textOf(edited);
    if (!finalId || (debug && tooLong(log, finalId, details))) {
      return;
    }
    const changed = attribution.set(subject, finalId, details);
    if (!changed && reviewed.__cdp === undefined) {
      log(`[${name}] unchanged`);
      return;
    }
    work.track(
      post(name, {
        ...describe(reviewed.url),
        ...attribution.describe(),
        en: name,
        ...(Object.keys(details).length && { ed: details }),
        ...withData(reviewed.__cdp),
      })
    );
  };
  const identify = (
    userId: string,
    traits?: EventProps,
    extra?: Pick<EventOptions, "__cdp">
  ) => attribute("identify", "userId", userId, traits, extra);
  const group = (
    groupId: string,
    traits?: EventProps,
    extra?: Pick<EventOptions, "__cdp">
  ) => attribute("group", "groupId", groupId, traits, extra);
  const reset = () => {
    if (current) {
      attribution.clear();
    }
  };
  const enableCookie = () => {
    if (debug) {
      log("[session]");
    } else if (current) {
      work.track(request(current, endpointFor("session"), { method: "GET" }));
    }
  };

  const run = (...[name, value]: AnalyticsCommand) => {
    if (name === "beforeSend") {
      beforeSend = value;
    } else if (name === "enableCookie") {
      enableCookie();
    } else if (name === "reset") {
      reset();
    } else if (name === "event" && value) {
      // Data on the command replaces data in its options.
      const { __cdp, data, name: eventName, options: extra } = value;
      track(eventName, data, { __cdp, flags: extra?.flags });
    } else if (name === "group" && value) {
      group(value.groupId, value.traits, { __cdp: value.__cdp });
    } else if (name === "identify" && value) {
      identify(value.userId, value.traits, { __cdp: value.__cdp });
    } else if (name === "pageview" && value) {
      pageview(value);
    }
  };
  const drain = () => {
    for (const command of queued.splice(0)) {
      run(...command);
    }
  };

  const observePages = (signal: AbortSignal) => {
    let { pathname } = location;
    const navigate = (next: string) => {
      const changed = next !== pathname;
      ({ pathname } = location);
      if (changed) {
        send({ type: "pageview" }, false);
      }
    };
    const stop = observeHistory(history, (args, method) => {
      if (method === "pushState") {
        // Vercel resolves relative addresses against the root of the site.
        const { 2: target } = args;
        navigate(target ? new URL(target, location.origin).pathname : pathname);
      }
    });
    signal.addEventListener("abort", stop);
    window.addEventListener("popstate", () => navigate(location.pathname), {
      signal,
    });
  };

  const gate = consentGate((signal) => {
    if (!enabled) {
      return;
    }
    current = signal;
    firstView = true;
    signal.addEventListener("abort", () => {
      current = undefined;
    });
    drain();
    if (!options.disableAutoTrack && !signal.aborted) {
      send({ type: "pageview" }, true);
      observePages(signal);
    }
  });

  const client = {
    /** A refusal also forgets the user and group, including those of earlier visits. */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        attribution.clear();
      }
    },
    dispose: gate.dispose,
    /** Ask the collector to set its session cookie. */
    enableCookie,
    /** Wait for requests in progress. */
    flush: work.settled,
    group,
    identify,
    /** Report a page view, and use its route and path for later events. */
    pageview,
    /** Forget the user and group. */
    reset,
    /** Replace the handler that edits or drops events. */
    setBeforeSend(handler: AnalyticsOptions["beforeSend"]) {
      beforeSend = handler;
    },
    track,
  };
  // Starting without consent is not a refusal, so it deletes nothing.
  gate.consent(options.consent ?? true);
  // Without consent this keeps settings such as beforeSend and drops events.
  drain();
  return { client, run };
};

/** Start Vercel Web Analytics without adding anything to the page's globals. */
export const createVercelAnalytics = (options: AnalyticsOptions = {}) =>
  createClient(options).client;
export type AnalyticsClient = ReturnType<typeof createVercelAnalytics>;

interface Host extends Window {
  va?: (...command: AnalyticsCommand) => void;
  vai?: boolean;
  vaq?: AnalyticsCommand[];
}
const registry = createRegistry<Host, AnalyticsClient>();

/** Take over `window.va` and run the commands that the page already queued. */
export const installVercelAnalytics = (options: AnalyticsOptions = {}) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.vai) {
      throw new Error("Vercel Web Analytics is already installed");
    }
    const { client, run } = createClient(options, host.vaq);
    const restore = [
      exposeGlobal(host, "vai", true),
      exposeGlobal(host, "va", run),
    ];
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      for (const undo of restore) {
        undo();
      }
    };
    return client;
  });
};
