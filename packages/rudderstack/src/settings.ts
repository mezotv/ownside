import type { CookieSettings } from "./engines.js";
import { parseCookieSettings, storageTypes } from "./engines.js";
import type { Logger } from "./logger.js";
import {
  fieldsOf,
  hasFields,
  isFields,
  isFlag,
  isNumber,
  isPresent,
  isText,
  merge,
  sanitize,
  textOf,
  withoutEmpty,
} from "./values.js";
import type { Fields, Value } from "./values.js";

export const version = "3.37.1";
export const configHost = "https://api.rudderstack.com";
const context = "ConfigManager::";

export const pluginNames = [
  "AgentEvidence",
  "BeaconQueue",
  "CustomConsentManager",
  "DeviceModeDestinations",
  "DeviceModeTransformation",
  "ExternalAnonymousId",
  "GoogleLinker",
  "IubendaConsentManager",
  "KetchConsentManager",
  "NativeDestinationQueue",
  "OneTrustConsentManager",
  "StorageEncryption",
  "StorageEncryptionLegacy",
  "StorageMigrator",
  "XhrQueue",
] as const;
export type PluginName = (typeof pluginNames)[number];

const defaults: Fields = {
  bufferDataPlaneEventsUntilReady: false,
  configUrl: configHost,
  dataPlaneEventsBufferTimeout: 10_000,
  integrations: { All: true },
  loadIntegration: true,
  sameDomainCookiesOnly: false,
  sameSiteCookie: "Lax",
  secureCookie: false,
  sendAdblockPage: false,
  sessions: {
    autoTrack: true,
    cutOff: { enabled: false },
    timeout: 1_800_000,
  },
  storage: { cookie: {}, encryption: { version: "v3" }, migrate: true },
  uaChTrackLevel: "none",
  useBeacon: false,
  useGlobalIntegrationsConfigInEvents: false,
  useServerSideCookies: false,
};
const flags = [
  "bufferDataPlaneEventsUntilReady",
  "loadIntegration",
  "sameDomainCookiesOnly",
  "secureCookie",
  "sendAdblockPage",
  "useGlobalIntegrationsConfigInEvents",
  "useServerSideCookies",
];
const records = [
  "beaconQueueOptions",
  "destinationsQueueOptions",
  "integrations",
  "preConsent",
  "queueOptions",
  "sendAdblockPageOptions",
  "sourceConfigurationOverride",
];

/** Keep the valid load options and fill in the defaults of the vendor. */
export const parseOptions = (given: Fields): Fields => {
  const options = sanitize(given);
  const accept = (key: string, valid: boolean) => {
    if (!valid) {
      options[key] = undefined;
    }
  };
  for (const key of flags) {
    accept(key, isFlag(options[key]));
  }
  for (const key of records) {
    accept(key, hasFields(options[key]));
  }
  accept(
    "sameSiteCookie",
    ["Strict", "Lax", "None"].some((name) => name === options.sameSiteCookie)
  );
  accept(
    "uaChTrackLevel",
    ["none", "default", "full"].some((name) => name === options.uaChTrackLevel)
  );
  accept("vendorSdkVersionPolicy", options.vendorSdkVersionPolicy === "strict");
  accept("setCookieDomain", isText(options.setCookieDomain));
  accept("dataServiceEndpoint", isText(options.dataServiceEndpoint));
  accept(
    "dataPlaneEventsBufferTimeout",
    isNumber(options.dataPlaneEventsBufferTimeout)
  );
  const { storage } = options;
  accept("storage", hasFields(storage));
  if (hasFields(storage)) {
    options.storage = {
      ...storage,
      cookie: hasFields(storage.cookie) ? storage.cookie : undefined,
      encryption: hasFields(storage.encryption)
        ? storage.encryption
        : undefined,
      migrate: isFlag(storage.migrate) ? storage.migrate : true,
    };
  }
  return merge(defaults, withoutEmpty(options));
};

