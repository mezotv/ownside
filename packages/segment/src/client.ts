import type { Loading, Stub } from "@ownside/analytics-js/browser";
import { runAll, runCall } from "@ownside/analytics-js/buffer";
import { AnalyticsClient } from "@ownside/analytics-js/client";
import type { ClientProfile } from "@ownside/analytics-js/client";
import { browserEnrichment } from "@ownside/analytics-js/enrichment";
import { validateEvent } from "@ownside/analytics-js/events";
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
import {
  fieldsOf,
  isCallable,
  isNumber,
  textOf,
} from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { randomId } from "@ownside/core/crypto";

import { destinationName, segmentDestination } from "./destination.js";

const version = "1.84.4";
const libraryVersion = `next-${version}`;
const library = {
  library: "analytics.js",
  library_version: libraryVersion,
};
const defaultHost = "api.segment.io/v1";

type Decide = (settings: Fields) => boolean | Promise<boolean>;
/** Options that Segment's load call accepts. */
export interface SegmentLoadOptions extends LoadOptions {
  /** Load nothing, or decide with the account settings. */
  disable?: boolean | Decide;
  /** Ask the browser for detailed client hints, such as "model". */
  highEntropyValuesClientHints?: string[];
  /** Send a page call before everything else. */
  initialPageview?: boolean;
  /** Change the account settings before they apply. */
  updateCDNSettings?: (settings: Fields) => Fields;
}
export interface SegmentSetup {
  /** Host for the account settings. The snippet's "_cdn" comes second. */
  cdnURL?: string | undefined;
  code: AccountCode;
  loadOptions: SegmentLoadOptions;
  /** Account settings to use instead of a download. */
  settings?: Fields | undefined;
  stub?: Stub | undefined;
  writeKey: string;
}

const userKeys = {
  anonymous: "ajs_anonymous_id",
  id: "ajs_user_id",
  legacy: { pair: "_sio", user: "ajs_user" },
  traits: "ajs_user_traits",
};
// The original reads and clears the user's other keys through the group too.
const groupKeys = {
  ...userKeys,
  id: "ajs_group_id",
  traits: "ajs_group_properties",
};
export const identityKeys = { group: groupKeys, user: userKeys };
const profile: ClientProfile = {
  groupKeys,
  own: destinationName,
  rules: {
    createMessageId: () => `ajs-next-${Date.now()}-${randomId()}`,
    identityWins: true,
    page: true,
    topLevel: ["userId", "anonymousId", "timestamp", "messageId"],
  },
  userKeys,
  userRules: { cookieWins: true },
  validate: validateEvent,
  version,
};

interface InspectorPage extends Window {
  __SEGMENT_INSPECTOR__?: { attach?: (client: AnalyticsClient) => void };
}
/** Let Segment's browser extension follow the client. */
const attachInspector = (client: AnalyticsClient) => {
  const page: InspectorPage = window;
  page.__SEGMENT_INSPECTOR__ ??= {};
  page.__SEGMENT_INSPECTOR__.attach?.(client);
};

/** Report a failed start to Segment, as the original does. */
export const reportFailure = (tags: string[], signal: AbortSignal) => {
  const meter = remoteMetrics({ host: defaultHost }, library, signal);
  meter("analytics_js.invoke.error", [...tags, "wk:undefined"]);
};

/** Report the first time a content security policy blocks Segment's settings. */
export const watchPolicy = (signal: AbortSignal) => {
  let reported = false;
  document.addEventListener(
    "securitypolicyviolation",
    ({ blockedURI, disposition }) => {
      if (
        !reported &&
        disposition !== "report" &&
        blockedURI.includes("cdn.segment")
      ) {
        reported = true;
        console.warn(
          "The content security policy blocks the settings from Segment"
        );
        reportFailure(["type:csp"], signal);
      }
    },
    { signal }
  );
};

const createMeter = (
  account: Fields,
  options: LoadOptions,
  signal: AbortSignal
) => {
  const metrics = fieldsOf(account.metrics);
  const own = fieldsOf(options.integrations?.[destinationName]);
  const { flushTimer, maxQueueSize, sampleRate } = metrics;
  return remoteMetrics(
    {
      flushTimer: isNumber(flushTimer) ? flushTimer : undefined,
      host: textOf(own.apiHost) ?? textOf(metrics.host) ?? defaultHost,
      maxQueueSize: isNumber(maxQueueSize) ? maxQueueSize : undefined,
      protocol: textOf(own.protocol),
      sampleRate: isNumber(sampleRate) ? sampleRate : undefined,
    },
    library,
    signal
  );
};

/** Get the settings, build the client and its plugins, then replay the page's calls. */
export const loadSegment = async (
  { cdnURL, code, loadOptions, settings, stub, writeKey }: SegmentSetup,
  { buffer, ready, signal }: Loading<AnalyticsClient>
) => {
  const { disable, initialPageview, updateCDNSettings } = loadOptions;
  if (initialPageview && disable !== true) {
    buffer.add({ args: [], method: "page" });
  }
  const query = addressQuery();
  const host = cdnURL ?? textOf(stub?._cdn) ?? "https://cdn.segment.com";
  let account: Fields = { integrations: {} };
  if (disable !== true) {
    account =
      settings ??
      (await fetchSettings(`${host}/v1/projects/${writeKey}/settings`, signal));
    account = updateCDNSettings?.(account) ?? account;
  }
  const disabled = isCallable<Decide>(disable)
    ? await disable(account)
    : disable;
  if (signal.aborted) {
    return;
  }
  if (disabled) {
    const idle = new AnalyticsClient({
      account,
      options: { disableClientPersistence: true },
      profile,
      signal,
      writeKey: "",
    });
    idle.initialized = true;
    ready(idle);
    return;
  }
  const own = fieldsOf(fieldsOf(account.integrations)[destinationName]);
  const options = { retryQueue: own.retryQueue !== false, ...loadOptions };
  const client = new AnalyticsClient({
    account,
    cdnURL: host,
    meter: createMeter(account, options, signal),
    options,
    profile,
    signal,
    writeKey,
  });
  attachInspector(client);
  for (const method of ["setAnonymousId", "on"]) {
    for (const call of buffer.take(method)) {
      runCall(client, call);
    }
  }
  const built = await createAccountPlugins(
    client,
    account,
    options,
    destinationName,
    code
  );
  if (signal.aborted) {
    return;
  }
  await client.register(
    browserEnrichment({
      clientHints: options.highEntropyValuesClientHints,
      library: { name: "analytics.js", version: libraryVersion },
      persist: !options.disableClientPersistence,
      signal,
    }),
    ...built.plugins,
    ...(sendsToVendor(destinationName, options.integrations)
      ? [segmentDestination(client, built.settings[destinationName] ?? {}, own)]
      : []),
    ...(code.plugins ?? [])
  );
  // Nothing may start after a refusal that came with the loading plugins.
  if (signal.aborted) {
    return;
  }
  await runAll(client, buffer.take("register"));
  await addAccountMiddleware(client, account, code.middleware);
  await runAll(client, buffer.take("addSourceMiddleware"));
  client.initialized = true;
  client.emit(
    "initialize",
    { cdnSettings: account, cdnURL: host, writeKey },
    options
  );
  await runQueryCalls(client, query);
  replay(client, buffer);
  ready(client);
};
