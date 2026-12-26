import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";

import { emailHashes, hashEmbedded, maskEmails, protect } from "./emails.js";
import type { EmailHash, EmailHashes } from "./emails.js";
import { StepError, sampledReports } from "./failures.js";
import {
  cookieDomain,
  decisionIds,
  forgetIdentity,
  partnerIdentifier,
  saveSyncState,
  syncState,
  visitorId,
} from "./identity-storage.js";
import { isText, parseObject } from "./json.js";
import type { JsonObject } from "./json.js";
import { syncPartners } from "./partner-sync.js";
import { readPrivacy } from "./privacy.js";
import type { PrivacySignals } from "./privacy.js";

const base = "https://api.vector.co/pixel/phoenix";
const distributor = "did-006l";
const version = "v3.21.0";
const syncDelay = 250;
const collectDelay = 1000;
const attempts = 4;
const emailFields = new Set(["email", "emailhash", "hash", "hashedemail"]);
const itemFields = new Set(["items", "itemids"]);
/** First-party copies of other vendors' visitor IDs that LiveIntent matches on. */
const partnerNames = [
  "_sharedid",
  "dsq__s",
  "trc_cookie_storage",
  "gup_anonid",
  "_li_uuid",
  "hid",
  "_parrable_id",
  "tmguid",
  "ajs_user_id",
  "globalTI_SID",
  "muuid",
  "dsq__u",
  "dtm_token",
  "_shopify_y",
  "_pubcid",
  "IXWRAPPERLiveIntentIp",
  "s_vi",
  "_fbp",
  "_aalyticsuid",
  "s_ecid",
];

export interface ResolveOptions {
  [name: string]: string | string[] | undefined;
  resolve?: string[];
}
interface CollectorBus {
  eventBus?: { once?: (name: string, notify: () => void) => void };
}
interface CollectorHost extends Window {
  liQ_instances?: CollectorBus[];
}