const url =
  /^https?:\/\/(?:(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}|localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\/[-a-z\d%_.~+]*)*(?:\?[;&a-z\d%_.~+=-]*)?(?:#[-a-z\d_]*)?$/iu;
export const isUrl = (value: Value): value is string =>
  isText(value) && url.test(value) && URL.canParse(value);
export const withoutSlash = (text: string) => text.replace(/\/+$/u, "");

export const configAddress = (
  configUrl: Value,
  writeKey: string,
  logger: Logger
) => {
  let address = new URL("/sourceConfig/", configHost);
  if (isUrl(configUrl)) {
    address = new URL(configUrl);
    const path = withoutSlash(address.pathname);
    address.pathname = (
      path.endsWith("/sourceConfig")
        ? address.pathname
        : `${path}/sourceConfig/`
    ).replaceAll(/\/{2,}/gu, "/");
  } else {
    logger.warn(
      `${context} The provided source config URL "${String(configUrl)}" is invalid. Using the default source config URL instead.`
    );
  }
  const details = [
    ["p", "cdn"],
    ["v", version],
    ["build", "modern"],
    ["writeKey", writeKey],
  ] as const;
  for (const [name, value] of details) {
    if (!address.searchParams.has(name)) {
      address.searchParams.set(name, value);
    }
  }
  return address.href;
};

export const isStorageType = (value: Value) =>
  storageTypes.find((type) => type === value);
export const checkStorage = (
  storage: Value,
  source: string,
  logger: Logger
) => {
  const { entries, type } = fieldsOf(storage);
  const check = (value: Value, subject: string) => {
    if (isPresent(value) && !isStorageType(value)) {
      logger.warn(
        `${source}:: The storage type "${String(value)}"${subject} is not supported. Please choose one of the following supported types: "${storageTypes.join(",")}". The default storage type will be used instead.`
      );
    }
  };
  check(type, "");
  for (const [name, entry] of Object.entries(fieldsOf(entries))) {
    check(fieldsOf(entry).type, ` configured for the entry "${name}"`);
  }
};

export interface StorageSettings {
  cookie: CookieSettings;
  encryption: "StorageEncryption" | "StorageEncryptionLegacy";
  migrate: boolean;
}
export const parseStorage = (
  options: Fields,
  logger: Logger
): StorageSettings => {
  const storage = fieldsOf(options.storage);
  checkStorage(storage, "ConfigManager", logger);
  const wanted = fieldsOf(storage.encryption).version;
  const legacy = wanted === "legacy";
  if (!legacy && wanted !== "v3") {
    logger.warn(
      `${context} The storage encryption version "${String(wanted)}" is not supported. Please choose one of the following supported versions: "v3,legacy". The default version "v3" will be used instead.`
    );
  }
  if (legacy && storage.migrate === true) {
    logger.warn(
      `${context} The storage data migration has been disabled because the configured storage encryption version (legacy) is not the latest (v3). To enable storage data migration, please update the storage encryption version to the latest version.`
    );
  }
  return {
    cookie: {
      ...parseCookieSettings({
        domain: options.setCookieDomain,
        samesite: options.sameSiteCookie,
        secure: options.secureCookie,
      }),
      ...parseCookieSettings(fieldsOf(storage.cookie)),
    },
    encryption: legacy ? "StorageEncryptionLegacy" : "StorageEncryption",
    migrate: storage.migrate === true && !legacy,
  };
};

export type Transport = "BeaconQueue" | "XhrQueue";
export const parseTransport = (options: Fields, logger: Logger): Transport => {
  if (!options.useBeacon) {
    return "XhrQueue";
  }
  if ("sendBeacon" in navigator) {
    return "BeaconQueue";
  }
  logger.warn(
    `${context} The Beacon API is not supported by your browser. The events will be sent using XHR instead.`
  );
  return "XhrQueue";
};

/** Decide which optional parts run, from the plugins option. */
export const activePlugins = (
  options: Fields,
  wanted: {
    consent?: PluginName | undefined;
    encryption: PluginName;
    migrate: boolean;
    transport: Transport;
  },
  logger: Logger
) => {
  const given = Array.isArray(options.plugins)
    ? options.plugins.filter((name) => isText(name))
    : [...pluginNames];
  const unknown = given.filter(
    (name) => !pluginNames.some((known) => known === name)
  );
  if (unknown.length > 0) {
    logger.warn(
      `PluginsManager:: Ignoring unknown plugins: ${unknown.join(", ")}.`
    );
  }
  const active = new Set<string>(given);
  const choose = (names: PluginName[], chosen: PluginName | undefined) => {
    for (const name of names) {
      if (name !== chosen) {
        active.delete(name);
      }
    }
  };
  choose(["BeaconQueue", "XhrQueue"], wanted.transport);
  choose(
    [
      "CustomConsentManager",
      "IubendaConsentManager",
      "KetchConsentManager",
      "OneTrustConsentManager",
    ],
    wanted.consent
  );
  choose(["StorageEncryption", "StorageEncryptionLegacy"], wanted.encryption);
  // These two always run when the options ask for them.
  active.add(wanted.transport);
  if (fieldsOf(options.agentEvidence).enabled === true) {
    active.add("AgentEvidence");
  } else {
    active.delete("AgentEvidence");
  }
  if (!wanted.migrate) {
    active.delete("StorageMigrator");
  }
  return (name: PluginName) => active.has(name);
};
export type IsActive = ReturnType<typeof activePlugins>;

export interface Destination {
  config: Fields;
  displayName: string;
  enabled: boolean;
  id: string;
  isCustomIntegration: boolean;
  /** The ID of the account's entry when an override cloned it. */
  originalId?: string;
  propagateEventsUntransformedOnError: boolean;
  shouldApplyDeviceModeTransformation: boolean;
  userFriendlyId: string;
}
export interface Source {
  destinations: Destination[];
  id: string;
  name: string | undefined;
  reportErrors: boolean;
  resolutionStrategy: (provider: string | undefined) => string | undefined;
  workspaceId: Value;
}

const parseDestination = (value: Value): Destination[] => {
  const raw = fieldsOf(value);
  const displayName = String(
    fieldsOf(raw.destinationDefinition).displayName ?? ""
  );
  const id = textOf(raw.id);
  return id
    ? [
        {
          config: fieldsOf(raw.config),
          displayName,
          enabled: raw.enabled === true,
          id,
          isCustomIntegration: displayName === "Custom Device Mode",
          propagateEventsUntransformedOnError:
            raw.propagateEventsUntransformedOnError === true,
          shouldApplyDeviceModeTransformation:
            raw.shouldApplyDeviceModeTransformation === true,
          userFriendlyId: `${displayName.replaceAll(" ", "-")}___${id}`,
        },
      ]
    : [];
};

/** Validate the source configuration. A disabled source gives null. */
export const parseSource = (value: Value): Source | null | undefined => {
  const response = fieldsOf(value);
  const source = fieldsOf(response.source);
  const { config, destinations } = source;
  if (
    !isPresent(source.id) ||
    !isFields(config) ||
    !Array.isArray(destinations)
  ) {
    return undefined;
  }
  if (source.enabled === false) {
    return null;
  }
  const { providers } = fieldsOf(response.consentManagementMetadata);
  return {
    destinations: destinations.flatMap((item) => parseDestination(item)),
    id: String(source.id),
    name: textOf(source.name),
    reportErrors:
      fieldsOf(fieldsOf(config.statsCollection).errors).enabled === true,
    resolutionStrategy: (provider) =>
      provider === "custom"
        ? undefined
        : (textOf(
            (Array.isArray(providers) ? providers : [])
              .map((item) => fieldsOf(item))
              .find((item) => item.provider === provider)?.resolutionStrategy
          ) ?? "and"),
    workspaceId: source.workspaceId,
  };
};
