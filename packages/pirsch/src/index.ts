import {
  consentGate,
  every,
  exposeGlobal,
  installOnce,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeRoutes, whenParsed } from "@ownside/core/page";
import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";

import { elementScanner } from "./elements.js";
import {
  eventBody,
  hitQuery,
  isIgnored,
  listTargets,
  sessionQuery,
} from "./page.js";
import type { EventOptions, PirschOptions } from "./types.js";

export type { EventOptions, PirschOptions } from "./types.js";

export interface ClientOptions extends PirschOptions {
  consent?: boolean;
}

type SendEvent = (name: string, details: EventOptions) => Promise<void>;

interface Host extends Window {
  pirsch?: PirschClient["event"];
  pirschClearSession?: () => void;
  pirschInit?: () => void;
  pirschNotFound?: () => void;
}

const minute = 60_000;

const send = async (
  signal: AbortSignal,
  url: string,
  method: "GET" | "POST"
) => {
  await request({ method, signal, url });
};

/** With a route, clicks and missing pages use it instead of `event`. */
const createClient = (options: PirschOptions, route?: SendEvent) => {
  const {
    eventEndpoint = "https://api.pirsch.io/event",
    hitEndpoint = "https://api.pirsch.io/hit",
    notFoundEventName = "404 Page Not Found",
    sessionEndpoint = "https://api.pirsch.io/session",
  } = options;
  const work = pendingWork();
  let current: AbortSignal | undefined;
  let ignored = false;
  let scan: (() => void) | undefined;
  let stopSession: (() => void) | undefined;

  const pageView = () => {
    if (!current || ignored) {
      return;
    }
    for (const target of listTargets(options)) {
      const url = `${hitEndpoint}?${hitQuery(options, target)}`;
      work.track(send(current, url, "GET"));
    }
  };

  const event = async (name: string, details: EventOptions = {}) => {
    if (!current) {
      return null;
    }
    if (ignored) {
      console.log(`Pirsch event: ${name} ${JSON.stringify(details)}`);
      return null;
    }
    if (!name) {
      throw new TypeError("Expected an event name");
    }
    const sent = listTargets(options).map((target) =>
      tryBeacon(eventEndpoint, eventBody(options, target, name, details))
    );
    // Pirsch settles its promise with the first dashboard.
    if (!sent[0]) {
      throw new Error("The browser did not accept the event");
    }
    return await Promise.resolve();
  };

  const automatic = async (name: string, details: EventOptions) => {
    await (route ?? event)(name, details);
  };

  /** Clicks cannot handle a refused beacon, so pass the failure to the page. */
  const report = async (name: string, details: EventOptions) => {
    try {
      await automatic(name, details);
    } catch (error) {
      globalThis.reportError(error);
    }
  };

  const startSession = (signal: AbortSignal) => {
    stopSession = every(signal, options.sessionInterval || minute, () => {
      for (const target of listTargets(options)) {
        const query = sessionQuery(options, target);
        work.track(send(signal, `${sessionEndpoint}?${query}`, "POST"));
      }
    });
  };

  const gate = consentGate((signal) => {
    current = signal;
    ignored = isIgnored(options);
    signal.addEventListener("abort", () => {
      current = undefined;
      scan = undefined;
      stopSession = undefined;
    });
    if (ignored) {
      return;
    }
    if (!options.disablePageViews) {
      if (!options.disableHistory) {
        observeRoutes(signal, ["push", "pop"], pageView);
      }
      if (document.body) {
        pageView();
      } else {
        whenParsed(signal, pageView);
      }
    }
    if (options.enableSessions) {
      startSession(signal);
    }
    scan = elementScanner(signal, options, report);
    whenParsed(signal, scan);
  });

  return {
    /** Stop the requests that keep the session alive. */
    clearSession: () => stopSession?.(),
    consent: gate.consent,
    dispose: gate.dispose,
    event,
    flush: work.settled,
    /** Report the current path as missing. */
    notFound: () =>
      automatic(notFoundEventName, {
        meta: { path: location.pathname },
        non_interactive: !options.extended,
      }),
    pageView,
    /** Track elements that were added after the page loaded. */
    scan: () => scan?.(),
  };
};

export type PirschClient = ReturnType<typeof createClient>;

const start = (
  { consent = true, ...options }: ClientOptions,
  route?: SendEvent
): PirschClient => {
  if (!options.identificationCode?.trim()) {
    throw new TypeError("Expected an identification code");
  }
  const client = createClient(options, route);
  client.consent(consent);
  return client;
};

/** Start Pirsch without adding anything to the page's globals. */
export const pirschAnalytics = (options: ClientOptions): PirschClient =>
  start(options);

const registry = createRegistry<Host, PirschClient>();

/** Expose the documented page globals for existing code. */
export const installPirsch = (options: ClientOptions) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.pirschInit) {
      throw new Error("Pirsch is already installed");
    }
    // The original calls the global for these events, and a page can wrap it.
    const client = start(
      { ...options, consent: false },
      async (name, details) => {
        await host.pirsch?.(name, details);
      }
    );
    const restore = [
      exposeGlobal(host, "pirsch", client.event),
      exposeGlobal(host, "pirschInit", client.scan),
      exposeGlobal(host, "pirschNotFound", client.notFound),
    ];
    if (options.enableSessions) {
      restore.push(
        exposeGlobal(host, "pirschClearSession", client.clearSession)
      );
    }
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      for (const undo of restore) {
        undo();
      }
    };
    client.consent(options.consent ?? true);
    return client;
  });
};
