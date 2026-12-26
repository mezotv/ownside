import { parseLegacyPage } from "@ownside/analytics-js/arguments";
import type { Loading } from "@ownside/analytics-js/browser";
import { runAll, runCall } from "@ownside/analytics-js/buffer";
import { AnalyticsClient } from "@ownside/analytics-js/client";
import type {
  ClientOptions,
  ClientProfile,
  ClientSetup,
} from "@ownside/analytics-js/client";
import type { PluginFactory } from "@ownside/analytics-js/destination";
import { browserEnrichment } from "@ownside/analytics-js/enrichment";
import { forgetIdentity } from "@ownside/analytics-js/forget";
import { identityStorage } from "@ownside/analytics-js/identity";
import type { IdentityOptions } from "@ownside/analytics-js/identity";
import {
  addAccountMiddleware,
  addressQuery,
  createAccountPlugins,
  replay,
  runQueryCalls,
  sendsToVendor,
} from "@ownside/analytics-js/loader";
import type { AccountCode, LoadOptions } from "@ownside/analytics-js/loader";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { decodeQuery } from "@ownside/analytics-js/query";
import type { Sampler } from "@ownside/analytics-js/routing";
import {
  fieldsOf,
  isNumber,
  isText,
  readPath,
} from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { isCallable } from "@ownside/core/callable";
import { randomId } from "@ownside/core/crypto";
import { md5Bytes, md5Hex } from "@ownside/core/digests";

import {
  adoptAnonymousId,
  forgetEmptyIdentifiers,
  olderKey,
} from "./adoption.js";
import { attributesKey } from "./braze-attributes.js";
import type { BrazeOptions } from "./braze.js";
import { brazeDestination } from "./braze.js";
import { clearServerCookies, CookieService } from "./cookie-service.js";
import type { CookieServiceOptions } from "./cookie-service.js";
import {
  defaultHost,
  destinationName,
  hightouchDestination,
} from "./destination.js";
import { forgetIdentifiers } from "./facebook-cookies.js";
import { facebookParameters } from "./facebook-params.js";
import { gtagDestination, tagManagerDestination } from "./google.js";
import type { GtagOptions, PageOptions } from "./google.js";
import { watchLeaving } from "./leaving.js";
import { forgetSessions, sessionKeys, Sessions } from "./sessions.js";
import type { SessionOptions } from "./sessions.js";
import { eventValidation } from "./validation.js";

const version = "1.8.0";

/** Builds the device-mode destination that an account names like this. */
export type NamedFactory = PluginFactory<AnalyticsClient> & {
  pluginName: string;
};
export type PluginOption =
  | "facebook-params"
  | NamedFactory
  | Plugin<AnalyticsClient>;
export interface DestinationOptions {
  Braze?: BrazeOptions;
  "Google Tag Manager"?: PageOptions;
  gtag?: GtagOptions;
}
/** Options that Hightouch's load call accepts. */
export interface HightouchLoadOptions extends LoadOptions {
  /** Host that receives the events. */
  apiHost?: string;
  /** Send events together, at most ten or once a second. */
  batching?: boolean;
  /** Destinations that run in the page. */
  destinations?: DestinationOptions;
  /** Name of the page global. */
  globalAnalyticsKey?: string;
  /** Ask the browser for detailed client hints, such as "model". */
  highEntropyValuesClientHints?: string[];
  /** Keep identifiers in HTTP cookies that your own server sets. */
  httpCookieServiceOptions?: CookieServiceOptions;
  /** Send a page call before everything else. */
  initialPageview?: boolean;
  plugins?: PluginOption[];
  protocol?: "http" | "https";
  /** Change the account settings before they apply. */
  updateCDNSettings?: (settings: Fields) => Fields;
  user?: IdentityOptions & { sessions?: SessionOptions };
}
export interface HightouchSetup {
  code: Pick<AccountCode, "classicIntegrations" | "middleware">;
  loadOptions: HightouchLoadOptions;
  /** Account settings to use instead of the built-in ones. */
  settings?: Fields | undefined;
  writeKey: string;
}

/** The client that a page uses, with the sessions that Hightouch adds. */
export class HightouchClient extends AnalyticsClient {
  readonly #sessions: Sessions;

  constructor(setup: ClientSetup, sessions: Sessions) {
    super(setup);
    this.#sessions = sessions;
  }

  /** Start a session that lasts until it is ended. */
  readonly startSession = (id?: string | number) => {
    this.#sessions.start(id);
  };
  readonly endSession = () => {
    this.#sessions.end();
  };
  readonly getSessionId = () => this.#sessions.id;
}

