import { request } from "@ownside/core/request";
import type { Value } from "@ownside/core/values";
import { isPresent, isText, listOf, parseFields } from "@ownside/core/values";

import { Categories } from "./opt-in.js";
import type { ConsentData, OptIn } from "./opt-in.js";
import type { Page } from "./page.js";
import { randomInteger } from "./tracker-text.js";
import { addParameter } from "./visitor-address.js";
import type { createIdentities } from "./visitor-identities.js";
import { isIdentifier, visitorVersion } from "./visitor-store.js";
import type { VisitorStore } from "./visitor-store.js";
import type { VisitorSync } from "./visitor-sync.js";
import type {
  CustomerIds,
  Listener,
  ServiceResponse,
  VisitorConfig,
  VisitorField,
} from "./visitor-types.js";

const none = "NONE";
const week = 604_800;
const optOutLifetime = 7200;
export const defaultTimeout = 30_000;
export const defaultServer = "dpm.demdex.net";
type Group = "A" | "AAM" | "MC";
const groupOf: Record<VisitorField, Group> = {
  MCAAMB: "AAM",
  MCAAMLH: "AAM",
  MCAID: "A",
  MCMID: "MC",
  MCOPTOUT: "MC",
};
export type Answer = (value: string) => void;

const digits = (length: number, first: string) => {
  let text = first;
  while (text.length < length) {
    text += randomInteger(10);
  }
  return text;
};
/** A new visitor ID: 38 digits, two numbers below 2^63 with 19 digits each. */
export const newVisitorId = () =>
  [0, 1]
    .map(() => {
      const first = randomInteger(10);
      return digits(19, first === 9 ? `9${randomInteger(2)}` : String(first));
    })
    .join("");
const identifierIn = (response: ServiceResponse | string) => {
  const found = isText(response)
    ? response
    : [response.d_mid, response.visitorID, response.id, response.uuid].find(
        Boolean
      );
  const text = String(found ?? "").toUpperCase();
  if (text === "NOTARGET") {
    return none;
  }
  return text === none || isIdentifier(text) ? text : "";
};
export const answerWith = <Item>(
  reply: Listener<Item> | null | undefined,
  value: Item
) => {
  if (!reply) {
    return;
  }
  try {
    if (Array.isArray(reply)) {
      reply[1].call(reply[0], value);
    } else {
      reply(value);
    }
  } catch {
    // Code on the page must not interrupt the ID service.
  }
};

export const optOutOf = (response: ServiceResponse, known?: string) => {
  const given = listOf(response.d_optout);
  const lifetime = Math.trunc(Number(response.d_ottl));
  return {
    lifetime: Number.isNaN(lifetime) ? optOutLifetime : lifetime,
    value: known || given.join(",") || none,
  };
};

const idQuery = (group: CustomerIds, name: string) =>
  Object.entries(group).map(
    ([key, { authState, id = "" }]) =>
      `${name}=${encodeURIComponent(key)}%01${encodeURIComponent(id)}${authState ? `%01${authState}` : ""}`
  );
/** Text such as "604800" or "7d" gives its leading whole number. */
const secondsIn = (value: Value | undefined) =>
  Number(/^\s*\d+/u.exec(String(value))?.[0] ?? 0);

export interface VisitorParts {
  config: VisitorConfig;
  identities: ReturnType<typeof createIdentities>;
  optIn: OptIn;
  organization: string;
  store: VisitorStore;
  sync: VisitorSync;
}

