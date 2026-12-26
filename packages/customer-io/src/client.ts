import {
  parseLegacyIdentity,
  parseLegacyPage,
} from "@ownside/analytics-js/arguments";
import type { Loading, Stub } from "@ownside/analytics-js/browser";
import { runAll, runCall } from "@ownside/analytics-js/buffer";
import { AnalyticsClient } from "@ownside/analytics-js/client";
import type { ClientProfile } from "@ownside/analytics-js/client";
import type { Integrations } from "@ownside/analytics-js/context";
import {
  addAccountMiddleware,
  addressQuery,
  createAccountPlugins,
  fetchSettings,
  replay,
  runQueryCalls,
  sendsToVendor,
} from "@ownside/analytics-js/loader";
import type { AccountCode, LoadOptions } from "@ownside/analytics-js/loader";
import { remoteMetrics } from "@ownside/analytics-js/metrics";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { fieldsOf, isNumber, textOf } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { randomId } from "@ownside/core/crypto";
import { md5Hex } from "@ownside/core/digests";

import { dataPipelines, defaultHost, destinationName } from "./destination.js";
import { inAppMessages, inAppName } from "./in-app.js";
import type { InAppOptions } from "./in-app.js";
import type { EmbedPayload } from "./in-app/embeds.js";
import type { Inbox } from "./inbox.js";
import { pageEnrichment } from "./page-enrichment.js";
import { sampleEvent } from "./sampling.js";
import { eventValidation } from "./validation.js";
import { webPushMessages, webPushName } from "./web-push.js";
import type { WebPush, WebPushOptions } from "./web-push.js";

const version = "0.11.1";
export const library = {
  name: "analytics.js",
  version: `next-${version}`,
};
const metricsLibrary = {
  library: library.name,
  library_version: library.version,
};

interface PluginSettings {
  /** Messages in the page and in the inbox. */
  [inAppName]?: InAppOptions;
  [webPushName]?: WebPushOptions;
}
export interface CustomerIoIntegrations extends PluginSettings {
  /** Whether integrations run that the page does not name. */
  All?: boolean | undefined;
  [name: string]: Integrations[string] | InAppOptions | WebPushOptions;
}
/** Options that Customer.io's load call accepts. */
export interface CustomerIoLoadOptions extends Omit<
  LoadOptions,
  "integrations" | "storage"
> {
  /** Send a page call before everything else. */
  initialPageview?: boolean;
  /** Turn integrations on or off, or change their settings. */
  integrations?: CustomerIoIntegrations;
}
export interface CustomerIoSetup {
  cdnURL?: string | undefined;
  code: AccountCode;
  loadOptions: CustomerIoLoadOptions;
  /** Account settings to use instead of the downloaded ones. */
  settings?: Fields | undefined;
  stub?: Stub | undefined;
  writeKey: string;
}

/** The token that proves to Customer.io who the visitor is. */
export type UserJwt = string | null;

/** The client that a page uses, with what the message plugins add to it. */
export class CustomerIoClient extends AnalyticsClient {
  /** Show a message in an element of the page. Set by the in-app plugin. */
  embed: ((payload: EmbedPayload) => Promise<void>) | undefined;
  /** Read the inbox, or only some topics. Set by the in-app plugin. */
  inbox: ((...topics: string[]) => Inbox) | undefined;
  webPush: WebPush | undefined;
  /** Runs calls that the page queued since the client started. */
  receiveCalls: (() => void) | undefined;
  #jwt: UserJwt | undefined;
  #onJwt: ((jwt: UserJwt) => void) | undefined;

  constructor(setup: ConstructorParameters<typeof AnalyticsClient>[0]) {
    super(setup);
    this.on("reset", () => this.forgetUserJwt());
  }

  readonly setUserJwt = (jwt: UserJwt) => {
    if (this.#onJwt) {
      this.#onJwt(jwt);
    } else {
      this.#jwt = jwt;
    }
  };
  readonly forgetUserJwt = () => {
    this.#jwt = undefined;
  };
  /** Hand over the token that waits, and every later one to the listener. */
  readonly takeUserJwt = (listener: (jwt: UserJwt) => void) => {
    this.receiveCalls?.();
    const jwt = this.#jwt;
    this.#jwt = undefined;
    this.#onJwt = listener;
    return jwt;
  };
}

const userKeys = {
  anonymous: "ajs_anonymous_id",
  id: "ajs_user_id",
  legacy: { pair: "_sio", user: "ajs_user" },
  traits: "ajs_user_traits",
};

// The original treats a group with its own options as a second user.
export const identityKeys = ({
  group,
}: Pick<CustomerIoLoadOptions, "group">) => ({
  group: group
    ? userKeys
    : { ...userKeys, id: "ajs_group_id", traits: "ajs_group_properties" },
  user: userKeys,
});

const createProfile = (options: CustomerIoLoadOptions): ClientProfile => ({
  attempts: 4,
  groupKeys: identityKeys(options).group,
  own: destinationName,
  parseIdentity: parseLegacyIdentity,
  parsePage: parseLegacyPage,
  pipeline: { placeWhenLoaded: true },
  queuePrefix: "",
  rules: {
    createMessageId: (event) =>
      `ajs-next-${md5Hex(JSON.stringify(event) + randomId())}`,
    topLevel: ["integrations", "anonymousId", "timestamp", "userId"],
  },
  userKeys,
  version,
});

