import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeRoutes } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import type { observeVitals } from "@ownside/core/vitals";

import { automationProbe } from "./automation.js";
import { errorFilter, observeErrors } from "./errors.js";
import type { ErrorDetails } from "./errors.js";
import { evaluateFlags, flagStore } from "./flags.js";
import {
  observeButtons,
  observeCopies,
  observeForms,
  observeMarkedElements,
} from "./interactions.js";
import { pathMatcher } from "./patterns.js";
import { pagePath, recordedAddress, truncate } from "./payload.js";
import { createReplay, sampleKey } from "./replay.js";
import type { Replay, ReplayOptions } from "./replay.js";
import { loadSettings } from "./settings.js";
import type { SiteSettings } from "./settings.js";
import { reportVitals } from "./vitals.js";

export type { ErrorDetails } from "./errors.js";
export type { ReplayOptions } from "./replay.js";
export type { SiteSettings } from "./settings.js";

export interface RybbitOptions extends Partial<SiteSettings> {
  /** Share the page's existing vitals observer when supplied. */
  measureVitals?: typeof observeVitals | undefined;
  /** The address that serves Rybbit's API. Defaults to Rybbit's cloud. */
  analyticsHost?: string;
  /**
   * Where copied text and form activity may be observed. Pass `document` for the
   * whole page. Without it both stay off, whatever the dashboard says.
   */
  captureScope?: Node;
  /** Defaults to true. Nothing is stored or sent while consent is denied. */
  consent?: boolean;
  /** How long to wait after a navigation before reporting it, in ms. Defaults to 500. */
  debounce?: number;
  /** Report these paths as the pattern itself, for example "/users/*". */
  maskPatterns?: string[];
  /** The name of the page global and the prefix of storage keys. Defaults to "rybbit". */
  namespace?: string;
  /** Read the settings from the Rybbit dashboard. Defaults to true. */
  remoteSettings?: boolean;
  /** Record the session. Defaults to false, whatever the dashboard says. */
  sessionReplay?: boolean | ReplayOptions;
  siteId: number | string;
  /** Send no events from these paths, and record nothing there. */
  skipPatterns?: string[];
  /** A label for every event, for example the release. */
  tag?: string;
}

interface Host extends Window {
  __RYBBIT_OPTOUT__?: boolean;
}

const defaultHost = "https://app.rybbit.io/api";
const visitorLimit = 64;

const readId = (key: string) => {
  const stored = readStorage("localStorage", key);
  if (stored && stored.length <= visitorLimit) {
    return stored;
  }
  const created = crypto.randomUUID();
  writeStorage("localStorage", key, created);
  return created;
};

const linkDetails = (url: string, text: string, target: string): Fields => {
  const details = { target, text: truncate(text, 500), url };
  // Rybbit rejects larger properties.
  const excess = JSON.stringify(details).length - 2048;
  return excess > 0
    ? { ...details, url: truncate(url, Math.max(0, url.length - excess)) }
    : details;
};

const describePage = (): Fields => ({
  hostname: location.hostname,
  language: navigator.language,
  screenHeight: screen.height,
  screenWidth: screen.width,
});

/** The label as it is displayed, without hidden parts. */
const visibleText = (link: HTMLAnchorElement) =>
  // oxlint-disable-next-line unicorn/prefer-dom-node-text-content
  link.innerText || link.textContent || "";

const isOutbound = (url: string) => {
  const hostname = URL.canParse(url) ? new URL(url).hostname : "";
  return hostname !== "" && hostname !== location.hostname;
};

