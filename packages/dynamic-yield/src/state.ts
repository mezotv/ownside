import { fieldsOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { readJson } from "./replies.js";
import { scriptVersion } from "./reports.js";
import type { Runtime } from "./runtime.js";

/** Settings of the page that a new visitor state must not replace. */
const pageOwned = new Set([
  "API",
  "ServerUtil",
  "recommendationContext",
  "userActiveConsent",
]);

/** Load what the server knows of the visitor into `window.DY`, as data. */
export const createState = (runtime: Runtime) => {
  const { consent, enabled, hosts, hooks, section, session, signal } = runtime;
  const { state, storage } = runtime;
  let request: AbortController | undefined;
  let loaded = false;
  const before = new Map<string, Value>();
  signal.addEventListener(
    "abort",
    () => {
      for (const [name, value] of before) {
        if (value === undefined) {
          Reflect.deleteProperty(state, name);
        } else {
          state[name] = value;
        }
      }
    },
    { once: true }
  );

  const visitorId = () =>
    /^-?\d+/u.exec(storage.readKept("_dyid") ?? "")?.[0] ?? "0";
  const address = () => {
    const context = runtime.context();
    const values = new URLSearchParams({
      id: visitorId(),
      isSesNew: String(session.isNew),
      jsession: session.id,
      ref: document.referrer,
      scriptVersion,
    });
    if (consent.isOptedOut()) {
      values.set("noConsent", "true");
    } else {
      values.set("landingUrl", session.landing);
    }
    values.set("dyid_server", storage.readKept("_dyid_server") || "0");
    if (context) {
      values.set("ctx", JSON.stringify(context));
    }
    return `https://${hosts.st}/spa/json/${section}?${values}`;
  };

  /** With this feature, a campaign fills in the state and then says so. */
  const byCampaign = Promise.withResolvers<null>();
  const waitForCampaign = async () => {
    const earlier = { ...state };
    signal.addEventListener("abort", () => byCampaign.resolve(null), {
      once: true,
    });
    await byCampaign.promise;
    if (signal.aborted) {
      return false;
    }
    for (const [name, value] of Object.entries(state)) {
      if (!pageOwned.has(name) && value !== earlier[name]) {
        before.set(name, earlier[name]);
      }
    }
    loaded = true;
    return true;
  };
  let campaign: Promise<boolean> | undefined;

  return {
    /** `DYO.loadSTHook`: a campaign has written the visitor's state. */
    campaignLoaded: () => byCampaign.resolve(null),
    get isLoaded() {
      return loaded;
    },
    /** Resolves to false when a newer request replaced this one. */
    async load() {
      if (!loaded && enabled("LIVERAMP_COLL_INJECT")) {
        campaign ??= waitForCampaign();
        return await campaign;
      }
      request?.abort();
      const current = new AbortController();
      request = current;
      const ends = AbortSignal.any([signal, current.signal]);
      try {
        const response = await fetch(address(), {
          headers: { "Content-Type": "text/plain; charset=utf-8" },
          signal: ends,
        });
        const answer = await readJson(response, ends);
        if (ends.aborted) {
          return false;
        }
        for (const [name, value] of Object.entries(fieldsOf(answer))) {
          if (!pageOwned.has(name)) {
            if (!before.has(name)) {
              before.set(name, state[name]);
            }
            state[name] = value;
          }
        }
        loaded = true;
        return true;
      } catch (error) {
        if (!(signal.aborted || current.signal.aborted)) {
          hooks.onError?.("visitor state", String(error));
        }
        return false;
      }
    },
  };
};
export type VisitorState = ReturnType<typeof createState>;
