import { isCallable } from "@ownside/core/callable";
import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeRoutes, whenParsed } from "@ownside/core/page";
import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { scrollDepth, stopwatch } from "./attention.js";
import { observeElements } from "./elements.js";
import { readStatus, trackingAllowed } from "./page.js";
import type { BeforeSend, EventProps, StatableOptions } from "./types.js";

export type { BeforeSend, EventProps, StatableOptions } from "./types.js";

export interface ClientOptions extends StatableOptions {
  consent?: boolean;
}

const defaultEndpoint = "https://statable.com/api/event";
const protocolVersion = 42;
const minute = 60_000;
/** End a visit after this long in the background. */
const hiddenLimit = 28 * minute;
/** Count a return after this long without a request as a new page view. */
const idleLimit = 30 * minute;
const shortestVisit = 2000;

const findHandler = (
  setting: StatableOptions["beforeSend"]
): BeforeSend | undefined => {
  if (!setting) {
    return;
  }
  if (isCallable(setting)) {
    return setting;
  }
  const globals = Object.assign<Window, Record<string, BeforeSend | undefined>>(
    window,
    {}
  );
  const named = globals[String(setting)];
  return isCallable(named) ? named : undefined;
};

/** Follow one page at a time and report how long the visitor stayed. */
const observeVisits = (
  signal: AbortSignal,
  sendPageView: () => boolean,
  sendEngagement: (fields: Fields) => void,
  sendHeartbeat: (fields: Fields) => void,
  lastRequest: () => number
) => {
  const clock = stopwatch();
  const depth = scrollDepth(signal);
  let active = false;
  let cancelTimeout: (() => void) | undefined;
  let ended = false;
  let path = "";
  let reported = 0;
  let timedOut = false;

  const elapsed = () => {
    const total = clock.read();
    const added = total - reported;
    reported = total;
    return { d: added, e: total };
  };
  const begin = () => {
    active = false;
    depth.start();
    clock.reset();
    clock.start();
    if (sendPageView()) {
      active = true;
      ended = false;
      reported = 0;
    }
  };
  const end = (expired = false) => {
    if (!active || ended || (clock.read() < shortestVisit && !depth.seen)) {
      return;
    }
    const fields: Fields = {
      ...elapsed(),
      h: 1,
      sd: depth.percent,
      tt: Math.round(performance.now()),
    };
    if (expired) {
      fields.to = 1;
    }
    clock.reset();
    sendEngagement(fields);
    reported = 0;
    ended = true;
  };
  const beat = (visible: boolean) => {
    if (active) {
      sendHeartbeat({ ...elapsed(), hb: 1, vis: Number(visible) });
    }
  };
  const navigate = () => {
    const { pathname } = location;
    if (pathname !== path) {
      if (path) {
        end();
      }
      path = pathname;
      begin();
    }
  };
  const show = () => {
    cancelTimeout?.();
    if (timedOut || Date.now() - lastRequest() >= idleLimit) {
      timedOut = false;
      begin();
    } else {
      beat(true);
    }
    clock.start();
  };
  const hide = () => {
    clock.pause();
    beat(false);
    cancelTimeout?.();
    if (active) {
      cancelTimeout = later(signal, hiddenLimit, () => {
        end(true);
        timedOut = true;
      });
    }
  };

  observeRoutes(signal, ["push", "replace", "pop"], navigate);
  window.addEventListener("beforeunload", () => end(), { signal });
  window.addEventListener("pagehide", () => end(), { signal });
  document.addEventListener(
    "visibilitychange",
    () => (document.visibilityState === "visible" ? show() : hide()),
    { signal }
  );
  window.addEventListener("focus", clock.start, { signal });
  window.addEventListener("blur", clock.pause, { signal });
  navigate();
};

const createClient = (options: StatableOptions) => {
  const { props, trackingApi = defaultEndpoint } = options;
  const siteId = Number(options.siteId);
  const work = pendingWork();
  let current: AbortSignal | undefined;
  let lastRequest = Date.now();
  let referrer = "";
  let visitor: string | undefined;

  const post = async (signal: AbortSignal, fields: Fields) => {
    try {
      const response = await fetch(trackingApi, {
        body: JSON.stringify(fields),
        headers: { "Content-Type": "text/plain" },
        keepalive: true,
        method: "POST",
        signal,
      });
      const uid = response.ok && parseFields(await response.text())?.uid;
      if (uid && !signal.aborted) {
        visitor = String(uid);
      }
    } catch {
      // Statable does not retry requests.
    }
  };

  const send = (name: string, fields: Fields) => {
    if (!current || !trackingAllowed()) {
      return;
    }
    lastRequest = Date.now();
    const body: Fields = {
      i: siteId,
      n: name,
      u: location.href,
      v: protocolVersion,
      ...fields,
    };
    if (visitor) {
      body.uid = visitor;
    }
    work.track(post(current, body));
  };

  const track = (name: string, details?: EventProps) => {
    // Brackets separate custom events from Statable's own.
    const reserved = name === "pageview" || name === "engagement";
    send(reserved ? name : `[${name}]`, { p: details, r: referrer });
  };

  const sendPageView = () => {
    let edited: ReturnType<BeforeSend> = props;
    const edit = findHandler(options.beforeSend);
    if (edit) {
      edited = { ...props };
      try {
        edited = edit({ ...props });
      } catch {
        // A broken handler must not lose the page view.
      }
    }
    if (edited === false) {
      return false;
    }
    send("pageview", { p: edited, r: referrer, sc: readStatus() });
    // Only the first page view has a referrer.
    referrer = "";
    return true;
  };

  const gate = consentGate((signal) => {
    current = signal;
    ({ referrer } = document);
    signal.addEventListener("abort", () => {
      current = undefined;
      visitor = undefined;
    });
    observeElements(signal, track);
    const start = () =>
      observeVisits(
        signal,
        sendPageView,
        (fields) => send("engagement", { ...fields, r: referrer }),
        (fields) => send("", fields),
        () => lastRequest
      );
    if (document.body) {
      start();
    } else {
      whenParsed(signal, start);
    }
  });

  return {
    consent: gate.consent,
    dispose: gate.dispose,
    event: track,
    flush: work.settled,
  };
};

export type StatableClient = ReturnType<typeof createClient>;

const checkSite = ({ siteId }: StatableOptions) => {
  const id = Number(siteId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new TypeError("Expected a positive site ID");
  }
};

/** Start Statable without adding anything to the page's globals. */
export const statableAnalytics = ({
  consent = true,
  ...options
}: ClientOptions): StatableClient => {
  checkSite(options);
  const client = createClient(options);
  client.consent(consent);
  return client;
};

interface Host extends Window {
  statable?: { t: StatableClient["event"] };
}
const registry = createRegistry<Host, StatableClient>();

/** Expose window.statable for existing page code. */
export const installStatable = (options: ClientOptions) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.statable) {
      throw new Error("Statable is already installed");
    }
    const client = statableAnalytics({ ...options, consent: false });
    const restore = exposeGlobal(host, "statable", { t: client.event });
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      restore();
    };
    client.consent(options.consent ?? true);
    return client;
  });
};
