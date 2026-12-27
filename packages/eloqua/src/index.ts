import { installations as createRegistry } from "@ownside/core/lifecycle";

import { Client } from "./client.js";
import type { Hooks, LinkOptions, OptInMode, PageView } from "./client.js";
import type { LookupFields } from "./replies.js";

export type { Hooks, LinkOptions, OptInMode, PageView } from "./client.js";
export type { LookupFields } from "./replies.js";

export interface EloquaOptions extends Hooks {
  siteId: string | number;
  /** Defaults to eloqua.com. */
  rootDomain?: string;
  /** Port for a custom root domain. */
  port?: number;
  /** Tracking hostname that sets first-party cookies. */
  firstPartyCookieDomain?: string;
  /** Defaults to true. Pass false until the visitor agrees. */
  consent?: boolean;
}

export const createEloquaTracking = (options: EloquaOptions) => {
  const siteId = String(options.siteId).trim();
  if (!siteId) {
    throw new TypeError("Expected an Eloqua site ID");
  }
  const client = new Client(options, options.consent ?? true);
  client.setSiteId(siteId);
  if (options.rootDomain) {
    client.setRootDomain(options.rootDomain, options.port);
  }
  if (options.firstPartyCookieDomain) {
    client.useFirstPartyCookie(options.firstPartyCookieDomain);
  }
  return {
    consent: (granted: boolean) => client.consent(granted),
    /** Read the visitor GUID, or undefined when the reply is unavailable. */
    customerGuid: () => client.customerGuid(),
    dispose: () => client.dispose(),
    flush: () => client.flush(),
    globalOptIn: () => client.choose("globalOptIn"),
    globalOptOut: () => client.choose("globalOptOut"),
    /** Run a web data lookup and read its fields. */
    lookup: (key: string, criteria: string) => client.lookup(key, criteria),
    optIn: () => client.choose("optIn"),
    optOut: () => client.choose("optOut"),
    /** Read the visitor's opt-in status from Eloqua. */
    optStatus: () => client.optStatus(),
    pageView: (view?: PageView) => client.pageView(view),
    setVisitorGuid: (guid: string) => client.setGuid(guid),
    trackEvent: (url: string, link?: LinkOptions) =>
      client.trackEvent(url, link),
    /** Report a link, then follow it after one second. Prevent the default click first. */
    trackOutboundLink: (link: HTMLAnchorElement, settings?: LinkOptions) =>
      client.trackOutboundLink(link, settings),
  };
};

type ViewCommand =
  | "elqTrackPageView"
  | "elqTrackPageViewDisplayOptInBannerByCountry"
  | "elqTrackPageViewDisplayOptInBannerForAll"
  | "elqTrackPageViewOptinAll"
  | "elqTrackPageViewOptinByCountry";
type ActionCommand =
  | "elqGetCustomerGUID"
  | "elqGlobalOptIn"
  | "elqGlobalOptOut"
  | "elqOptIn"
  | "elqOptOut"
  | "elqOptStatus";
export type EloquaCommand =
  | [name: ViewCommand, url?: string, referrer?: string]
  | [name: ActionCommand]
  | [name: "elqDataLookup", key: string, criteria: string]
  | [name: "elqSetRootDomain", domain: string, port?: string | number]
  | [name: "elqSetSiteId", siteId: string | number]
  | [name: "elqUseFirstPartyCookie", domain?: string]
  | [name: "elqVisitorGuid", guid: string];
type Entry = EloquaCommand | (() => void);

interface Globals {
  _elq?: {
    trackEvent: (url: string, elq?: string, referrer?: string) => void;
    trackOutboundLink: (
      link: HTMLAnchorElement,
      elq?: string,
      referrer?: string
    ) => void;
  };
  _elqQ?: Entry[] | { push: (...entries: Entry[]) => void };
  GetElqContentPersonalizationValue?: (field: string) => string;
  GetElqCustomerGUID?: () => string;
  SetElqContent?: () => void;
  elqCreateOptInBanner?: () => void;
  elqGetOptOutStatus?: () => number;
}
type Host = Window & Globals;

const views = {
  elqTrackPageView: { banner: false, optIn: "disabled" },
  elqTrackPageViewDisplayOptInBannerByCountry: {
    banner: true,
    optIn: "country",
  },
  elqTrackPageViewDisplayOptInBannerForAll: { banner: true, optIn: "all" },
  elqTrackPageViewOptinAll: { banner: false, optIn: "all" },
  elqTrackPageViewOptinByCountry: { banner: false, optIn: "country" },
} as const satisfies Record<ViewCommand, { banner: boolean; optIn: OptInMode }>;

