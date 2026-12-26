import { isCallable } from "@ownside/core/callable";
import { request } from "@ownside/core/request";
import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { Categories } from "./opt-in.js";
import type { ConsentData } from "./opt-in.js";
import { enroll } from "./page.js";
import type { Page } from "./page.js";
import type { Tracker, TrackerModule } from "./tracker-types.js";
import { writeIdCookie } from "./visitor-store.js";
import type { CustomerIds, Visitor, VisitorConfig } from "./visitor-types.js";

export const audienceManagerVersion = "9.6";
const patience = 30_000;
const cookieDays = 180;
const defaultCookie = "aam_did";
const day = 864e5;

export interface AudienceManagerConfig {
  afterResultForDefaultRequest?: ResultListener;
  containerNSID?: number;
  declaredId?: { dpid: string; dpuuid: string };
  delayAllUntilWindowLoad?: boolean;
  disableCORS?: boolean;
  disableDefaultRequest?: boolean;
  enableCookieDestinations?: boolean;
  enableHrefererParam?: boolean;
  enableUrlDestinations?: boolean;
  ignoreHardDependencyOnVisitorAPI?: boolean;
  isCoopSafe?: boolean;
  /** Copy a signal to another name. */
  mappings?: Record<string, string>;
  partner: string;
  secureDataCollection?: boolean;
  uuidCookie?: {
    days?: number | string;
    domain?: string;
    name?: string;
    path?: string;
    secure?: boolean;
  };
  visitorService?: VisitorConfig & { namespace: string };
}
/** The cookie that keeps the Audience Manager ID, if the settings ask for one. */
export const idCookieOf = ({
  uuidCookie,
}: Pick<AudienceManagerConfig, "uuidCookie">) =>
  uuidCookie && (uuidCookie.name || defaultCookie);
type ResultListener = (data: Fields) => void;
interface Pending {
  callback?: ResultListener;
  declared?: { dpid: string; dpuuid: string };
  image: boolean;
  logs: Fields;
  pixels: Value[];
  signals: Fields;
  traits: Value[];
  after?: ResultListener;
}

/** The chainable request builder of Audience Manager. */
export interface AudienceApi {
  afterResult: (answer: ResultListener) => AudienceApi;
  clearData: () => AudienceApi;
  customQueryParams: (values: Fields) => AudienceApi;
  declaredId: (id: { dpid: string; dpuuid: string }) => AudienceApi;
  getContainerNSID: () => number;
  getEventCallConfigParams: () => Fields;
  getEventCallIabSignals: (config: {
    callback: (values: Fields) => void;
    timeout?: number;
  }) => void;
  getPartner: () => string;
  getPlatformParams: () => Fields;
  logs: (values: Fields) => AudienceApi;
  passData: (data: Fields) => Fields | string;
  pixels: (ids: Value[]) => AudienceApi;
  result: (answer: ResultListener) => AudienceApi;
  setAsCoopSafe: () => AudienceApi;
  setAsCoopUnsafe: () => AudienceApi;
  signals: (values: Fields, prefix?: string) => AudienceApi;
  submit: () => AudienceApi;
  traits: (ids: Value[]) => AudienceApi;
  useImageRequest: () => AudienceApi;
}
export interface AudienceInstance {
  api: AudienceApi;
  getStuffedVariable: (name: string) => string;
  version: string;
}
export type VisitorFactory = (
  organization: string,
  config: VisitorConfig
) => Visitor;

const empty = (): Pending => ({
  image: false,
  logs: {},
  pixels: [],
  signals: {},
  traits: [],
});
const filled = (values: Value[]) =>
  values.filter((value) => isPresent(value) && value !== "");
const parentDomain = () => `.${document.domain.replace(/^www\./u, "")}`;

const ids = (name: string, values: Value[]) => {
  const kept = filled(values).map((value) => encodeURIComponent(String(value)));
  return kept.length ? `&${name}=${kept.join(",")}` : "";
};

