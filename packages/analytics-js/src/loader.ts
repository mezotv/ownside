import { later } from "@ownside/core/client";

import { runCall } from "./buffer.js";
import type { CallBuffer } from "./buffer.js";
import { createClassicDestinations } from "./classic.js";
import type { ClassicConstructor } from "./classic.js";
import type { AnalyticsClient, ClientOptions } from "./client.js";
import {
  createActionDestinations,
  mergeIntegrationSettings,
  parseRemotePlugins,
} from "./destination.js";
import type { PluginFactory } from "./destination.js";
import type { SourceMiddleware } from "./middleware.js";
import { schemaFilter } from "./plan.js";
import type { Plugin } from "./plugin.js";
import { parseRoutingRules, routingMiddleware } from "./routing.js";
import type { Sampler } from "./routing.js";
import { fieldsOf, isFields } from "./values.js";
import type { Fields, Value } from "./values.js";
import { videoPlugins } from "./videos.js";

/** Local code for what the vendor would load as scripts for an account. */
export interface AccountCode {
  /** Integrations for the first version of Analytics.js, by name. */
  classicIntegrations?: Record<string, ClassicConstructor>;
  /** Builders for device-mode destinations, by name or creation name. */
  destinations?: Record<string, PluginFactory<AnalyticsClient>>;
  /** Middleware by the name that the account enables, without "@segment/". */
  middleware?: Record<string, SourceMiddleware>;
  /** Plugins to register before the first event. */
  plugins?: Plugin<AnalyticsClient>[];
}
export interface LoadOptions extends ClientOptions {
  /** Keep ISO date strings as text for classic integrations. */
  disableAutoISOConversion?: boolean;
  /** The tracking plan. */
  plan?: { track?: Fields };
}

/** Download settings as data. */
export const fetchSettings = async (
  address: string,
  signal: AbortSignal
): Promise<Fields> => {
  const response = await fetch(address, { signal });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  const settings: Value = await response.json();
  if (!isFields(settings)) {
    throw new TypeError("The settings are not a record");
  }
  return settings;
};

/** The query, or the part of a hash that looks like one. */
export const addressQuery = ({ hash, search } = location) =>
  search || hash.replace(/(?=#).*(?=\?)/u, "");

/** Whether the page keeps the vendor's own destination on. */
export const sendsToVendor = (
  own: string,
  integrations: ClientOptions["integrations"] = {}
) =>
  integrations[own] !== false &&
  (integrations.All !== false || Boolean(integrations[own]));

/** How one vendor's version reads the account settings. */
export interface AccountRules {
  /** Match destinations in the tracking plan by a part of their name. */
  partialNames?: boolean;
  /** Start of the names of persisted queues. It defaults to the write key. */
  queuePrefix?: string;
  sampler?: Sampler;
  /** Leave the kind of integration out of the counters. */
  untypedMetrics?: boolean;
}

/** Build every plugin that the account settings describe, in the vendor's order. */
export const createAccountPlugins = async (
  client: AnalyticsClient,
  account: Fields,
  options: LoadOptions,
  own: string,
  { classicIntegrations = {}, destinations = {} }: AccountCode,
  { partialNames, queuePrefix, sampler, untypedMetrics }: AccountRules = {}
) => {
  const { integrations, signal } = client;
  const { disableAutoISOConversion, disableClientPersistence } = options;
  const enabled = fieldsOf(account.integrations);
  // The plan of the account only counts once another integration is present.
  const extended =
    Object.keys(enabled).length > 1 ||
    Object.keys(classicIntegrations).length > 0;
  const plan = fieldsOf(
    (extended && account.plan ? fieldsOf(account.plan) : options.plan)?.track
  );
  const planned = Object.keys(plan).length > 0;
  const settings = mergeIntegrationSettings(enabled, integrations);
  const rules = parseRoutingRules(
    fieldsOf(account.middlewareSettings).routingRules
  );
  const filter = routingMiddleware(rules, sampler);
  const classic = createClassicDestinations<AnalyticsClient>(
    classicIntegrations,
    enabled,
    integrations,
    settings,
    {
      disableAutoISOConversion,
      memoryOnly: disableClientPersistence,
      own,
      plan: planned ? plan : undefined,
      queuePrefix: queuePrefix ?? `${client.settings.writeKey}:`,
      signal,
      untypedMetrics,
    }
  );
  const actions = await createActionDestinations(
    parseRemotePlugins(account.remotePlugins),
    destinations,
    integrations,
    settings,
    signal
  );
  const filtered = new Set(rules.map((rule) => rule.destinationName));
  for (const destination of [...classic, ...actions]) {
    if (filtered.has(destination.name)) {
      destination.addMiddleware(filter);
    }
  }
  if (account.legacyVideoPluginsEnabled) {
    client.videoPlugins = videoPlugins((event, properties, name) => {
      client.track(event, properties, { integration: { name } });
    });
  }
  const schema = planned
    ? [schemaFilter(plan, account.remotePlugins, own, partialNames)]
    : [];
  return { plugins: [...classic, ...actions, ...schema], settings };
};

/** Add the source middleware that the account enables and the page supplies. */
export const addAccountMiddleware = async (
  client: AnalyticsClient,
  account: Fields,
  middleware: Record<string, SourceMiddleware> = {}
) => {
  const names = Object.entries(fieldsOf(account.enabledMiddleware)).flatMap(
    ([name, enabled]) => (enabled ? [name.replace("@segment/", "")] : [])
  );
  await Promise.all(
    names.map(async (name) => {
      const step = middleware[name];
      if (step) {
        await client.addSourceMiddleware(step);
      } else {
        console.warn(`No local middleware for "${name}"`);
      }
    })
  );
};

/** Run the calls in the address before those that the page queued. */
export const runQueryCalls = async (client: AnalyticsClient, query: string) => {
  if (client.signal.aborted || !query.includes("ajs_")) {
    return;
  }
  try {
    await client.queryString(query);
  } catch (error) {
    console.error(error);
  }
};

/** Run the remaining calls, grouped by method, each in a task of its own. */
export const replay = <Client extends AnalyticsClient>(
  client: Client,
  buffer: CallBuffer<Client>
) => {
  for (const call of buffer.takeAll()) {
    later(client.signal, 0, () => {
      runCall(client, call);
    });
  }
};
