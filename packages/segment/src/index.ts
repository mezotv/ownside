import {
  createBrowserClient,
  installBrowserClient,
  readStub,
} from "@ownside/analytics-js/browser";
import type {
  BrowserClient,
  Loading,
  Stub,
} from "@ownside/analytics-js/browser";
import type { AnalyticsClient } from "@ownside/analytics-js/client";
import { forgetIdentity } from "@ownside/analytics-js/forget";
import type { AccountCode } from "@ownside/analytics-js/loader";
import type { Fields } from "@ownside/analytics-js/values";
import { installations } from "@ownside/core/lifecycle";

import {
  identityKeys,
  loadSegment,
  reportFailure,
  watchPolicy,
} from "./client.js";
import type { SegmentLoadOptions } from "./client.js";

export type { SegmentLoadOptions } from "./client.js";
export type { HttpOptions, RequestOptions } from "./http.js";
export type { AnalyticsClient } from "@ownside/analytics-js/client";
export type { ClassicIntegration } from "@ownside/analytics-js/classic";
export type { EventContext } from "@ownside/analytics-js/context";
export type { PluginFactory } from "@ownside/analytics-js/destination";
export type { Facade } from "@ownside/analytics-js/facade";
export type {
  DestinationMiddleware,
  SourceMiddleware,
} from "@ownside/analytics-js/middleware";
export type { Plugin } from "@ownside/analytics-js/plugin";

export interface SegmentOptions extends SegmentLoadOptions, AccountCode {
  /** Host for the account settings. */
  cdnURL?: string;
  /** Consent. It defaults to granted. */
  consent?: boolean;
  /** Account settings to use instead of a download. */
  settings?: Fields;
  writeKey: string;
}
export interface InstallOptions extends Partial<SegmentOptions> {
  /** Name of the page global. */
  globalKey?: string;
  /** Options for the load call. The snippet's own options come second. */
  loadOptions?: SegmentLoadOptions;
}
export type SegmentClient = BrowserClient;

const createSetup = (options: SegmentOptions, stub?: Stub) => {
  const {
    cdnURL,
    classicIntegrations,
    consent,
    destinations,
    middleware,
    plugins,
    settings,
    writeKey,
    ...loadOptions
  } = options;
  const code: AccountCode = {
    ...(classicIntegrations && { classicIntegrations }),
    ...(destinations && { destinations }),
    ...(middleware && { middleware }),
    ...(plugins && { plugins }),
  };
  return {
    consent,
    forget: () => forgetIdentity(identityKeys, loadOptions),
    async load(loading: Loading<AnalyticsClient>) {
      watchPolicy(loading.signal);
      try {
        await loadSegment(
          { cdnURL, code, loadOptions, settings, stub, writeKey },
          loading
        );
      } catch (error) {
        if (loading.signal.aborted) {
          return;
        }
        console.error("[analytics.js]", "Failed to load Analytics.js", error);
        const details =
          error instanceof Error
            ? [`message:${error.message}`, `name:${error.name}`]
            : [];
        reportFailure(["type:initialization", ...details], loading.signal);
      }
    },
    writeKey,
  };
};

/** Send events to Segment from your own code. */
export const createSegment = (options: SegmentOptions): SegmentClient =>
  createBrowserClient(createSetup(options));

const registry = installations<Window, SegmentClient>();

/** Serve an existing Segment snippet without its remote script. */
export const installSegment = ({
  globalKey = "analytics",
  loadOptions,
  ...options
}: InstallOptions = {}): SegmentClient => {
  const current = registry.get(window);
  if (current) {
    return current;
  }
  const stub = readStub(globalKey);
  const own: SegmentLoadOptions = stub?._loadOptions ?? {};
  const writeKey = options.writeKey ?? stub?._writeKey;
  if (!writeKey) {
    throw new Error("Segment needs a write key");
  }
  return installBrowserClient(
    registry,
    globalKey,
    createSetup({ ...own, ...loadOptions, ...options, writeKey }, stub)
  );
};