// Eloqua's replies define these functions. Recreate them from the parsed values.
const publish = (host: Host, client: Client) => {
  let readField: Host["GetElqContentPersonalizationValue"];
  let readGuid: Host["GetElqCustomerGUID"];
  return {
    /** Take back the functions that return details of the visitor. */
    forget() {
      if (readField && host.GetElqContentPersonalizationValue === readField) {
        delete host.GetElqContentPersonalizationValue;
      }
      if (readGuid && host.GetElqCustomerGUID === readGuid) {
        delete host.GetElqCustomerGUID;
      }
      readField = undefined;
      readGuid = undefined;
    },
    async guid() {
      const guid = await client.customerGuid();
      if (guid !== undefined) {
        readGuid = () => guid;
        host.GetElqCustomerGUID = readGuid;
      }
    },
    async lookup(key: string, criteria: string) {
      const fields = await client.lookup(key, criteria);
      if (fields) {
        const values = new Map(Object.entries(fields));
        readField = (field) => values.get(field) ?? "";
        host.GetElqContentPersonalizationValue = readField;
        host.SetElqContent?.();
      }
    },
    async status() {
      const status = await client.optStatus();
      if (status !== undefined) {
        host.elqGetOptOutStatus = () => status;
      }
    },
  };
};

export interface InstallOptions extends Hooks {
  /** Defaults to true. Tracking commands are dropped while consent is denied. */
  consent?: boolean;
}

const createInstallation = (host: Host, options: InstallOptions) => {
  const client = new Client(
    {
      onOptInBanner:
        options.onOptInBanner ?? (() => host.elqCreateOptInBanner?.()),
      parseLookup: options.parseLookup,
    },
    options.consent ?? true
  );
  const replies = publish(host, client);
  const command = (...entry: EloquaCommand) => {
    switch (entry[0]) {
      case "elqDataLookup": {
        client.track(replies.lookup(entry[1], entry[2]));
        break;
      }
      case "elqGetCustomerGUID": {
        client.track(replies.guid());
        break;
      }
      case "elqGlobalOptIn": {
        client.track(client.choose("globalOptIn"));
        break;
      }
      case "elqGlobalOptOut": {
        client.track(client.choose("globalOptOut"));
        break;
      }
      case "elqOptIn": {
        client.track(client.choose("optIn"));
        break;
      }
      case "elqOptOut": {
        client.track(client.choose("optOut"));
        break;
      }
      case "elqOptStatus": {
        client.track(replies.status());
        break;
      }
      case "elqSetRootDomain": {
        client.setRootDomain(entry[1], entry[2]);
        break;
      }
      case "elqSetSiteId": {
        client.setSiteId(String(entry[1]));
        break;
      }
      case "elqUseFirstPartyCookie": {
        client.useFirstPartyCookie(entry[1]);
        break;
      }
      case "elqVisitorGuid": {
        client.setGuid(entry[1]);
        break;
      }
      default: {
        const [name, url, referrer] = entry;
        if (Object.hasOwn(views, name)) {
          client.pageView({ ...views[name], referrer, url });
        }
      }
    }
  };
  const push = (...entries: Entry[]) => {
    for (const entry of entries) {
      try {
        if (Array.isArray(entry)) {
          command(...entry);
        } else {
          entry();
        }
      } catch {
        // One failed queue entry must not block the next, as in elqCfg.
      }
    }
  };
  return {
    consent(granted: boolean) {
      client.consent(granted);
      if (!granted) {
        replies.forget();
      }
    },
    dispose: () => client.dispose(),
    flush: () => client.flush(),
    push,
    trackEvent: (url: string, elq?: string, referrer?: string) =>
      client.trackEvent(url, { elq, referrer }),
    trackOutboundLink: (
      link: HTMLAnchorElement,
      elq?: string,
      referrer?: string
    ) => client.trackOutboundLink(link, { elq, referrer }),
  };
};

export type EloquaInstallation = ReturnType<typeof createInstallation>;
const installations = createRegistry<Host, EloquaInstallation>();

/** Replace the _elqQ array, run its commands and expose window._elq. */
export const installEloquaTracking = (options: InstallOptions = {}) => {
  const host: Host = window;
  const current = installations.get(host);
  if (current) {
    return current;
  }
  const queue = host._elqQ;
  if (queue && !Array.isArray(queue)) {
    throw new Error("Eloqua tracking is already installed");
  }
  const api = createInstallation(host, options);
  host._elqQ = api;
  host._elq = api;
  installations.set(host, api);
  const cleanup = api.dispose;
  api.dispose = () => {
    cleanup();
    installations.release(host, api);
    if (host._elqQ === api) {
      delete host._elqQ;
    }
    if (host._elq === api) {
      delete host._elq;
    }
  };
  api.push(...(queue?.splice(0) ?? []));
  return api;
};

export type EloquaLookup = LookupFields;
