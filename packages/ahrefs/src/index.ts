import {
  consentGate,
  exposeGlobal,
  installOnce,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeRoutes } from "@ownside/core/page";
import type { RouteChange } from "@ownside/core/page";
import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";

import { observeElements } from "./elements.js";
import { buildEvent, currentPage, pageAddress, version } from "./payload.js";
import { scrollEvent, scrollTracker } from "./scroll.js";
import type { AhrefsOptions, EventOptions, PageSnapshot } from "./types.js";

export type {
  AhrefsOptions,
  EventOptions,
  PropertyValue,
  ScrollOptions,
} from "./types.js";

export interface ClientOptions extends AhrefsOptions {
  consent?: boolean;
}

const defaultEndpoint = "https://analytics.ahrefs.com/api/event";
const plainText = { "Content-Type": "text/plain" };
const eventPath = /\/api\/event$/u;

const errorEndpoint = (endpoint: string) =>
  eventPath.test(endpoint)
    ? endpoint.replace(eventPath, "/api/error")
    : "https://analytics.ahrefs.com/api/error";

const withoutQuery = (address: string) => address.split(/[?#]/u, 1)[0];

const post = async (url: string, body: string, signal: AbortSignal) =>
  await request({ body, headers: plainText, signal, url });

const createClient = (options: AhrefsOptions) => {
  const endpoint = options.endpoint || defaultEndpoint;
  const failures = options.errorEndpoint || errorEndpoint(endpoint);
  const work = pendingWork();
  let current: AbortSignal | undefined;
  let scroll: ReturnType<typeof scrollTracker> | undefined;
  let tracked: string | undefined;

  // Report a failure in this package, then let the page see it as usual.
  const guard = (run: () => void) => {
    try {
      run();
    } catch (error) {
      if (current) {
        const known = error instanceof Error;
        const message = known ? error.message : String(error);
        const stack = known ? error.stack : null;
        const body = JSON.stringify({ message, stack, version });
        work.track(
          (async (signal) => {
            await post(failures, body, signal);
          })(current)
        );
      }
      throw error;
    }
  };

  const deliver = async (
    body: string,
    signal: AbortSignal,
    done: EventOptions["callback"]
  ) => {
    const { status } = await post(endpoint, body, signal);
    if (!signal.aborted) {
      done?.({ status });
    }
  };

  const send = (name: string, details?: EventOptions) => {
    const signal = current;
    if (!signal) {
      details?.callback?.();
      return;
    }
    if (name === scrollEvent) {
      console.warn(`Ignoring Event: ${scrollEvent} is reserved`);
      details?.callback?.();
      return;
    }
    const isPageView = name === "pageview";
    if (isPageView) {
      scroll?.finish();
    }
    const body = buildEvent(name, options, details);
    if (body === undefined) {
      details?.callback?.();
      return;
    }
    work.track(deliver(body, signal, details?.callback));
    if (isPageView) {
      scroll?.start(currentPage(options));
    }
  };

  // Automatic events can coincide with navigation, so they use a beacon.
  const sendAutomatic = (
    name: string,
    details: EventOptions = {},
    page?: PageSnapshot
  ) => {
    const body = current && buildEvent(name, options, details, page);
    if (body) {
      tryBeacon(endpoint, new Blob([body], { type: "text/plain" }));
    }
  };

  const viewPage = () => {
    const { href } = pageAddress(options);
    if (
      tracked === href ||
      ("prerendering" in document && document.prerendering)
    ) {
      return;
    }
    tracked = href;
    send("pageview");
  };

  const changeRoute = (kind: RouteChange) => {
    if (
      kind === "replace" &&
      options.pageViewOnReplace === "path" &&
      tracked !== undefined
    ) {
      const { href } = pageAddress(options);
      if (withoutQuery(href) === withoutQuery(tracked)) {
        tracked = href;
        return;
      }
    }
    viewPage();
  };

  const observePages = (signal: AbortSignal) => {
    observeRoutes(
      signal,
      options.pageViewOnReplace ? ["push", "pop", "replace"] : ["push", "pop"],
      (kind) => guard(() => changeRoute(kind))
    );
    document.addEventListener("prerenderingchange", () => guard(viewPage), {
      signal,
    });
    if (options.pageViewOnLoad === false) {
      tracked = pageAddress(options).href;
    } else {
      viewPage();
    }
  };

  const observeVisibility = (signal: AbortSignal) => {
    document.addEventListener(
      "visibilitychange",
      () => {
        if (tracked === undefined) {
          guard(() =>
            sendAutomatic(`x-visibilitychange-${document.visibilityState}`)
          );
        }
      },
      { signal }
    );
    document.addEventListener(
      "pagehide",
      () => guard(() => sendAutomatic("x-pagehide")),
      { signal }
    );
  };

  const gate = consentGate((signal) => {
    current = signal;
    tracked = undefined;
    signal.addEventListener("abort", () => {
      current = undefined;
      scroll = undefined;
    });
    guard(() => {
      if (options.scroll) {
        const settings = options.scroll === true ? {} : options.scroll;
        scroll = scrollTracker(signal, settings, (props, page) =>
          sendAutomatic(scrollEvent, { props }, page)
        );
      }
      if (options.autoPageViews !== false) {
        observePages(signal);
      }
      if (options.visibility) {
        observeVisibility(signal);
      }
      observeElements(signal, options, (name, details) => {
        if (name !== scrollEvent) {
          guard(() => sendAutomatic(name, details));
        }
      });
    });
  });

  return {
    consent: gate.consent,
    dispose: gate.dispose,
    flush: work.settled,
    pageView: () => guard(() => send("pageview")),
    sendEvent: (name: string, details?: EventOptions) =>
      guard(() => send(name, details)),
    version,
  };
};

export type AhrefsClient = ReturnType<typeof createClient>;

/** Start Ahrefs Web Analytics without adding anything to the page's globals. */
export const ahrefsAnalytics = ({
  consent = true,
  ...options
}: ClientOptions): AhrefsClient => {
  if (!options.key?.trim() && !options.domain?.trim()) {
    throw new TypeError("Expected a project key or domain");
  }
  const client = createClient(options);
  client.consent(consent);
  return client;
};

type AhrefsGlobal = Pick<AhrefsClient, "sendEvent" | "version">;
type Host = Record<string, AhrefsGlobal | undefined>;

export interface InstallOptions extends ClientOptions {
  /** Name of the page global. Defaults to AhrefsAnalytics. */
  instance?: string;
}

const registries = new Map<
  string,
  ReturnType<typeof createRegistry<Window, AhrefsClient>>
>();

/** Expose the documented page global and announce it with a ready event. */
export const installAhrefs = ({
  consent = true,
  instance = "AhrefsAnalytics",
  ...options
}: InstallOptions) => {
  const registry = registries.get(instance) ?? createRegistry();
  registries.set(instance, registry);
  return installOnce(registry, window, () => {
    const host = Object.assign<Window, Host>(window, {});
    if (host[instance]?.sendEvent) {
      throw new Error(`${instance} is already installed`);
    }
    const client = createClient(options);
    const { sendEvent } = client;
    const restore = exposeGlobal<Host, string>(host, instance, {
      sendEvent,
      version,
    });
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      restore();
    };
    client.consent(consent);
    document.dispatchEvent(
      new CustomEvent(`${instance}-ready`, { bubbles: true, cancelable: true })
    );
    return client;
  });
};
