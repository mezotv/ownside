import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
  pendingWork,
} from "@ownside/core/client";
import { writeCookie } from "@ownside/core/cookies";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeRoutes, whenParsed } from "@ownside/core/page";
import { fieldsOf, isText, listOf, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { consentManager } from "./consent.js";
import type { ConsentManager, ConsentManagerOptions } from "./consent.js";
import { observeDataLayer } from "./data-layer.js";
import type { DataLayerHost } from "./data-layer.js";
import { readReply, readScript } from "./replies.js";
import type { Instructions } from "./replies.js";
import { variableStore } from "./variables.js";
import type { VariableScope } from "./variables.js";

export type {
  ConsentManager,
  ConsentManagerOptions,
  Purpose,
  PurposeChoices,
} from "./consent.js";
export type { VariableScope } from "./variables.js";

export interface ZarazOptions {
  /**
   * Defaults to true. False means that the visitor has not agreed yet. Nothing is
   * sent, stored or deleted.
   */
  consent?: boolean;
  /** The consent settings of the Zaraz dashboard. They enable `zaraz.consent`. */
  consentManager?: ConsentManagerOptions;
  /** Report `window.dataLayer`. Match the dashboard's data layer setting. Defaults to false. */
  dataLayer?: boolean | { ignore: readonly string[] };
  /** The path of Zaraz on your Cloudflare zone. Defaults to "/cdn-cgi/zaraz". */
  endpoint?: string;
  /** Receives code from Zaraz tools and triggers. The package never runs it. */
  onSkippedCode?: (code: string) => void;
  /** Report client-side navigation. Match the dashboard's single page setting. Defaults to true. */
  singlePage?: boolean;
}
export type TrackCallback = () => void;
interface VariableOptions {
  scope?: VariableScope;
}
type SetArguments = [name: string, value?: Value, options?: VariableOptions];
type TrackArguments = [
  name: string,
  properties?: Fields,
  onSent?: TrackCallback,
];
interface QueuedCall {
  args: Value[];
  name: "set" | "track";
  run: () => void;
}

const navigationDelay = 100;
const settleRequests = async (requests: Instructions["requests"]) => {
  await Promise.allSettled(requests.map(({ init, url }) => fetch(url, init)));
};
const settled = async (event: Promise<void>) => {
  try {
    await event;
  } catch {
    // Zaraz does not retry events.
  }
};
const switchTool =
  (name: string) =>
  (key = "") => {
    writeCookie(name, key, "path=/");
    location.reload();
  };
/** Split a complete cookie string into its parts. */
const readCookieText = (text: string) => {
  const [pair = "", ...attributes] = text.split(";");
  const [name = ""] = pair.split("=", 1);
  return { attributes, name, value: pair.slice(name.length + 1) };
};
const storeCookie = (text: string) => {
  const { attributes, name, value } = readCookieText(text);
  writeCookie(name, value, attributes.join(";").trim());
};
const removeCookie = (text: string) => {
  const { attributes, name } = readCookieText(text);
  const kept = attributes.filter((part) => !/max-age|expires/iu.test(part));
  writeCookie(name, "", [...kept, " Max-Age=0"].join(";").trim());
};
const describePage = (): Fields => ({
  c: document.cookie,
  e: window.innerWidth,
  executed: [],
  h: screen.height,
  j: window.innerHeight,
  k: screen.colorDepth,
  l: location.href,
  n: document.characterSet,
  o: new Date().getTimezoneOffset(),
  r: document.referrer,
  t: document.title,
  w: screen.width,
  x: Math.random(),
});
const encodePage = (page: Fields) =>
  btoa(encodeURIComponent(JSON.stringify(page)));

const createClient = (options: ZarazOptions) => {
  const { dataLayer = false, singlePage = true } = options;
  const endpoint = (options.endpoint ?? "/cdn-cgi/zaraz").replace(/\/+$/u, "");
  const work = pendingWork();
  const variables = variableStore();
  const cookies = new Set<string>();
  let calls: QueuedCall[] = [];
  // The features that Zaraz has started, in the form its server expects.
  let capabilities: Fields = {};
  let current: AbortSignal | undefined;
  let listeners: Fields | undefined;
  let page: Fields = {};
  let ready = false;
  let triggers = new Map<string, string>();

  const follow = (instructions: Instructions) => {
    page.executed = [...listOf(page.executed), ...instructions.executed];
    for (const cookie of instructions.cookies) {
      storeCookie(cookie);
      cookies.add(cookie);
    }
    for (const code of instructions.skipped) {
      options.onSkippedCode?.(code);
    }
    work.track(settleRequests(instructions.requests));
  };

  const post = async (body: string, signal: AbortSignal) => {
    const init: RequestInit = {
      body,
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal,
    };
    try {
      return await fetch(`${endpoint}/t`, { ...init, keepalive: true });
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      // Browsers reject large requests that have to outlive the page.
      return fetch(`${endpoint}/t`, init);
    }
  };
  const send = async (
    name: string,
    details: Fields,
    fromBrowser = false,
    onSent?: TrackCallback
  ) => {
    const signal = current;
    if (!signal) {
      return;
    }
    page.c = document.cookie;
    const data = {
      ...(fromBrowser ? variables.consentState() : variables.all()),
      ...capabilities,
      __zarazMCListeners: listeners,
      ...details,
    };
    const body = JSON.stringify({ data, name, zarazData: page });
    const response = await post(body, signal);
    if (signal.aborted) {
      return;
    }
    page._let = Date.now();
    if (!response.ok) {
      throw new Error(`Response not ok: ${response.status}`);
    }
    if (response.status !== 204) {
      const reply = parseFields(await response.text());
      if (signal.aborted) {
        return;
      }
      follow(readReply(reply ?? {}));
    }
    onSent?.();
  };
  /** Send an event that no caller waits for. */
  const report = (...event: Parameters<typeof send>) => {
    work.track(settled(send(...event)));
  };
  const enqueue = (
    name: QueuedCall["name"],
    args: Value[],
    run: QueuedCall["run"]
  ) => {
    if (current) {
      calls.push({ args, name, run });
    }
  };

  const track = async (...event: TrackArguments) => {
    const [name, properties = {}, onSent] = event;
    if (ready) {
      const sent = send(name, properties, false, onSent);
      work.track(settled(sent));
      await sent;
    } else {
      // The server expects the arguments as JSON, which has no functions.
      const args = [name, properties, null].slice(0, event.length);
      enqueue("track", args, () => report(name, properties, false, onSent));
    }
  };
  /** The HTTP Events API documents the key that marks e-commerce events. */
  const ecommerce = (name: string, parameters: Fields = {}) =>
    track(name, { ...parameters, __zarazEcommerce: true });
  const set = (...variable: SetArguments) => {
    const [name, value, placement] = variable;
    const apply = () => variables.set(name, value, placement?.scope);
    if (ready) {
      apply();
    } else {
      const args = [name, value, { ...placement }].slice(0, variable.length);
      enqueue("set", args, apply);
    }
  };
  const spaPageview = () => {
    page.l = location.href;
    page.t = document.title;
    variables.clearPage();
    listeners = {};
    report("__zarazSPA", {});
  };
  const fulfilTrigger = (
    trigger: string,
    rule: string,
    properties: Fields = {},
    onSent?: TrackCallback
  ) => {
    const fulfilled = `${triggers.get(trigger) ?? ""}*${rule}*`;
    triggers.set(trigger, fulfilled);
    const details = { ...properties, __zarazClientTriggers: fulfilled };
    report("__zarazEmpty", details, false, onSent);
  };

  const readEntry = (entry: Fields, merged: Fields) => {
    for (const [name, value] of Object.entries(entry)) {
      set(name, value, { scope: "page" });
    }
    const { event } = entry;
    const ignored = dataLayer === true || !dataLayer ? [] : dataLayer.ignore;
    if (!isText(event) || !event || ignored.includes(event)) {
      return;
    }
    const { event: _event, ...properties } = merged;
    if (!event.startsWith("gtm.")) {
      report(event, properties);
    }
  };
  const watchPage = (signal: AbortSignal, wanted: Fields | undefined) => {
    if (dataLayer) {
      observeDataLayer(signal, readEntry);
    }
    if (singlePage) {
      let address = location.href;
      observeRoutes(signal, ["hash", "pop", "push", "replace"], (kind) => {
        const changed = location.href !== address;
        address = location.href;
        if (changed && (kind === "push" || kind === "replace")) {
          later(signal, navigationDelay, spaPageview);
        }
      });
    }
    capabilities = { __zcl_track: true };
    if (
      Object.values(wanted ?? {}).some((names) =>
        listOf(names).includes("visibilityChange")
      )
    ) {
      capabilities.__zcl_visibilityChange = true;
      document.addEventListener(
        "visibilitychange",
        () => {
          const { visibilityState: state } = document;
          const change = [{ state, timestamp: Date.now() }];
          const details = {
            __zarazClientEvent: true,
            visibilityChange: change,
          };
          report("visibilityChange", details, true);
        },
        { signal }
      );
    }
    listeners = wanted;
  };

  /** Report the page view. The server answers with instructions for its tools. */
  const load = async (signal: AbortSignal) => {
    const { dataLayer: layer }: DataLayerHost = window;
    const last = dataLayer ? fieldsOf(layer?.at(-1)) : {};
    for (const [name, value] of Object.entries(last)) {
      set(name, value, { scope: "page" });
    }
    const early = calls;
    calls = [];
    page = {
      ...describePage(),
      ...variables.stored("z_"),
      q: early.map(({ args, name }) => ({ a: args, m: name })),
    };
    let script = "";
    try {
      const response = await fetch(`${endpoint}/s.js?z=${encodePage(page)}`, {
        credentials: "include",
        referrerPolicy: "origin",
        signal,
      });
      script = response.ok ? await response.text() : "";
    } catch {
      // Later events can still arrive.
    }
    if (signal.aborted) {
      return;
    }
    const instructions = readScript(script);
    ready = true;
    // The server has already seen the early events in the request.
    for (const { name, run } of early) {
      if (name === "set") {
        run();
      }
    }
    for (const { run } of calls.splice(0)) {
      run();
    }
    delete page.q;
    watchPage(signal, instructions.listeners);
    follow(instructions);
  };

  const gate = consentGate((signal) => {
    current = signal;
    signal.addEventListener("abort", () => {
      calls = [];
      current = undefined;
      capabilities = {};
      listeners = undefined;
      page = {};
      ready = false;
      triggers = new Map();
    });
    whenParsed(signal, () => {
      work.track(load(signal));
    });
  });
  const manager = options.consentManager
    ? consentManager(options.consentManager, () => {
        work.track(track("Pageview"));
      })
    : undefined;
  return {
    /** Withdrawal removes stored variables, also from earlier pages, and the cookies that Zaraz set on this page. */
    consent(granted: boolean) {
      if (!granted) {
        variables.forget();
        for (const cookie of cookies) {
          removeCookie(cookie);
        }
        cookies.clear();
      }
      gate.consent(granted);
    },
    /** The documented `zaraz.consent` object, when `consentManager` is set. */
    consentManager: manager,
    /** Set or remove the debug key and reload the page. */
    debug: switchTool("zarazDebug"),
    dispose: gate.dispose,
    /** Send one of the documented e-commerce events, such as "Order Completed". */
    ecommerce,
    /** Wait for the first reply and for events in progress. */
    flush: work.settled,
    /** Report a trigger that you detect yourself, with the IDs from your Zaraz configuration. */
    fulfilTrigger,
    /** Set or remove the preview key and reload the page. */
    preview: switchTool("zarazPreview"),
    /** Store a variable that every later event carries. Without a value it is removed. */
    set,
    /** Report the current address as a new page. */
    spaPageview,
    /** Send an event. The promise rejects when the server answers with an error. */
    track,
  };
};
export type ZarazClient = ReturnType<typeof createClient>;

/** Send events to Zaraz on your own Cloudflare zone, without adding page globals. */
export const createCloudflareZaraz = (
  options: ZarazOptions = {}
): ZarazClient => {
  const client = createClient(options);
  if (options.consent !== false) {
    client.consent(true);
  }
  return client;
};

type PageApi = Pick<
  ZarazClient,
  | "debug"
  | "ecommerce"
  | "fulfilTrigger"
  | "preview"
  | "set"
  | "spaPageview"
  | "track"
> & { consent?: ConsentManager; showConsentModal?: () => void };
interface Host extends Window {
  zaraz?: PageApi;
}
const registry = createRegistry<Host, ZarazClient>();

/** Expose `window.zaraz` for existing page code. */
export const installCloudflareZaraz = (options: ZarazOptions = {}) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.zaraz) {
      throw new Error("Zaraz is already loaded on this page");
    }
    const client = createClient(options);
    const { consentManager: manager, debug, fulfilTrigger, preview } = client;
    const { ecommerce, set, spaPageview, track } = client;
    const api: PageApi = {
      debug,
      ecommerce,
      fulfilTrigger,
      preview,
      set,
      spaPageview,
      track,
    };
    if (manager) {
      api.consent = manager;
      api.showConsentModal = () => {
        manager.modal = true;
      };
    }
    const restore = exposeGlobal(host, "zaraz", api);
    if (options.consent !== false) {
      client.consent(true);
    }
    if (manager) {
      document.dispatchEvent(new Event("zarazConsentAPIReady"));
    }
    return {
      ...client,
      dispose() {
        client.dispose();
        restore();
      },
    };
  });
};