interface InspectorPage extends Window {
  __INSPECTOR__?: { attach?: (client: AnalyticsClient) => void };
}
/** Let the vendor's browser extension follow the client. */
const attachInspector = (client: AnalyticsClient) => {
  const page: InspectorPage = window;
  page.__INSPECTOR__ ??= {};
  page.__INSPECTOR__.attach?.(client);
};

/** Report a failed start to Customer.io, as the original does. */
export const reportFailure = (
  tags: string[],
  writeKey: string,
  signal: AbortSignal
) => {
  const meter = remoteMetrics({ host: defaultHost }, metricsLibrary, signal);
  meter("analytics_js.invoke.error", [...tags, `wk:${writeKey}`]);
};

const createMeter = (account: Fields, signal: AbortSignal) => {
  const { flushTimer, host, maxQueueSize, sampleRate } = fieldsOf(
    account.metrics
  );
  const meter = remoteMetrics(
    {
      flushTimer: isNumber(flushTimer) ? flushTimer : undefined,
      host: textOf(host) ?? defaultHost,
      maxQueueSize: isNumber(maxQueueSize) ? maxQueueSize : undefined,
      sampleRate: isNumber(sampleRate) ? sampleRate : undefined,
    },
    metricsLibrary,
    signal
  );
  return (metric: string, tags: string[]) => {
    // Unlike Segment, Customer.io does not count the calls themselves.
    if (metric !== "analytics_js.invoke") {
      meter(metric, tags);
    }
  };
};

/** Build the plugins for messages that the account or the page turned on. */
const messagePlugins = (
  client: CustomerIoClient,
  account: Record<string, Fields>,
  options: CustomerIoLoadOptions,
  signal: AbortSignal
) => {
  const plugins: Plugin<AnalyticsClient>[] = [];
  // SAFETY: Customer.io defines these settings, and each plugin checks them.
  const settings = { ...options.integrations, ...account } as PluginSettings;
  const { [inAppName]: inApp, [webPushName]: webPush } = settings;
  if (inApp && inApp.enabled !== false) {
    plugins.push(inAppMessages(client, inApp, signal));
  }
  if (webPush && webPush.enabled !== false) {
    plugins.push(webPushMessages(client, webPush));
  }
  return plugins;
};

/** Get the settings, build the client and its plugins, then replay the calls. */
export const loadCustomerIo = async (
  { cdnURL, code, loadOptions, settings, stub, writeKey }: CustomerIoSetup,
  { buffer, ready, signal }: Loading<CustomerIoClient>
) => {
  const host = cdnURL ?? stub?._cdn ?? "https://cdp.customer.io";
  const account =
    settings ??
    (await fetchSettings(`${host}/v1/projects/${writeKey}/settings`, signal));
  if (signal.aborted) {
    return;
  }
  const own = fieldsOf(fieldsOf(account.integrations)[destinationName]);
  const options = {
    retryQueue: own.retryQueue !== false,
    ...loadOptions,
    // SAFETY: The event queue only reads which integrations are on.
    integrations: (loadOptions.integrations ?? {}) as Integrations,
  };
  // This version of the original always uses every store.
  Reflect.deleteProperty(options, "storage");
  const client = new CustomerIoClient({
    account,
    cdnURL: host,
    meter: createMeter(account, signal),
    options,
    profile: createProfile(options),
    signal,
    writeKey,
  });
  attachInspector(client);
  for (const method of ["setAnonymousId", "on"]) {
    for (const call of buffer.take(method)) {
      runCall(client, call);
    }
  }
  client.receiveCalls = () => {
    if (buffer.has("reset")) {
      client.forgetUserJwt();
      return;
    }
    for (const call of buffer.take("setUserJwt")) {
      runCall(client, call);
    }
  };
  client.receiveCalls();
  const built = await createAccountPlugins(
    client,
    account,
    options,
    destinationName,
    code,
    {
      partialNames: true,
      queuePrefix: "",
      sampler: sampleEvent,
      untypedMetrics: true,
    }
  );
  if (signal.aborted) {
    return;
  }
  await client.register(
    eventValidation,
    pageEnrichment,
    ...(code.plugins ?? []),
    ...built.plugins,
    ...messagePlugins(client, built.settings, options, signal),
    ...(sendsToVendor(destinationName, options.integrations)
      ? [
          dataPipelines(client, {
            library,
            settings: built.settings[destinationName] ?? {},
          }),
        ]
      : [])
  );
  // Nothing may start after a refusal that came with the loading plugins.
  if (signal.aborted) {
    return;
  }
  await addAccountMiddleware(client, account, code.middleware);
  await runQueryCalls(client, addressQuery());
  client.initialized = true;
  client.emit("initialize", { cdnURL: host, writeKey }, options);
  if (options.initialPageview) {
    runCall(client, { args: [], method: "page" });
  }
  await runAll(client, buffer.take("addSourceMiddleware"));
  replay(client, buffer);
  ready(client);
};
