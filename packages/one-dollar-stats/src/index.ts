import {
  consentGate,
  exposeGlobal,
  installOnce,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeRoutes } from "@ownside/core/page";

import { openDebugPanel } from "./debug-panel.js";
import { deliver } from "./delivery.js";
import { debugMode, isBot, readEnvironment } from "./environment.js";
import {
  collectsViews,
  externalReferrer,
  pageProps,
  parseProps,
  readCampaign,
  readEither,
  resolvePath,
} from "./page.js";
import type { EventProps, OneDollarStatsOptions } from "./types.js";

export type { EventProps, OneDollarStatsOptions } from "./types.js";

export interface ClientOptions extends OneDollarStatsOptions {
  consent?: boolean;
}

const collector = "https://collector.onedollarstats.com";
const searchDepth = 3;

interface Event {
  campaign?: Record<string, string>;
  name: string;
  path: string;
  props: EventProps | undefined;
}

/** Page code can pass a path and properties, or only properties. */
const readArguments = (first?: string | EventProps, second?: EventProps) =>
  first instanceof Object
    ? { path: undefined, props: first }
    : { path: first, props: second };

/** Find the closest event name. Outside links and buttons, only look three levels up. */
const findTagged = (target: Element) => {
  const limit = target.closest("a, button") ? Infinity : searchDepth;
  let current: Element | null = target;
  let depth = 0;
  while (current && depth < limit) {
    const name = readEither(current, "event");
    if (name) {
      return { element: current, name };
    }
    current = current.parentElement;
    depth += 1;
  }
};

const createClient = (options: OneDollarStatsOptions) => {
  const { autocollect = true, hashRouting = false } = options;
  const hostname = options.hostname?.trim();
  const url = options.url || `${collector}/events`;
  const work = pendingWork();
  let current: AbortSignal | undefined;
  let lastPath: string | undefined;
  let logOutcome: ReturnType<typeof openDebugPanel> | undefined;

  const pageAddress = (path: string) => {
    const page = new URL(
      hostname ? `https://${hostname}${location.pathname}` : location.href
    );
    page.search = "";
    page.hash = "";
    if (path !== location.pathname) {
      page.pathname = path;
    }
    return page;
  };

  const send = ({ campaign = {}, name, path, props }: Event) => {
    const environment = readEnvironment();
    const debug = debugMode(options, environment);
    if (!current || (environment.local && !debug)) {
      return;
    }
    if (isBot(environment)) {
      if (debug) {
        console.log(`[One Dollar Stats] ${name} was blocked as a bot`);
      }
      return;
    }
    const page = pageAddress(path);
    const payload = {
      debug,
      e: [
        {
          h: hashRouting,
          p: props,
          r: externalReferrer(page.hostname),
          t: name,
          ts: Date.now(),
        },
      ],
      qs: Object.keys(campaign).length ? campaign : undefined,
      u: page.href.replace(/\/$/u, ""),
    };
    if (debug) {
      console.log(`[One Dollar Stats] ${name}`, payload);
    }
    const report = async (signal: AbortSignal) => {
      const sent = await deliver(signal, url, JSON.stringify(payload));
      if (!signal.aborted) {
        logOutcome?.(`${name} ${sent ? "sent" : "failed to send"}`, sent);
      }
    };
    work.track(report(current));
  };

  const event = (
    name: string,
    pathOrProps?: string | EventProps,
    details?: EventProps
  ) => {
    const { path, props } = readArguments(pathOrProps, details);
    send({ name, path: resolvePath(path, hashRouting), props });
  };

  const view = (pathOrProps?: string | EventProps, details?: EventProps) => {
    if (!current) {
      return;
    }
    const { path, props } = readArguments(pathOrProps, details);
    const resolved = resolvePath(path, hashRouting);
    if (resolved === lastPath) {
      console.warn("Ignored a page view because the path has not changed");
      return;
    }
    lastPath = resolved;
    const merged: EventProps = { ...pageProps(options.props), ...props };
    send({
      campaign: readCampaign(),
      name: "PageView",
      path: resolved,
      props: Object.keys(merged).length ? merged : undefined,
    });
  };

  const collect = () => {
    if (collectsViews(autocollect)) {
      view();
    } else {
      lastPath = undefined;
    }
  };

  const reportClick = ({ target }: MouseEvent) => {
    const tagged = target instanceof Element ? findTagged(target) : undefined;
    if (!tagged) {
      return;
    }
    const props = parseProps(readEither(tagged.element, "event-props"));
    const details = Object.keys(props).length ? props : undefined;
    const path = readEither(tagged.element, "event-path");
    event(tagged.name, path ?? details, details);
  };

  const openPanel = (signal: AbortSignal) => {
    const environment = readEnvironment();
    if (environment.local && hostname && debugMode(options, environment)) {
      logOutcome = openDebugPanel(
        signal,
        hostname,
        options.url ? undefined : `${collector}/pixel-health`
      );
    }
  };

  const gate = consentGate((signal) => {
    current = signal;
    signal.addEventListener("abort", () => {
      current = undefined;
      lastPath = undefined;
      logOutcome = undefined;
    });
    openPanel(signal);
    observeRoutes(signal, ["push", "pop"], () => {
      // Routers often update the page in the same frame.
      requestAnimationFrame(() => {
        if (!signal.aborted) {
          collect();
        }
      });
    });
    if (document.visibilityState === "visible") {
      collect();
    } else {
      document.addEventListener(
        "visibilitychange",
        () => {
          if (!lastPath && document.visibilityState === "visible") {
            collect();
          }
        },
        { signal }
      );
    }
    document.addEventListener("click", reportClick, { signal });
  });

  return {
    consent: gate.consent,
    dispose: gate.dispose,
    event,
    flush: work.settled,
    view,
  };
};

export type OneDollarStatsClient = ReturnType<typeof createClient>;

/** Start One Dollar Stats without adding anything to the page's globals. */
export const createOneDollarStats = ({
  consent = true,
  ...options
}: ClientOptions = {}): OneDollarStatsClient => {
  const client = createClient(options);
  client.consent(consent);
  return client;
};

interface Host extends Window {
  stonks?: Pick<OneDollarStatsClient, "event" | "view">;
}
const registry = createRegistry<Host, OneDollarStatsClient>();

/** Expose window.stonks for existing page code. */
export const installOneDollarStats = ({
  consent = true,
  ...options
}: ClientOptions = {}) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.stonks) {
      throw new Error("One Dollar Stats is already installed");
    }
    const client = createClient(options);
    const { event, view } = client;
    const restore = exposeGlobal(host, "stonks", { event, view });
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      restore();
    };
    client.consent(consent);
    return client;
  });
};