/** Create one partner connection, as `DIL.create()`. */
export const createAudienceInstance = (
  page: Page,
  config: AudienceManagerConfig,
  visitorOf: VisitorFactory
): AudienceInstance => {
  const { host, later, signal, track } = page;
  const container = Math.max(0, Math.floor(Number(config.containerNSID) || 0));
  const stuffed = new Map<string, string>();
  const queue: Pending[] = [];
  const seen = new Set<string>();
  let coop = config.isCoopSafe;
  let visitor: Visitor | undefined;
  let released = false;
  let busy = false;
  let stopped = false;
  let submitted = false;
  let consent: ConsentData | undefined;
  let pending = empty();

  const coopText = () => {
    if (!isPresent(coop)) {
      return "";
    }
    return coop ? "&d_coop_safe=1" : "&d_coop_unsafe=1";
  };
  const idCookie = idCookieOf(config);
  if (idCookie) {
    page.remember(idCookie);
  }
  const writeCookie = (
    name: string,
    value: string,
    days: number,
    options: { domain: string; secure?: boolean | undefined }
  ) => {
    page.remember(name);
    writeIdCookie(name, value, {
      ...options,
      expires: new Date(Date.now() + days * day),
      sameSite: visitor?.sameSiteCookie,
      secure: options.secure || visitor?.secureCookie,
    });
  };
  const publish = (destinations: Fields[]) => {
    const key = JSON.stringify(destinations);
    if (
      config.enableUrlDestinations === false ||
      !destinations.length ||
      seen.has(key)
    ) {
      return;
    }
    seen.add(key);
    visitor?.publishDestinations({
      callback: () => {
        // The result only matters for logging.
      },
      subdomain: config.partner,
      urlDestinations: destinations.map(({ c, hr, id, y }) => ({
        hideReferrer: hr === undefined || Boolean(hr),
        message: ["dests", id, y, c]
          .map((part) => encodeURIComponent(String(part || "")))
          .join("|"),
        url: String(c ?? ""),
      })),
    });
  };

  /** Store the cookies and request the destinations that an answer names. */
  const accept = (data: Fields) => {
    if (signal.aborted) {
      return;
    }
    if (config.enableCookieDestinations !== false) {
      for (const item of listOf(data.stuff).filter(isFields)) {
        const { cn: name, cv: value, dmn, ttl, type } = item;
        if (!name || !(value || value === 0)) {
          continue;
        }
        const days = Math.trunc(Number(ttl || cookieDays));
        if (type !== "var" && !Number.isNaN(days)) {
          writeCookie(String(name), String(value), days, {
            domain: String(dmn || parentDomain()),
          });
        }
        stuffed.set(String(name), String(value));
      }
    }
    const { uuidCookie } = config;
    if (isText(data.uuid) && data.uuid && uuidCookie) {
      const days = Math.trunc(Number(uuidCookie.days));
      writeCookie(
        uuidCookie.name || defaultCookie,
        data.uuid,
        Number.isNaN(days) ? 100 : days,
        {
          domain: uuidCookie.domain || parentDomain(),
          secure: uuidCookie.secure,
        }
      );
    }
    publish(listOf(data.dests).filter(isFields));
  };
  const queryOf = (item: Pending) => {
    const declared = item.declared ?? config.declaredId;
    const customers = Object.entries(
      visitor?.getCustomerIDs() ?? ({} satisfies CustomerIds)
    ).map(
      ([name, { authState, id }]) =>
        `&d_cid_ic=${[name, id ?? "", authState ?? 0].map(encodeURIComponent).join("%01")}`
    );
    const logs = [
      ...Object.entries(item.logs)
        .filter(([, value]) => isPresent(value) && value !== "")
        .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`),
      `_ts=${Date.now()}`,
    ].join("&");
    const signals = Object.entries(item.signals).flatMap(([name, value]) =>
      [value]
        .flat()
        .map(
          (entry) =>
            `&${encodeURIComponent(name)}=${encodeURIComponent(String(entry))}`
        )
    );
    const mid = visitor?.getMarketingCloudVisitorID();
    return [
      mid ? `d_mid=${mid}&` : "",
      consent
        ? `gdpr=${consent.gdprApplies ? 1 : 0}&gdpr_consent=${consent.consentString ?? ""}&`
        : "",
      `d_nsid=${container}`,
      coopText(),
      declared
        ? `&d_dpid=${encodeURIComponent(declared.dpid)}&d_dpuuid=${encodeURIComponent(declared.dpuuid)}`
        : "",
      ...customers,
      ids("d_sid", item.traits),
      ids("d_px", item.pixels),
      `&d_ld=${encodeURIComponent(logs)}`,
      "&d_rtbd=json&d_jsonv=1&d_dst=1",
      ...signals,
      config.enableHrefererParam === false
        ? ""
        : `&h_referer=${encodeURIComponent(location.href)}`,
    ].join("");
  };
  const approved = () => {
    const optIn = host.adobe?.optIn;
    return !optIn || optIn.isApproved(Categories.AAM);
  };
  const requests = {
    next() {
      const waitsForPage =
        config.delayAllUntilWindowLoad && document.readyState !== "complete";
      if (busy || stopped || !released || !queue.length || waitsForPage) {
        return;
      }
      busy = true;
      const run = (optedOut: boolean) => {
        const item = optedOut || !approved() ? undefined : queue.shift();
        if (item && !signal.aborted) {
          track(requests.send(item));
        } else {
          busy = false;
        }
      };
      if (visitor) {
        visitor.isOptedOut(run, undefined, true);
      } else {
        run(false);
      }
    },
    async send(item: Pending) {
      const secure =
        config.secureDataCollection !== false || location.protocol === "https:";
      const address = `${secure ? "https" : "http"}://${config.partner}.demdex.net/event?d_dil_ver=${audienceManagerVersion}`;
      const query = queryOf(item);
      if (item.image) {
        const { promise, resolve } = Promise.withResolvers<boolean>();
        const image = new Image(0, 0);
        image.addEventListener("load", () => resolve(true));
        image.addEventListener("error", () => resolve(false));
        image.src = `${address}&${query}`;
        stopped = !(await promise);
      } else if (!config.disableCORS) {
        const { status, text } = await request({
          body: query,
          credentials: true,
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          signal,
          url: `${address}&_ts=${Date.now()}`,
        });
        const data = status === 200 ? parseFields(text) : undefined;
        if (data && !signal.aborted) {
          (item.callback ?? accept)(data);
          item.after?.(data);
        }
      }
      busy = false;
      requests.next();
    },
  };
  const release = () => {
    released = true;
    requests.next();
  };
  const fetchConsent = (
    answer?: (values: Fields) => void,
    timeout?: number
  ) => {
    const optIn = host.adobe?.optIn;
    if (!optIn?.isIabContext) {
      answer?.({});
      return;
    }
    optIn.execute({
      callback: (error, data) => {
        consent = data ?? {};
        answer?.(
          error || !approved()
            ? {}
            : {
                gdpr: data?.gdprApplies ? 1 : 0,
                gdpr_consent: data?.consentString ?? "",
              }
        );
        requests.next();
      },
      command: "iabPlugin.fetchConsentData",
      params: timeout === undefined ? {} : { timeout },
    });
  };

  // SAFETY: Object.assign() below adds the methods before this function returns.
  const api = {} as AudienceApi;
  const add = (change: (item: Pending) => void) => {
    change(pending);
    return api;
  };
  const params = () => ({
    d_dst: "1",
    d_jsonv: "1",
    d_nsid: String(container),
    d_rtbd: "json",
  });
  const methods: AudienceApi = {
    afterResult: (answer) =>
      add((item) => {
        item.after = answer;
      }),
    clearData() {
      pending = empty();
      return api;
    },
    customQueryParams: (values) =>
      add((item) => Object.assign(item.signals, values)),
    declaredId: (id) =>
      add((item) => {
        if (id.dpid && id.dpuuid) {
          item.declared = id;
        }
      }),
    getContainerNSID: () => container,
    getEventCallConfigParams: () => ({
      jsonv: "1",
      nsid: String(container),
      ...(coop === true && { coop_safe: 1 }),
      ...(coop === false && { coop_unsafe: 1 }),
    }),
    getEventCallIabSignals: ({ callback: answer, timeout }) =>
      fetchConsent(answer, timeout),
    getPartner: () => config.partner,
    getPlatformParams: params,
    logs: (values) => add((item) => Object.assign(item.logs, values)),
    passData(data) {
      if (!Object.keys(fieldsOf(data)).length) {
        return "Error: json is empty or not an object";
      }
      accept(data);
      return data;
    },
    pixels: (given) => add((item) => item.pixels.push(...listOf(given))),
    result: (answer) =>
      add((item) => {
        if (isCallable(answer)) {
          item.callback = answer;
        }
      }),
    setAsCoopSafe() {
      coop = true;
      return api;
    },
    setAsCoopUnsafe() {
      coop = false;
      return api;
    },
    signals: (values, prefix = "") =>
      add((item) => {
        for (const [name, value] of Object.entries(values)) {
          item.signals[prefix + name] = value;
        }
      }),
    submit() {
      for (const [from, to] of Object.entries(config.mappings ?? {})) {
        const value = pending.signals[from];
        if (
          to &&
          isPresent(value) &&
          value !== "" &&
          !(to in pending.signals)
        ) {
          pending.signals[to] = value;
        }
      }
      queue.push(pending);
      submitted = true;
      pending = empty();
      requests.next();
      return api;
    },
    traits: (given) => add((item) => item.traits.push(...listOf(given))),
    useImageRequest: () =>
      add((item) => {
        item.image = true;
      }),
  };

  Object.assign(api, methods);

  const { visitorService } = config;
  if (visitorService) {
    const { namespace, ...options } = visitorService;
    visitor = visitorOf(namespace, {
      ...options,
      idSyncContainerID: container,
    });
    visitor.getMarketingCloudVisitorID(release, true);
    later(visitor.loadTimeout ?? patience, release);
  } else if (config.ignoreHardDependencyOnVisitorAPI) {
    release();
  } else {
    throw new Error(
      "Error in processing Visitor API, which is a hard dependency for DIL v8.0+"
    );
  }
  host.adobe?.optIn?.fetchPermissions(() => requests.next(), true);
  fetchConsent();
  const loaded = () => {
    requests.next();
    later(500, () => {
      if (!(config.disableDefaultRequest || submitted)) {
        if (config.afterResultForDefaultRequest) {
          api.afterResult(config.afterResultForDefaultRequest);
        }
        api.submit();
      }
    });
  };
  if (document.readyState === "complete") {
    loaded();
  } else {
    host.addEventListener("load", loaded, { once: true, signal });
  }
  return {
    api,
    getStuffedVariable: (name) => {
      const pair = document.cookie
        .split("; ")
        .find((item) => item.startsWith(`${name}=`));
      return (
        stuffed.get(name) ??
        decodeURIComponent(pair?.slice(name.length + 1) ?? "")
      );
    },
    version: audienceManagerVersion,
  };
};

export interface AudienceManager extends TrackerModule {
  _c: string;
  getEventCallConfigParams: () => Fields;
  instance?: AudienceInstance;
  isReady: () => boolean;
  passData: (data: Fields) => void;
  setup: (config: AudienceManagerConfig) => void;
}
/** Forward Analytics answers to Audience Manager, as a tracker module. */
export const createAudienceManager = (
  page: Page,
  _: Tracker,
  visitorOf: VisitorFactory
): AudienceManager => {
  let instance: AudienceInstance | undefined;
  const module: AudienceManager = {
    _c: "s_m",
    getEventCallConfigParams: () =>
      instance?.api.getEventCallConfigParams() ?? {},
    isReady: () => Boolean(instance),
    passData: (data) => {
      instance?.api.passData(data);
    },
    setup(config) {
      instance = createAudienceInstance(
        page,
        {
          ...config,
          disableCORS: true,
          disableDefaultRequest: true,
          secureDataCollection: false,
        },
        visitorOf
      );
      Object.assign(module, { instance });
    },
  };
  return enroll(page, module);
};