/** Read and refresh the fields that the ID service hands out. */
export const createVisitorFields = (
  page: Page,
  { config, identities, optIn, organization, store, sync }: VisitorParts
) => {
  const { later, signal, track } = page;
  const loading = new Set<Group>();
  const timedOut: Partial<Record<Group, boolean>> = {};
  const answers = new Map<VisitorField, Answer[]>();
  const ecidListeners: Answer[] = [];
  let startedLocally: boolean | null = null;
  let triedFirstParty = false;
  let coop = config.isCoopSafe;
  let consent = "";
  let consentChanged = false;
  let consentKnown = false;

  const secure = config.loadSSL !== false;
  const secured = (plain?: string, encrypted?: string) =>
    (secure && encrypted) || plain || "";
  const server = secured(
    config.audienceManagerServer ?? defaultServer,
    config.audienceManagerServerSecure
  );
  const idServer = config.marketingCloudServer ?? defaultServer;
  const firstPartyIds = !idServer.includes(".demdex.net");
  const analyticsServer = secured(
    config.trackingServer,
    config.trackingServerSecure
  );
  const hasAnalytics = Boolean(
    config.trackingServer || config.trackingServerSecure
  );
  const ownAnalytics = () => {
    const name =
      (secure ? config.trackingServerSecure : config.trackingServer) ?? "";
    return (
      name !== "" && !name.includes("2o7.net") && !name.includes("omtrdc.net")
    );
  };
  const withoutPartners = () =>
    Boolean(
      config.idSyncDisable3rdPartySyncing || config.disableThirdPartyCookies
    );
  const permitted = () =>
    optIn.isApproved(Categories.ECID) &&
    (!(optIn.doesOptInApply && optIn.isIabContext) || consentKnown);
  const usable = () => !signal.aborted && permitted() && store.isAllowed();

  const register = (field: VisitorField, reply?: Answer) => {
    if (reply) {
      answers.set(field, [...(answers.get(field) ?? []), reply]);
    }
  };
  const respond = (field: VisitorField, value: string) => {
    const callbacks = answers.get(field) ?? [];
    answers.delete(field);
    for (const reply of callbacks) {
      reply(value);
    }
  };

  const serviceAddress = () => {
    const mid = store.get("MCMID");
    const blob = store.get("MCAAMB", true);
    const aid = store.get("MCAID");
    const adobe = server.includes("demdex.net");
    const { dataSources, nameSpaces } = identities.all();
    const coopText = coop ? "d_coop_safe=1" : "d_coop_unsafe=1";
    const query = [
      `d_visid_ver=${visitorVersion}`,
      consent && adobe && `gdpr=1&gdpr_consent=${consent}`,
      consentChanged && adobe && "d_cf=1",
      "d_rtbd=json&d_ver=2",
      !mid && firstPartyIds && "d_verify=1",
      `d_orgid=${encodeURIComponent(organization)}`,
      `d_nsid=${config.idSyncContainerID || 0}`,
      mid && `d_mid=${encodeURIComponent(mid)}`,
      withoutPartners() && "d_coppa=true",
      isPresent(coop) && coopText,
      blob && `d_blob=${encodeURIComponent(blob)}`,
      aid && aid !== none && `d_cid_ic=AVID%01${encodeURIComponent(aid)}`,
      ...idQuery(dataSources, "d_cid_ic"),
      ...idQuery(nameSpaces, "d_cid_ns"),
    ];
    return `http${secure ? "s" : ""}://${server}/id?${query.filter(Boolean).join("&")}`;
  };
  const analyticsAddress = (name: string, mid: string) => {
    const lifetime = config.cookieLifetime;
    const query = [
      `d_visid_ver=${visitorVersion}`,
      `mcorgid=${encodeURIComponent(organization)}`,
      mid && `mid=${encodeURIComponent(mid)}`,
      lifetime && `cl=${encodeURIComponent(lifetime)}`,
      withoutPartners() && "d_coppa=true",
    ];
    return `http${secure ? "s" : ""}://${name}/id?${query.filter(Boolean).join("&")}`;
  };

  /** Ask a service. A failure gives nothing, and says whether time ran out. */
  const ask = async (address: string) => {
    const stop = new AbortController();
    let late = false;
    const cancel = later(config.loadTimeout ?? defaultTimeout, () => {
      late = true;
      stop.abort();
    });
    signal.addEventListener("abort", () => stop.abort(), {
      once: true,
      signal: stop.signal,
    });
    const { status, text } = await request({
      credentials: true,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      method: "GET",
      signal: stop.signal,
      url: `${address}&ts=${Date.now()}`,
    });
    cancel();
    const response = status === 200 ? parseFields(text) : undefined;
    return { late, response };
  };
  const receiveAudience = (response: ServiceResponse) => {
    const lifetime = secondsIn(response.id_sync_ttl) || week;
    respond("MCAAMLH", sync.region(response, lifetime));
    const blob = response.d_blob || response.blob;
    if (blob) {
      store.expire("MCAAMB", lifetime);
      store.set("MCAAMB", String(blob));
    }
    respond("MCAAMB", store.get("MCAAMB") ?? "");
    if (!response.error_msg && identities.hash) {
      store.set("MCCIDH", identities.hash);
    }
  };
  const receiveAnalytics = (response: ServiceResponse | string) => {
    let aid = store.get("MCAID");
    if (!aid || config.overwriteCrossDomainMCIDAndAID) {
      aid = identifierIn(response) || none;
      if (aid !== none) {
        store.expire("MCAAMB", -1);
      }
      store.set("MCAID", aid);
    }
    respond("MCAID", aid === none ? "" : aid);
  };
  const receiveOptOut = (response: ServiceResponse) => {
    const known = usable() ? store.get("MCOPTOUT") : undefined;
    const { lifetime, value } = optOutOf(response, known);
    store.expire("MCOPTOUT", lifetime, true);
    store.set("MCOPTOUT", value);
    respond("MCOPTOUT", value);
  };
  const reachable = (field: VisitorField) =>
    !config.disableThirdPartyCalls || (field === "MCAID" && ownAnalytics());
  const service = {
    /** Fill a field without its service. Audience fields stay empty. */
    create(field: VisitorField, listener: Answer | undefined) {
      if (field === "MCMID") {
        register(field, listener);
        startedLocally = true;
        const value = newVisitorId();
        service.receive("MC", value);
        return value;
      }
      if (field === "MCAID") {
        register(field, listener);
        service.receive("A", "");
        return "";
      }
    },

    async load(field: VisitorField, group: Group, address: string) {
      const { late, response } = await ask(
        addParameter(address, "d_fieldgroup", group, 1)
      );
      if (signal.aborted) {
        return;
      }
      if (response) {
        service.receive(group, response);
        return;
      }
      if (store.get(field)) {
        return;
      }
      if (late) {
        timedOut[group] = true;
      }
      if (field === "MCMID") {
        startedLocally = true;
        service.receive(group, newVisitorId());
      } else {
        service.receive(group, group === "AAM" ? { error_msg: "timeout" } : "");
      }
    },

    /** Take the answer for one group of fields. */
    receive(group: Group, response: ServiceResponse | string) {
      if (signal.aborted) {
        return;
      }
      store.load();
      loading.delete(group);
      timedOut[group] ??= false;
      if (group === "MC") {
        service.receiveVisitor(response);
        if (!store.get("MCMID")) {
          return;
        }
      } else if (group === "A") {
        receiveAnalytics(response);
      } else if (!isText(response)) {
        receiveAudience(response);
      }
      const fields = isText(response) ? {} : response;
      if (sync.enabled()) {
        sync.process(fields);
      }
      if (!isText(response)) {
        receiveOptOut(response);
      }
    },

    receiveVisitor(response: ServiceResponse | string) {
      if (startedLocally !== true) {
        startedLocally = false;
      }
      let mid = store.get("MCMID");
      if (!mid || config.overwriteCrossDomainMCIDAndAID) {
        const given =
          !isText(response) && response.mid
            ? response.mid
            : identifierIn(response);
        if (!given && firstPartyIds && !triedFirstParty) {
          triedFirstParty = true;
          const name = secured(idServer, config.marketingCloudServerSecure);
          service.remote("MCMID", undefined, false, analyticsAddress(name, ""));
          return;
        }
        if (!given) {
          startedLocally = true;
        }
        mid = given || newVisitorId();
        store.set("MCMID", mid);
      }
      if (!isText(response)) {
        if (
          response.d_region ||
          response.dcs_region ||
          response.d_blob ||
          response.blob
        ) {
          service.receive("AAM", response);
        }
        if (firstPartyIds && response.mid) {
          service.receive("A", { id: response.id ?? "" });
        }
      }
      respond("MCMID", mid === none ? "" : mid);
    },

    refresh(field: VisitorField, address: string | undefined) {
      const group = groupOf[field];
      if (address && !loading.has(group)) {
        loading.add(group);
        if (group === "AAM") {
          consentChanged = false;
        }
        track(service.load(field, group, address));
      }
    },

    /** Give the stored value of a field, or ask the service for it. */
    remote(
      field: VisitorField,
      reply: Listener<string> | null | undefined,
      force: boolean | undefined,
      address?: string
    ): string {
      const listener = reply
        ? (value: string) => answerWith(reply, value)
        : undefined;
      let value = "";
      let answer = Boolean(force);
      if (usable()) {
        store.load();
        const audience = field === "MCAAMLH" || field === "MCAAMB";
        value = store.get(field, audience) ?? "";
        const outdated = !value || store.expired(field);
        const group = groupOf[field];
        if (outdated && reachable(field)) {
          service.refresh(field, address);
          register(field, listener);
          if (!value && !address) {
            service.receive(group, { id: none });
          }
          return value;
        }
        if (!value) {
          const created = service.create(field, listener);
          answer ||= created === undefined;
          value = created ?? "";
        }
      }
      if ((field === "MCMID" || field === "MCAID") && value === none) {
        value = "";
        answer = true;
      }
      if (answer) {
        listener?.(value);
      }
      if (field === "MCMID") {
        for (const notify of ecidListeners.splice(0)) {
          notify(value);
        }
      }
      return value;
    },
  };
  return {
    ...service,
    /** Take the consent string that applies to the next requests. */
    adoptConsent(data?: ConsentData) {
      consentKnown = true;
      if (data?.gdprApplies) {
        consent = data.consentString ?? "";
        consentChanged = Boolean(data.hasConsentChangedSinceLastCmpPull);
      }
    },
    analyticsAddress: (mid: string) => analyticsAddress(analyticsServer, mid),
    ask,
    awaitVisitor: (reply: Answer) => ecidListeners.push(reply),
    get createdLocally() {
      return startedLocally;
    },
    hasAnalytics,
    permitted,
    serviceAddress,
    setCoop(value: boolean) {
      coop = value;
    },
    timedOut: (group: Group) => timedOut[group] ?? null,
    usable,
  };
};
export type VisitorFields = ReturnType<typeof createVisitorFields>;