const base64Url = (value: string) => {
  const bytes = new TextEncoder().encode(value);
  return btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

class Query {
  private readonly pairs: [string, string][] = [];
  add(name: string, value: string | undefined) {
    if (name && value) {
      this.pairs.push([protect(name), protect(value)]);
    }
    return this;
  }
  encoded(name: string, value: string | undefined) {
    if (value) {
      this.pairs.push([name, base64Url(protect(value))]);
    }
    return this;
  }
  toString() {
    return this.pairs
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join("&");
  }
}

const get = (signal: AbortSignal, url: string, agent?: string) => {
  const { promise, reject, resolve } = Promise.withResolvers<JsonObject>();
  const xhr = new XMLHttpRequest();
  const cancel = () => xhr.abort();
  xhr.open("GET", url);
  xhr.timeout = 5000;
  xhr.withCredentials = true;
  if (agent) {
    xhr.setRequestHeader("X-LI-Provided-User-Agent", agent);
  }
  xhr.addEventListener("loadend", () => {
    signal.removeEventListener("abort", cancel);
    if (xhr.status >= 200 && xhr.status < 300 && !signal.aborted) {
      resolve(parseObject(xhr.responseText || "{}"));
    } else {
      reject(
        new StepError(
          "RequestError",
          `Failed sending request to url ${url}`,
          new StepError(
            "XhrRequestError",
            `Error during XHR call: ${xhr.status}, url: ${url}`
          )
        )
      );
    }
  });
  signal.addEventListener("abort", cancel, { once: true });
  xhr.send();
  return promise;
};

const pageAddress = () => {
  try {
    return window.top?.location.href || location.href;
  } catch {
    return document.referrer || location.href;
  }
};
const pageReferrer = () => {
  try {
    return window.top?.document.referrer;
  } catch {
    // A parent on another origin does not reveal its referrer.
  }
};

const alreadyCollecting = (host: CollectorHost) => {
  let collected = false;
  const notify = () => {
    collected = true;
  };
  for (const instance of host.liQ_instances ?? []) {
    instance.eventBus?.once?.("pre_lips", notify);
  }
  return collected;
};
/** Tell other LiveIntent tags on the page that this visit is already reported. */
const announce = (host: CollectorHost, signal: AbortSignal) => {
  if (alreadyCollecting(host)) {
    return;
  }
  const instance: CollectorBus = {
    eventBus: {
      once: (name, notify) => {
        if (name === "pre_lips") {
          notify();
        }
      },
    },
  };
  host.liQ_instances ??= [];
  host.liQ_instances.push(instance);
  signal.addEventListener(
    "abort",
    () => {
      const index = host.liQ_instances?.indexOf(instance) ?? -1;
      if (index !== -1) {
        host.liQ_instances?.splice(index, 1);
      }
      if (host.liQ_instances?.length === 0) {
        delete host.liQ_instances;
      }
    },
    { once: true }
  );
};

interface Device {
  ipv4?: string;
  ipv6?: string;
  userAgent?: string;
}

/** The state derived from one set of privacy signals. */
interface Identity {
  decisions: string[];
  domain: string;
  extracted: EmailHashes[];
  partners: [string, string][];
  privacy: PrivacySignals;
  visitor: string | undefined;
}
const readIdentity = (
  privacy: PrivacySignals,
  query: URLSearchParams,
  partnerIds: boolean
): Identity => {
  const domain = cookieDomain();
  const extracted = new Map<string, EmailHashes>();
  const partners: Identity["partners"] = [];
  for (const name of partnerIds ? partnerNames : []) {
    const saved = partnerIdentifier(name);
    if (saved) {
      const { found, value } = hashEmbedded(saved);
      partners.push([name, value]);
      for (const digests of found) {
        extracted.set(digests.md5, digests);
      }
    }
  }
  return {
    decisions: decisionIds(query, domain),
    domain,
    extracted: [...extracted.values()],
    partners,
    privacy,
    visitor: visitorId(domain),
  };
};

const addPrivacy = (query: Query, { gdpr, gpp, usp }: PrivacySignals) => {
  const applies = gdpr?.applies;
  return query
    .add("us_privacy", usp)
    .add("gdpr", applies === undefined ? undefined : String(Number(applies)))
    .add("gdpr_consent", gdpr?.text)
    .add("gpp_s", gpp?.text)
    .add("gpp_as", gpp?.sections.join(","));
};

const limited = (event: JsonObject) =>
  Object.fromEntries(
    Object.entries(event).map(([name, value]) => [
      name,
      itemFields.has(name.toLowerCase()) && Array.isArray(value)
        ? value.slice(0, 10)
        : value,
    ])
  );

const bake = (urls: JsonObject["bakers"], time: number) => {
  for (const url of Array.isArray(urls) ? urls : []) {
    if (isText(url) && url.startsWith("https://")) {
      new Image().src = `${url}?dtstmp=${time}`;
    }
  }
};

/**
 * Vector resolves visitors through LiveIntent, using its own domain as the proxy.
 * This client covers the parts of that protocol that Vector's distributor uses.
 */
export const liveIntent = (
  signal: AbortSignal,
  settings: { partnerIds: boolean; partnerSync: boolean },
  host: CollectorHost = window
) => {
  const address = new URL(pageAddress());
  const referrer = pageReferrer();
  const canonical =
    document.querySelector("link[rel='canonical']")?.getAttribute("href") ??
    undefined;
  const pageView = randomId();
  const provided: EmailHash[] = [];
  let device: Device = {};
  let identity: Identity | undefined;
  let domain: string | undefined;
  let queued = 0;
  let autoCollected = false;
  let synced = false;

  const report = (failure: StepError) => {
    const page = new URL(address);
    page.search = "";
    for (const text of signal.aborted ? [] : sampledReports(failure)) {
      const query = new Query()
        .add("tv", version)
        .add("refr", referrer)
        .add("pu", page.href)
        .add("did", distributor)
        .add("wpn", "lc-bundle")
        .encoded("ae", text);
      new Image().src = `${base}/rp/p?${query}`;
    }
  };
  const sync = () => {
    if (!identity || synced) {
      return;
    }
    synced = true;
    const { domain: site, privacy, visitor } = identity;
    const query = new Query()
      .add("duid", visitor)
      .add("ds", distributor)
      .add("euns", "1")
      .add("s", syncState());
    addPrivacy(query, privacy)
      .add("version", version)
      .add("cd", site)
      .add("pv", pageView);
    quietly(
      syncPartners(signal, `${base}/sync-container?${query}`, {
        onSilence: () =>
          report(
            new StepError(
              "SyncContainerLoadError",
              "Error while loading sync container"
            )
          ),
        save: (state) => saveSyncState(state, site),
      })
    );
  };
  const learn = (event: JsonObject) => {
    let found = false;
    for (const [name, value] of Object.entries(event)) {
      if (!found && isText(value) && emailFields.has(name.toLowerCase())) {
        const hashes = emailHashes(value);
        provided.push(...hashes);
        found = hashes.length > 0;
      }
    }
    device = {};
    for (const name of ["ipv4", "ipv6", "userAgent"] as const) {
      const value = event[name];
      if (isText(value)) {
        device[name] = value;
      }
    }
  };
  const deliver = async (
    query: string,
    time: number,
    left = attempts
  ): Promise<void> => {
    try {
      const reply = await get(
        signal,
        `${base}/rp/j?${query}`,
        device.userAgent
      );
      bake(reply.bakers, time);
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      const cause = error instanceof StepError ? error : undefined;
      report(new StepError("SendPixelError", "Failed to send pixel", cause));
      if (left > 1) {
        await deliver(query, time, left - 1);
      } else {
        report(
          new StepError(
            "SendPixelRetriesExhaustedError",
            `Failed to send pixel after all ${attempts - 1} retries`
          )
        );
        new Image().src = `${base}/rp/p?${query}`;
      }
    }
  };
  const send = async (event: JsonObject) => {
    if (!identity || signal.aborted) {
      return;
    }
    announce(host, signal);
    learn(event);
    const time = Date.now();
    const override = isText(event.pageUrl) && URL.canParse(event.pageUrl);
    const page = override ? new URL(String(event.pageUrl)) : address;
    const query = new Query()
      .add("dtstmp", String(time))
      .add("did", distributor)
      .encoded("se", maskEmails(JSON.stringify(limited(event))))
      .add("duid", identity.visitor)
      .add("tv", version)
      .add("pu", page.href);
    for (const [name, value] of identity.partners) {
      query.add(`ext_${name}`, value);
    }
    for (const { md5, sha1, sha256 } of identity.extracted) {
      query.add("scre", `${md5},${sha1},${sha256}`);
    }
    query
      .add("li_did", identity.decisions.join(","))
      .add("e", provided.map(({ value }) => value).join(","))
      .add("wpn", "lc-bundle")
      .add("wpv", version)
      .add("refr", referrer);
    addPrivacy(query, identity.privacy)
      .add("cd", identity.domain)
      .encoded("cl", canonical)
      .add("pv", pageView)
      .encoded("pip", device.ipv4)
      .encoded("pip6", device.ipv6);
    await deliver(query.toString(), time);
  };

  const adopt = (privacy: PrivacySignals) => {
    if (privacy.blocked) {
      forgetIdentity(domain ? [domain] : []);
      identity = undefined;
      provided.length = 0;
      return;
    }
    identity = readIdentity(privacy, address.searchParams, settings.partnerIds);
    ({ domain } = identity);
    if (settings.partnerSync) {
      later(signal, syncDelay, sync);
    }
    later(signal, collectDelay, () => {
      const skip = autoCollected || queued > 0 || !identity;
      autoCollected = true;
      if (!skip && !alreadyCollecting(host)) {
        send({});
      }
    });
  };
  const prepare = async () => {
    const privacy = await readPrivacy(signal, adopt);
    if (!signal.aborted) {
      adopt(privacy);
    }
  };
  const ready = prepare();

  const lookup = async ({ resolve, ...extra }: ResolveOptions) => {
    await ready;
    signal.throwIfAborted();
    if (!identity) {
      throw new Error("Blocked by consent settings");
    }
    const query = new Query()
      .add("duid", identity.visitor)
      .add("cd", identity.domain)
      .add("pu", `${address.origin}/`);
    addPrivacy(query, identity.privacy);
    const names = { md5: "m", sha1: "sh1", sha256: "sh2" };
    for (const { kind, value } of provided) {
      query.add(names[kind], value);
    }
    for (const [name, value] of identity.partners) {
      query.add(name, value);
    }
    query.encoded("pip", device.ipv4).encoded("pip6", device.ipv6);
    for (const [name, value] of Object.entries({ resolve, ...extra })) {
      for (const item of [value ?? []].flat()) {
        query.add(name, item);
      }
    }
    query.add("did", distributor);
    return await get(signal, `${base}/idex/${distributor}/any?${query}`);
  };

  const deliverAll = async (events: JsonObject[]) => {
    await ready;
    queued -= events.length;
    autoCollected = true;
    await Promise.all(events.map(send));
  };

  return {
    /** Report page or commerce events. Email values are hashed before they are sent. */
    push(...events: JsonObject[]) {
      queued += events.length;
      quietly(deliverAll(events));
    },
    ready: true,
    resolve(
      onSuccess: (result: JsonObject) => void,
      onFailure?: (error: Error) => void,
      options: ResolveOptions = {}
    ) {
      const answer = async () => {
        try {
          return await lookup(options);
        } catch (error) {
          if (error instanceof StepError) {
            report(
              new StepError(
                "ResolveIdentityError",
                "Failed to resolve identity",
                error
              )
            );
          }
          throw error;
        }
      };
      const handle = async () => onSuccess(await answer());
      quietly(handle(), onFailure);
    },
  };
};
export type LiveIntentClient = ReturnType<typeof liveIntent>;