const createClient = (options: RybbitOptions) => {
  const { captureScope, debounce = 500, namespace = "rybbit" } = options;
  const siteId = String(options.siteId ?? "").trim();
  if (!siteId) {
    throw new TypeError("Expected a Rybbit site ID");
  }
  const host = (options.analyticsHost ?? defaultHost).replace(/\/+$/u, "");
  const keys = {
    optOut: `disable-${namespace}`,
    user: `${namespace}-user-id`,
    visitor: `${namespace}-visitor-id`,
  };
  const maskPath = pathMatcher(options.maskPatterns);
  const skipPath = pathMatcher(options.skipPatterns);
  const probe = automationProbe();
  const work = pendingWork();
  let calls: (() => void)[] = [];
  let current: AbortSignal | undefined;
  let describeError = errorFilter();
  let lastPage = "";
  let ready = false;
  let replay: Replay | undefined;
  let settings: SiteSettings | undefined;
  let started: Promise<void> | undefined;
  let user: string | undefined;
  let visitor = "";

  /** Run a call now, or after the settings have arrived. */
  const whenReady = (call: () => void) => {
    if (ready) {
      call();
    } else if (current) {
      calls.push(call);
    }
  };
  const post = async (path: string, body: Fields) => {
    if (!current) {
      return;
    }
    try {
      await fetch(`${host}/${path}`, {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        method: "POST",
        mode: "cors",
        signal: current,
      });
    } catch {
      // Rybbit does not retry events.
    }
  };

  const pageKey = () => {
    const url = new URL(location.href);
    return JSON.stringify([
      url.hostname,
      pagePath(url, settings?.trackUrlFragments ?? false),
      settings?.trackQuery ? url.search : "",
    ]);
  };

  const flags = flagStore((properties) => {
    // oxlint-disable-next-line no-use-before-define
    send("custom_event", "feature_flag_exposure", properties);
  });
  const send = (type: string, name = "", details?: Fields) => {
    if (!settings || !current) {
      return;
    }
    const url = new URL(location.href);
    const path = pagePath(url, settings.trackUrlFragments);
    if (skipPath(path) !== undefined) {
      return;
    }
    const { mask, score } = probe();
    const flagValues = flags.describe();
    const isVitals = type === "performance";
    const body: Fields = {
      ...describePage(),
      _bs: score,
      _bsm: mask,
      event_name: name,
      feature_flags: Object.keys(flagValues).length ? flagValues : undefined,
      page_title: truncate(document.title, 512),
      pathname: maskPath(path) ?? path,
      properties: details && !isVitals ? JSON.stringify(details) : undefined,
      querystring: settings.trackQuery ? url.search : "",
      referrer: truncate(document.referrer, 2048),
      site_id: siteId,
      tag: options.tag || undefined,
      type,
      user_id: user,
      visitor_id: settings.featureFlags ? visitor : undefined,
      ...(isVitals && details),
    };
    work.track(post("track", body));
  };
  const pageview = () => {
    lastPage = pageKey();
    send("pageview");
  };

  /** Evaluate the flags for the current page and user. */
  const updateFlags = async (signal: AbortSignal) => {
    if (!settings?.featureFlags) {
      return;
    }
    const url = new URL(location.href);
    const reply = await evaluateFlags(
      `${host}/site/${siteId}/feature-flags/evaluate`,
      {
        ...describePage(),
        anonymousId: visitor,
        identifiedUserId: user,
        pathname: pagePath(url, settings.trackUrlFragments),
        query: Object.fromEntries(url.searchParams),
        querystring: url.search,
        referrer: document.referrer,
      },
      signal
    );
    if (reply && !signal.aborted) {
      flags.replace(reply.flags);
      settings.featureFlags = reply.featureFlagsEnabled !== false;
    }
  };
  const refreshFlags = () => {
    if (current) {
      work.track(updateFlags(current));
    }
  };

  const sendIdentity = async (body: Fields) => {
    const signal = current;
    await post("identify", { site_id: siteId, user_id: user, ...body });
    if (signal && !signal.aborted) {
      await updateFlags(signal);
    }
  };
  const setUser = (id: string | undefined) => {
    user = id;
    writeStorage("localStorage", keys.user, id ?? null);
    replay?.setUser(id ?? "");
  };

  const reportError = (error: Error, details?: ErrorDetails) => {
    const described = describeError(error, details);
    if (described) {
      send("error", error.name || "Error", described);
    }
  };

  const reportLink = (link: HTMLAnchorElement) => {
    const { href, target } = link;
    if (isOutbound(href)) {
      const text = visibleText(link);
      send("outbound", "", linkDetails(href, text, target || "_self"));
    }
  };
  const observe = (signal: AbortSignal, active: SiteSettings) => {
    if (active.trackButtonClicks) {
      observeButtons(signal, (details) => send("button_click", "", details));
    }
    if (active.trackCopy && captureScope) {
      observeCopies(signal, captureScope, (details) =>
        send("copy", "", details)
      );
    }
    if (active.trackFormInteractions && captureScope) {
      observeForms(
        signal,
        captureScope,
        (details) => send("form_submit", "", details),
        (details) => send("input_change", "", details)
      );
    }
    if (active.trackErrors) {
      observeErrors(signal, reportError);
    }
    if (active.webVitals) {
      reportVitals(
        signal,
        (values) => send("performance", "web-vitals", values),
        options.measureVitals
      );
    }
    observeMarkedElements(
      signal,
      (name, details) => send("custom_event", name, details),
      active.trackOutbound ? reportLink : undefined
    );
    if (active.trackSpa) {
      let cancel: (() => void) | undefined;
      const update = () => {
        if (pageKey() !== lastPage) {
          pageview();
        }
      };
      observeRoutes(signal, ["push", "replace", "pop", "hash"], () => {
        cancel?.();
        if (debounce > 0) {
          cancel = later(signal, debounce, update);
        } else {
          update();
        }
        refreshFlags();
        replay?.flush();
      });
    }
  };

  const prepareReplay = (signal: AbortSignal) => {
    const { sessionReplay } = options;
    if (sessionReplay) {
      replay = createReplay(
        signal,
        sessionReplay === true ? {} : sessionReplay,
        {
          address: `${host}/session-replay/record/${siteId}`,
          leaveDelay: Math.max(500, debounce),
          signalMask: () => probe().mask,
          track: work.track,
          url: () =>
            recordedAddress(new URL(location.href), {
              fragments: settings?.trackUrlFragments ?? false,
              maskPath,
              query: settings?.trackQuery ?? false,
              skipPath,
            }),
        }
      );
      replay.setUser(user ?? "");
    }
  };

  const start = async (signal: AbortSignal) => {
    const address =
      options.remoteSettings === false
        ? undefined
        : `${host}/site/tracking-config/${siteId}`;
    const loaded = await loadSettings(address, options, signal);
    if (signal.aborted) {
      return;
    }
    settings = loaded;
    user = readStorage("localStorage", keys.user) || undefined;
    if (loaded.featureFlags) {
      visitor = readId(keys.visitor);
      await updateFlags(signal);
      if (signal.aborted) {
        return;
      }
    }
    lastPage = pageKey();
    prepareReplay(signal);
    observe(signal, loaded);
    ready = true;
    for (const call of calls.splice(0)) {
      call();
      // A callback can withdraw consent, which also discards the calls after it.
      if (signal.aborted) {
        return;
      }
    }
    replay?.start();
    if (loaded.autoTrackPageview) {
      pageview();
    }
  };

  const gate = consentGate((signal) => {
    const page: Host = window;
    if (
      page.__RYBBIT_OPTOUT__ ||
      readStorage("localStorage", keys.optOut) !== null
    ) {
      return;
    }
    current = signal;
    describeError = errorFilter();
    signal.addEventListener("abort", () => {
      calls = [];
      current = undefined;
      flags.replace({});
      ready = false;
      replay = undefined;
      settings = undefined;
      user = undefined;
    });
    started = start(signal);
  });

  const api = {
    /** Forget the user. */
    clearUserId: () =>
      whenReady(() => {
        setUser(undefined);
        refreshFlags();
      }),
    error: (error: Error, details?: ErrorDetails) =>
      whenReady(() => reportError(error, details)),
    event: (name: string, properties: Fields = {}) =>
      whenReady(() => {
        if (name && isText(name)) {
          send("custom_event", name, properties);
        }
      }),
    /** Read a feature flag. The first use of each value is reported. */
    flag: (name: string, fallback?: Value) => flags.value(name, fallback),
    flagPayload: (name: string, fallback?: Value) =>
      flags.payload(name, fallback),
    flagPayloads: () => flags.payloads(),
    flags: () => flags.values(),
    getUserId: () => user ?? null,
    /** Remember the user for this and later visits, and add traits to their profile. */
    identify: (id: string, traits?: Fields) =>
      whenReady(() => {
        const userId = isText(id) ? id.trim() : "";
        if (userId) {
          setUser(userId);
          work.track(sendIdentity({ is_new_identify: true, traits }));
        }
      }),
    isSessionReplayActive: () => replay?.active ?? false,
    /** Run a function after the settings and feature flags have loaded. */
    onReady: (task: () => void) => whenReady(task),
    pageview: () => whenReady(pageview),
    /** Add traits to a user who is already identified. */
    setTraits: (traits: Fields) =>
      whenReady(() => {
        if (user && traits) {
          work.track(sendIdentity({ is_new_identify: false, traits }));
        }
      }),
    startSessionReplay: () => whenReady(() => replay?.start()),
    stopSessionReplay: () => whenReady(() => replay?.stop()),
    trackOutbound: (url: string, text = "", target = "_self") =>
      whenReady(() => send("outbound", "", linkDetails(url, text, target))),
  };
  const client = {
    ...api,
    /** A refusal also removes the stored user and visitor, including those of earlier visits. */
    consent(granted: boolean) {
      gate.consent(granted);
      if (!granted) {
        for (const key of [keys.user, keys.visitor]) {
          writeStorage("localStorage", key, null);
        }
        writeStorage("sessionStorage", sampleKey, null);
      }
    },
    dispose: gate.dispose,
    /** Send recorded events and wait for requests in progress. */
    async flush() {
      await started;
      replay?.flush();
      await work.settled();
    },
  };
  return {
    client,
    /** Starting without consent is not a refusal, so it deletes nothing. */
    open: () => gate.consent(options.consent ?? true),
  };
};
export type RybbitClient = ReturnType<typeof createClient>["client"];

