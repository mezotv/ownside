import {
  consentGate,
  exposeGlobal,
  installOnce,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { observeElements } from "./elements.js";
import { engagementTracker } from "./engagement.js";
import { observePages } from "./pages.js";
import { buildPayload, skipReason, version } from "./payload.js";
import type {
  EngagementPayload,
  EventOptions,
  EventPayload,
  InitOptions,
  PlausibleOptions,
} from "./types.js";

export type {
  EventOptions,
  EventPayload,
  EventResult,
  FileDownloadOptions,
  InitOptions,
  PlausibleOptions,
  Properties,
  PropertyValue,
  Revenue,
} from "./types.js";

export interface ClientOptions extends PlausibleOptions {
  consent?: boolean;
}

const defaultEndpoint = "https://plausible.io/api/event";

const createClient = (options: PlausibleOptions) => {
  const { endpoint = defaultEndpoint, logging = true } = options;
  const work = pendingWork();
  let current: AbortSignal | undefined;
  let engagement: ReturnType<typeof engagementTracker> | undefined;

  const post = async (
    signal: AbortSignal,
    payload: EventPayload | EngagementPayload,
    done?: EventOptions["callback"]
  ) => {
    try {
      const { status } = await fetch(endpoint, {
        body: JSON.stringify(payload),
        headers: { "Content-Type": "text/plain" },
        keepalive: true,
        method: "POST",
        signal,
      });
      done?.({ status });
    } catch (error) {
      if (!signal.aborted && error instanceof Error) {
        done?.({ error });
      }
    }
  };

  const skip = (reason: string, isPage: boolean, details: EventOptions) => {
    if (reason && logging) {
      console.warn(`Ignoring Event: ${reason}`);
    }
    details.callback?.();
    if (isPage) {
      engagement?.skip();
    }
  };

  const track = (name: string, details: EventOptions = {}) => {
    const signal = current;
    if (!signal) {
      details.callback?.();
      return;
    }
    const isPage = name === "pageview";
    if (isPage) {
      engagement?.leave();
    }
    const reason = skipReason(name, options);
    if (reason !== undefined) {
      skip(reason, isPage, details);
      return;
    }
    const built = buildPayload(name, details, options);
    const payload = options.transformRequest
      ? options.transformRequest(built)
      : built;
    if (!payload) {
      skip("transformRequest", isPage, details);
      return;
    }
    if (isPage) {
      engagement?.view(payload);
    }
    work.track(post(signal, payload, details.callback));
  };

  const gate = consentGate((signal) => {
    current = signal;
    signal.addEventListener("abort", () => {
      current = undefined;
      engagement = undefined;
    });
    engagement = engagementTracker(signal, ({ depth, duration, page }) => {
      const payload: EngagementPayload = {
        d: options.domain,
        e: duration,
        n: "engagement",
        sd: depth,
        u: page.u,
        v: version,
      };
      if (page.p) {
        payload.p = page.p;
      }
      if (options.hashBasedRouting) {
        payload.h = 1;
      }
      work.track(post(signal, payload));
    });
    if (options.autoCapturePageviews !== false) {
      observePages(signal, options.hashBasedRouting ?? false, () =>
        track("pageview")
      );
    }
    observeElements(signal, options, track);
  });

  return Object.assign(track, {
    consent: gate.consent,
    dispose: gate.dispose,
    flush: work.settled,
    pageView: (details?: EventOptions) => track("pageview", details),
  });
};

export type PlausibleClient = ReturnType<typeof createClient>;

/** Start Plausible without adding anything to the page's globals. */
export const plausibleAnalytics = ({
  consent = true,
  ...options
}: ClientOptions): PlausibleClient => {
  if (!options.domain?.trim()) {
    throw new TypeError("Expected a site domain");
  }
  const client = createClient(options);
  client.consent(consent);
  return client;
};

type Call = [name: string, options?: EventOptions];
interface PlausibleGlobal {
  (...args: Call): void;
  init?: (options?: InitOptions) => void;
  /** Set once a Plausible script has started. */
  l?: boolean;
  /** Options stored by the snippet's init stub. */
  o?: InitOptions;
  q?: Call[];
  s?: string;
  v?: number;
}
interface Host extends Window {
  plausible?: PlausibleGlobal;
}

export type InstalledPlausible = ReturnType<typeof createHandle>;

const createHandle = (
  host: Host,
  { consent = true, ...options }: ClientOptions
) => {
  let granted = consent;
  let client: PlausibleClient | undefined;
  const stub = host.plausible;
  const originalInit = stub?.init;
  let restore: (() => void) | undefined;

  const init = (settings: InitOptions = {}) => {
    if (client) {
      if (options.logging !== false) {
        console.warn(
          "Plausible analytics script was already initialized, skipping init"
        );
      }
      return;
    }
    const merged = { ...options, ...settings, domain: options.domain };
    client = createClient(merged);
    // Automatic page views start before the queue drains, as in the vendor script.
    client.consent(granted);
    const api: PlausibleGlobal = Object.assign(
      (...args: Call) => client?.(...args),
      { init, l: true, s: merged.lib ?? "web", v: version }
    );
    for (const args of stub?.q?.splice(0) ?? []) {
      client(...args);
    }
    restore = exposeGlobal(host, "plausible", api);
  };

  if (stub && originalInit && !stub.o) {
    // The snippet has loaded, but the page has not called init() yet.
    stub.init = init;
  } else {
    init(stub?.o);
  }
  return {
    consent(value: boolean) {
      granted = value;
      client?.consent(value);
    },
    dispose() {
      client?.dispose();
      restore?.();
      if (stub && originalInit) {
        stub.init = originalInit;
      }
    },
    async flush() {
      await client?.flush();
    },
    init,
    track: (...args: Call) => client?.(...args),
  };
};

const installations = createRegistry<Host, InstalledPlausible>();

/** Take over the snippet's stub, apply its init options and drain its queue. */
export const installPlausible = (options: ClientOptions) => {
  const host: Host = window;
  return installOnce(installations, host, () => {
    if (!options.domain?.trim()) {
      throw new TypeError("Expected a site domain");
    }
    if (host.plausible?.l) {
      throw new Error("Plausible is already installed");
    }
    return createHandle(host, options);
  });
};
