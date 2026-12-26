import { isFlag, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { AdapterFunction, AdapterOptions } from "./adapters.js";
import type { LogLevel } from "./logger.js";
import type { SnapshotSettings } from "./snapshots.js";

type StorageArea = "cookies" | "localStorage" | "localstorage";
export type TagStatus =
  | "cs_crosswrites_heap"
  | "cs_sideloads_heap"
  | "heap_drives_cs"
  | "heap_sideloads_cs"
  | "mapping_only";
export interface ContentsquareSettings {
  csHashedProjId?: string;
  csProjectId?: string | number;
  heapTagStatus?: TagStatus;
}
export interface SdkSettings {
  domain?: string | undefined;
  isExperimentalVersion?: boolean | undefined;
  plugins?: string[] | undefined;
  version?: string | undefined;
}

/** Options of `heap.init`. Heap ignores the case of their names. */
export interface HeapOptions {
  classicSDKCompatibility?: boolean;
  clearEventPropertiesOnNewUser?: boolean;
  compressCookies?: boolean;
  csSettings?: ContentsquareSettings;
  /** DOM events to capture besides click, change and submit. */
  customEvents?: string[];
  disableInteractionEvents?: string[];
  disablePageviewAutocapture?: boolean;
  disableSessionReplay?: boolean;
  disableTextCapture?: boolean;
  enableSecureCookies?: boolean;
  eventPropertiesStorage?: StorageArea;
  ingestServer?: string;
  logLevel?: LogLevel;
  metadataStorage?: StorageArea;
  /** Keep cookies on this host instead of the whole site. */
  restrictCookiesToSubdomain?: boolean;
  salesforceAura?: boolean;
  sdk?: SdkSettings;
  /** The older name of `enableSecureCookies`. */
  secureCookie?: boolean;
  shouldFetchServerConfig?: boolean;
  /** Sites that receive the visitor through links. */
  supportedDomains?: string[];
  /** The older name of `ingestServer`. */
  trackingServer?: string;
}
export interface PrivacySettings {
  disableTextCapture?: boolean | undefined;
  enableSecureCookies?: boolean | undefined;
}
export interface Integration {
  config?: AdapterOptions;
  fn: AdapterFunction;
  name: string;
}
/** The settings that Heap's `heap_config.js` carries for an environment. */
export interface HeapServerConfig extends Omit<
  HeapOptions,
  "disableTextCapture" | "enableSecureCookies"
> {
  appServer?: string;
  integrations?: Integration[];
  privacy?: PrivacySettings;
  snapshots?: SnapshotSettings;
}
export type Settings = {
  [Key in keyof HeapServerConfig]?: HeapServerConfig[Key] | undefined;
};

export const defaultServer = "https://c.us.heap-api.com";
/** What Heap's configuration file holds for an environment without changes. */
export const defaultServerConfig: HeapServerConfig = {
  ingestServer: defaultServer,
  privacy: { disableTextCapture: false, enableSecureCookies: true },
  sdk: { domain: "https://cdn.us.heap-api.com", version: "5.3.20" },
};

const optionNames = [
  "classicSDKCompatibility",
  "clearEventPropertiesOnNewUser",
  "compressCookies",
  "csSettings",
  "customEvents",
  "disableInteractionEvents",
  "disablePageviewAutocapture",
  "disableSessionReplay",
  "disableTextCapture",
  "enableSecureCookies",
  "eventPropertiesStorage",
  "ingestServer",
  "metadataStorage",
  "restrictCookiesToSubdomain",
  "salesforceAura",
  "sdk",
  "secureCookie",
  "supportedDomains",
  "trackingServer",
  "csProjectId",
  "csHashedProjId",
  "heapTagStatus",
  "domain",
  "version",
  "isExperimentalVersion",
  "plugins",
];
const known = new Map(optionNames.map((name) => [name.toLowerCase(), name]));
/** Correct the case of the option names. Unknown options are left out. */
const canonical = <Options extends object>(
  options: Options | undefined
): Partial<Options> => {
  const entries = Object.entries(options ?? {}).flatMap(([key, value]) => {
    const name = known.get(key.toLowerCase());
    return name ? [[name, value]] : [];
  });
  // SAFETY: Each value stays with the option that it was given for.
  return Object.fromEntries(entries) as Partial<Options>;
};

const flag = (first: Value, second: Value) => {
  if (isFlag(first)) {
    return first;
  }
  return isFlag(second) && second;
};
const area = (value: Value): StorageArea =>
  isText(value) && value.toLowerCase() === "localstorage"
    ? "localstorage"
    : "cookies";
/** Both sides must agree to turn a protection off. */
const strictest = (first: Value, second: boolean | undefined) => {
  if (!isFlag(first)) {
    return second;
  }
  return second === undefined || second === first ? first : true;
};
const contentsquare = (
  own: ContentsquareSettings,
  server: ContentsquareSettings | undefined
): ContentsquareSettings | undefined => {
  if (!server) {
    return undefined;
  }
  const { csProjectId, heapTagStatus: status } = own;
  if (
    csProjectId &&
    (status === "cs_sideloads_heap" || status === "mapping_only")
  ) {
    return own;
  }
  return server.heapTagStatus === "cs_sideloads_heap" &&
    status !== "cs_sideloads_heap"
    ? { heapTagStatus: "mapping_only" }
    : server;
};
const appServer = (ingestServer: string | undefined) => {
  const region = /https:\/\/c\.(?<region>\w+)\.heap-api\.com/u.exec(
    ingestServer ?? ""
  )?.groups?.region;
  return region && region !== "us"
    ? `https://${region}.heapanalytics.com`
    : "https://heapanalytics.com";
};

/** Combine the options of the page with the settings of the environment. */
export const resolveSettings = (
  options: HeapOptions | undefined,
  server: HeapServerConfig = {}
): Settings => {
  const own = canonical(options);
  const ownSdk = canonical(own.sdk);
  const ingestServer =
    own.ingestServer ||
    own.trackingServer ||
    server.ingestServer ||
    defaultServer;
  const secure = isFlag(own.enableSecureCookies)
    ? own.enableSecureCookies
    : own.secureCookie;
  const combined = (name: "classicSDKCompatibility" | BooleanOption) =>
    flag(own[name], server[name]);
  return {
    ...server,
    appServer: server.appServer || appServer(ingestServer),
    classicSDKCompatibility: combined("classicSDKCompatibility"),
    clearEventPropertiesOnNewUser: combined("clearEventPropertiesOnNewUser"),
    compressCookies: combined("compressCookies"),
    csSettings: contentsquare(canonical(own.csSettings), server.csSettings),
    customEvents: own.customEvents || server.customEvents,
    disableInteractionEvents:
      own.disableInteractionEvents || server.disableInteractionEvents,
    disablePageviewAutocapture: combined("disablePageviewAutocapture"),
    disableSessionReplay: combined("disableSessionReplay"),
    eventPropertiesStorage: area(own.eventPropertiesStorage),
    ingestServer,
    metadataStorage: area(own.metadataStorage),
    privacy: {
      ...server.privacy,
      disableTextCapture: strictest(
        own.disableTextCapture,
        server.privacy?.disableTextCapture
      ),
      enableSecureCookies: strictest(
        secure,
        server.privacy?.enableSecureCookies
      ),
    },
    restrictCookiesToSubdomain: combined("restrictCookiesToSubdomain"),
    salesforceAura: combined("salesforceAura"),
    sdk: {
      domain: ownSdk.domain || server.sdk?.domain,
      isExperimentalVersion: server.sdk?.isExperimentalVersion || false,
      plugins: server.sdk?.plugins,
      version: ownSdk.version || server.sdk?.version,
    },
    supportedDomains: own.supportedDomains || server.supportedDomains,
  };
};
type BooleanOption =
  | "clearEventPropertiesOnNewUser"
  | "compressCookies"
  | "disablePageviewAutocapture"
  | "disableSessionReplay"
  | "restrictCookiesToSubdomain"
  | "salesforceAura";