const userKeys = {
  anonymous: "htjs_anonymous_id",
  id: "htjs_user_id",
  legacy: { pair: "_sio", user: "ajs_user" },
  traits: "htjs_user_traits",
};
// The original reads and clears the user's other keys through the group too.
const groupKeys = {
  ...userKeys,
  id: "htjs_group_id",
  traits: "htjs_group_properties",
};
const createProfile = (
  sessions: Sessions,
  cookies: CookieService | undefined,
  isLeaving: () => boolean,
  onGroupReset: () => void
): ClientProfile => ({
  attempts: 4,
  complete: sessions.complete,
  groupKeys,
  groupRules: { adoptAnonymousId, onReset: onGroupReset },
  own: destinationName,
  parsePage: parseLegacyPage,
  pipeline: { isLeaving, placeWhenLoaded: true },
  rules: {
    createMessageId: (event) => md5Hex(JSON.stringify(event) + randomId()),
    page: true,
    topLevel: ["integrations", "anonymousId", "timestamp", "userId"],
  },
  userKeys,
  userRules: {
    adoptAnonymousId,
    onReset: () => sessions.end(),
    ...(cookies && { onStored: cookies.onStored }),
  },
  version,
});

/** Hightouch keeps account settings in the script, so nothing is downloaded. */
const createAccount = (
  writeKey: string,
  { apiHost, batching, protocol }: HightouchLoadOptions
): Fields => ({
  enabledMiddleware: {},
  integrations: {
    [destinationName]: {
      addBundledMetadata: false,
      apiHost: apiHost || defaultHost,
      apiKey: writeKey,
      deliveryStrategy: batching
        ? { config: { size: 10, timeout: 1000 }, strategy: "batching" }
        : { strategy: "standard" },
      maybeBundledConfigIds: {},
      protocol: protocol || "https",
      unbundledIntegrations: [],
    },
  },
  legacyVideoPluginsEnabled: false,
  metrics: { sampleRate: 0 },
  plan: {
    group: { __default: { enabled: true } },
    identify: { __default: { enabled: true } },
    track: { __default: { enabled: true, integrations: {} } },
  },
  remotePlugins: [],
});

/** Unlike in Analytics.js, a campaign field has to start with "utm_". */
const readCampaign = (search: string) => {
  const campaign: Fields = {};
  for (const pair of search.replace(/^\?/u, "").split("&")) {
    const [name = "", value = ""] = pair.split("=");
    if (name.startsWith("utm_") && name.length > 4) {
      const key = name.slice(4);
      campaign[key === "campaign" ? "name" : key] = decodeQuery(value);
    }
  }
  return campaign;
};

/** Some browsers name the parts of a brand with a capital letter. */
const mapAgentData = (data: Fields): Fields => {
  const { brands } = data;
  if (!Array.isArray(brands)) {
    return data;
  }
  return {
    ...data,
    brands: brands.map((item) => {
      const { Brand, Version, brand, version: number } = fieldsOf(item);
      return { brand: brand ?? Brand, version: number ?? Version };
    }),
  };
};

/**
 * Keep an event by the hash of one of its values. The original reads the first
 * eight bytes as a signed number, so only hashes with the top bit set can stay.
 */
const sampleEvent: Sampler = (config, event) => {
  const { path, percent } = fieldsOf(config.sample);
  const share = isNumber(percent) ? percent : 0;
  if (share <= 0 || share >= 1) {
    return share >= 1;
  }
  if (!isText(path) || !path) {
    return Math.random() <= share;
  }
  const text = JSON.stringify(readPath(event, path)) ?? "";
  const hash = md5Bytes(new TextEncoder().encode(text));
  const view = new DataView(hash.buffer, hash.byteOffset, 8);
  const [first = 0] = hash;
  return first >= 128 && Number(view.getBigUint64(0)) / 2 ** 64 < share;
};

interface InspectorPage extends Window {
  __HIGHTOUCH_INSPECTOR__?: { attach?: (client: AnalyticsClient) => void };
}
/** Let Hightouch's browser extension follow the client. */
const attachInspector = (client: AnalyticsClient) => {
  const page: InspectorPage = window;
  page.__HIGHTOUCH_INSPECTOR__ ??= {};
  page.__HIGHTOUCH_INSPECTOR__.attach?.(client);
};

const warnDuplicate = (name: string) => {
  console.warn(`duplicate plugin ignored: ${name}`);
};
/** Page code can pass other names or values than the types allow. */
const isPlugin = (option: Plugin<AnalyticsClient>) => Object(option) === option;
/** Sort the plugin option into factories, objects and built-in names. */
const sortPlugins = (options: readonly PluginOption[]) => {
  const factories = new Map<string, NamedFactory>();
  const objects = new Map<string, Plugin<AnalyticsClient>>();
  const named = new Set<string>();
  for (const option of options) {
    if (option === "facebook-params") {
      if (named.has(option)) {
        warnDuplicate(option);
      }
      named.add(option);
    } else if (isCallable(option)) {
      const { pluginName } = option;
      if (!isText(pluginName)) {
        console.warn("failed to load a plugin without a pluginName");
      } else if (factories.has(pluginName)) {
        warnDuplicate(pluginName);
      } else {
        factories.set(pluginName, option);
      }
    } else if (!isPlugin(option)) {
      console.warn(`failed to load plugin: ${String(option)}`);
    } else if (!objects.has(option.name)) {
      objects.set(option.name, option);
    } else if (objects.get(option.name) !== option) {
      warnDuplicate(option.name);
    }
  }
  return {
    factories: Object.fromEntries(factories),
    objects: [...objects.values()],
    parameters: named.size ? [facebookParameters()] : [],
  };
};

