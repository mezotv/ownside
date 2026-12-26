import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeRoutes } from "@ownside/core/page";
import { writeStorage } from "@ownside/core/storage";
import { tryBeacon } from "@ownside/core/transport";

import {
  campaignQuery,
  explicitLocation,
  externalReferrer,
  optOutKey,
  pageHost,
  pageLocation,
  trackingAllowed,
} from "./page.js";
import type {
  CollectorFields,
  EventPayload,
  FathomOptions,
  PageViewOptions,
} from "./types.js";

export type {
  CollectorFields,
  EventPayload,
  FathomOptions,
  PageViewOptions,
} from "./types.js";

export interface ClientOptions extends FathomOptions {
  consent?: boolean;
}

const defaultEndpoint = "https://cdn.usefathom.com/";
const longestVisit = 1800;
const navigationEvent = "locationchangefathom";

const encode = (fields: CollectorFields) =>
  Object.entries({ ...fields, cid: Math.floor(Math.random() * 1e8) + 1 })
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`
    )
    .join("&");

// Fathom confirms a visitor's choice with a dialog, and pages build buttons around it.
const tell = (message: string) => {
  // oxlint-disable-next-line no-alert -- The dialog is part of the public behavior.
  window.alert(message);
};

const loadImage = async (url: string) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const image = new Image();
  const finish = () => resolve(null);
  image.addEventListener("load", finish, { once: true });
  image.addEventListener("error", finish, { once: true });
  image.src = url;
  await promise;
};

interface Visit {
  fields: CollectorFields;
  startedAt: number;
}

const createClient = (options: FathomOptions) => {
  const { auto = true, endpoint = defaultEndpoint, spa = "off" } = options;
  const work = pendingWork();
  let visit: Visit | undefined;

  let running = false;
  const allowed = () => running && trackingAllowed(options);
  const address = (fields: CollectorFields) => `${endpoint}?${encode(fields)}`;

  const send = (fields: CollectorFields) => {
    if (allowed()) {
      // Text that cannot be encoded throws here, before flush() counts the image.
      const url = address(fields);
      work.track(loadImage(url));
    }
  };
  const beacon = (fields: CollectorFields) => {
    if (allowed()) {
      tryBeacon(address(fields));
    }
  };

  /** Report the time spent on the page that is about to be replaced or hidden. */
  const depart = () => {
    if (!visit || !allowed()) {
      return;
    }
    const { fields, startedAt } = visit;
    visit = undefined;
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    if (seconds > 0) {
      beacon({ dp: 1, ...fields, d: Math.min(seconds, longestVisit) });
    }
  };

  const pageFields = () => {
    const page = pageLocation(options);
    const host = pageHost(page);
    return {
      h: host,
      p: page.pathname || "/",
      qs: campaignQuery(location.search),
      r: externalReferrer(host),
    };
  };

  const api = {
    beacon,
    blockTrackingForMe() {
      tell(
        writeStorage("localStorage", optOutKey, "true")
          ? "You have blocked Fathom for yourself on this website."
          : "Your browser doesn't support localStorage."
      );
    },
    enableTrackingForMe() {
      if (writeStorage("localStorage", optOutKey, null)) {
        tell("Fathom has been enabled for this website.");
      }
    },
    isTrackingEnabled: () => allowed(),
    send,
    setSite(site: string) {
      api.siteId = site;
    },
    siteId: options.site,
    trackEvent(name: string, payload: EventPayload = {}) {
      const body = JSON.stringify(payload);
      beacon({ ...pageFields(), name, payload: body, sid: api.siteId });
    },
    trackGoal(code: string, cents?: number) {
      beacon({ ...pageFields(), gcode: code, gval: cents, sid: api.siteId });
    },
    trackPageview({ referrer, url }: PageViewOptions = {}) {
      const page =
        url === undefined ? pageLocation(options) : explicitLocation(url);
      if (!page.host) {
        return;
      }
      const host = pageHost(page);
      const fields = {
        h: host,
        p: (page.pathname || "/") + (spa === "hash" ? page.hash : ""),
        qs: campaignQuery(location.search),
        r: referrer || externalReferrer(host),
        sid: api.siteId,
      };
      send(fields);
      if (running) {
        visit = { fields, startedAt: Date.now() };
      }
    },
  };

  const navigate = () => {
    depart();
    // Pages may wrap this method, so look it up for each navigation.
    api.trackPageview();
  };

  const gate = consentGate((signal) => {
    running = true;
    signal.addEventListener("abort", () => {
      running = false;
      visit = undefined;
    });
    if (spa === "hash") {
      observeRoutes(signal, ["hash"], navigate);
    } else if (spa !== "off") {
      // The vendor announces navigation with these events. Pages can also send them.
      window.addEventListener(navigationEvent, navigate, { signal });
      observeRoutes(signal, ["push", "pop"], (kind) => {
        if (kind === "push") {
          window.dispatchEvent(new Event("pushstate"));
        }
        window.dispatchEvent(new Event(navigationEvent));
      });
    }
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          depart();
        }
      },
      { signal }
    );
    window.addEventListener("pagehide", depart, { signal });
    if (!auto) {
      return;
    }
    if ("prerendering" in document && document.prerendering) {
      document.addEventListener(
        "prerenderingchange",
        () => api.trackPageview(),
        { once: true, signal }
      );
    } else {
      later(signal, 0, () => api.trackPageview());
    }
  });

  return { ...gate, api, flush: work.settled };
};

const connect = (options: FathomOptions) => {
  const { api, consent, dispose, flush } = createClient(options);
  return { api, handle: Object.assign(api, { consent, dispose, flush }) };
};

/** Start Fathom without adding anything to the page's globals. */
export const fathomAnalytics = ({
  consent = true,
  ...options
}: ClientOptions) => {
  if (!options.site?.trim()) {
    throw new TypeError("Expected a site ID");
  }
  const { handle } = connect(options);
  handle.consent(consent);
  return handle;
};

export type FathomClient = ReturnType<typeof fathomAnalytics>;

interface Host extends Window {
  fathom?: FathomClient;
}
const installations = createRegistry<Host, FathomClient>();

/** Expose window.fathom for existing page code. */
export const installFathom = (options: ClientOptions) => {
  const host: Host = window;
  return installOnce(installations, host, () => {
    const client = fathomAnalytics({ ...options, consent: false });
    const restore = exposeGlobal(host, "fathom", client);
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      restore();
    };
    client.consent(options.consent ?? true);
    return client;
  });
};