/** Start Rybbit without adding anything to the page's globals. */
export const createRybbit = (options: RybbitOptions): RybbitClient => {
  const { client, open } = createClient(options);
  open();
  return client;
};

type PageApi = Omit<
  RybbitClient,
  "consent" | "dispose" | "flush" | "onReady"
> & {
  onReady: (task: (api: PageApi) => void) => void;
};
type Globals = Window & Record<string, PageApi | undefined>;
const registries = new Map<
  string,
  ReturnType<typeof createRegistry<Globals, RybbitClient>>
>();

/** Expose window.rybbit, or another namespace, for existing page code. */
export const installRybbit = (options: RybbitOptions) => {
  const { namespace = "rybbit" } = options;
  const registry =
    registries.get(namespace) ?? createRegistry<Globals, RybbitClient>();
  registries.set(namespace, registry);
  const globals = Object.assign<Window, Record<string, PageApi | undefined>>(
    window,
    {}
  );
  return installOnce(registry, globals, () => {
    if (globals[namespace]) {
      throw new Error(`window.${namespace} is already in use`);
    }
    const { client, open } = createClient(options);
    const {
      consent: _consent,
      dispose,
      flush: _flush,
      onReady,
      ...methods
    } = client;
    const api: PageApi = {
      ...methods,
      onReady: (task) => onReady(() => task(api)),
    };
    const restore = exposeGlobal(globals, namespace, api);
    client.dispose = () => {
      dispose();
      restore();
    };
    open();
    return client;
  });
};