/** Build the destinations of the page. A failure only affects one of them. */
const createDestinations = (
  options: DestinationOptions | undefined,
  signal: AbortSignal
) =>
  Object.entries(options ?? {}).flatMap(([name, config]) => {
    if (!config) {
      return [];
    }
    switch (name) {
      case "gtag": {
        return [gtagDestination(config)];
      }
      case "Google Tag Manager": {
        return [tagManagerDestination(config)];
      }
      case "Braze": {
        return [brazeDestination(config, signal)];
      }
      default: {
        console.warn(`failed to load destination plugin: ${name}`);
        return [];
      }
    }
  });

const identityOptions = (
  options: HightouchLoadOptions,
  own: IdentityOptions | undefined
): IdentityOptions => {
  const shared: IdentityOptions = {
    persist: !options.disableClientPersistence,
  };
  if (options.storage) {
    shared.storage = options.storage;
  }
  return { ...shared, ...own };
};

/** Delete what the client and its plugins keep in this browser. */
export const forgetVisitor = (options: HightouchLoadOptions) => {
  forgetIdentity({ group: groupKeys, user: userKeys }, options, [
    ...sessionKeys,
    attributesKey,
    olderKey,
  ]);
  forgetEmptyIdentifiers();
  if (options.plugins?.includes("facebook-params")) {
    forgetIdentifiers();
  }
};

/** Ask the page's server to delete the cookies that it renewed. */
export const forgetOnServer = ({
  disableClientPersistence,
  httpCookieServiceOptions,
}: HightouchLoadOptions) => {
  if (httpCookieServiceOptions && !disableClientPersistence) {
    clearServerCookies(httpCookieServiceOptions);
  }
};

/** Build the client and its plugins, then replay the page's calls. */
export const loadHightouch = async (
  { code, loadOptions, settings, writeKey }: HightouchSetup,
  { buffer, ready, signal }: Loading<HightouchClient>
) => {
  const {
    disableClientPersistence,
    httpCookieServiceOptions,
    initialPageview,
    updateCDNSettings,
  } = loadOptions;
  const initial = settings ?? createAccount(writeKey, loadOptions);
  const account = updateCDNSettings?.(initial) ?? initial;
  const own = fieldsOf(fieldsOf(account.integrations)[destinationName]);
  const cookies =
    httpCookieServiceOptions && !disableClientPersistence
      ? new CookieService(httpCookieServiceOptions, signal)
      : undefined;
  await cookies?.start();
  if (signal.aborted) {
    return;
  }
  const options = {
    ...loadOptions,
    retryQueue: loadOptions.retryQueue ?? own.retryQueue !== false,
  };
  const isLeaving = watchLeaving(signal);
  const sessions = new Sessions(
    options.user?.sessions,
    identityOptions(options, options.user),
    options.cookie,
    signal
  );
  const groupStores = identityStorage(
    identityOptions(options, options.group),
    options.cookie,
    { signal }
  );
  // SAFETY: The client reads only the options that it declares.
  const clientOptions = options as ClientOptions;
  const client = new HightouchClient(
    {
      account,
      options: clientOptions,
      profile: createProfile(sessions, cookies, isLeaving, () =>
        forgetSessions(groupStores)
      ),
      signal,
      writeKey,
    },
    sessions
  );
  // The original creates its user twice and asks for new cookies each time.
  cookies?.onStored("stored");
  cookies?.onStored("stored");
  attachInspector(client);
  for (const method of ["setAnonymousId", "on"]) {
    for (const call of buffer.take(method)) {
      runCall(client, call);
    }
  }
  const { factories, objects, parameters } = sortPlugins(options.plugins ?? []);
  const built = await createAccountPlugins(
    client,
    account,
    options,
    destinationName,
    { ...code, destinations: factories },
    { partialNames: true, sampler: sampleEvent }
  );
  if (signal.aborted) {
    return;
  }
  await client.register(
    eventValidation,
    browserEnrichment({
      campaign: readCampaign,
      clientHints: options.highEntropyValuesClientHints,
      library: { name: "events-sdk-js", version: `web-${version}` },
      mapAgentData,
      persist: !disableClientPersistence,
      signal,
    }),
    ...objects,
    ...parameters,
    ...built.plugins,
    ...(sendsToVendor(destinationName, options.integrations)
      ? [
          hightouchDestination(
            client,
            built.settings[destinationName] ?? {},
            isLeaving
          ),
        ]
      : []),
    ...createDestinations(options.destinations, signal)
  );
  // Nothing may start after a refusal that came with the loading plugins.
  if (signal.aborted) {
    return;
  }
  await addAccountMiddleware(client, account, code.middleware);
  await runQueryCalls(client, addressQuery());
  client.initialized = true;
  client.emit("initialize", { writeKey }, clientOptions);
  if (initialPageview) {
    runCall(client, { args: [], method: "page" });
  }
  await runAll(client, buffer.take("addSourceMiddleware"));
  replay(client, buffer);
  ready(client);
};
