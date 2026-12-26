import {
  createBrowserClient,
  installBrowserClient,
  readStub,
} from "@ownside/analytics-js/browser";
import type { BrowserClient, Loading } from "@ownside/analytics-js/browser";
import type { ClassicConstructor } from "@ownside/analytics-js/classic";
import type { SourceMiddleware } from "@ownside/analytics-js/middleware";
import type { Fields } from "@ownside/analytics-js/values";
import { installations } from "@ownside/core/lifecycle";

import { forgetOnServer, forgetVisitor, loadHightouch } from "./client.js";
import type { HightouchClient, HightouchLoadOptions } from "./client.js";

export type { BrazeOptions } from "./braze.js";
export type { BrazePurchase, PurchaseOptions } from "./braze-purchases.js";
export type { BrazeSdk, BrazeUser } from "./braze-sdk.js";
export type {
  DestinationOptions,
  HightouchClient,
  HightouchLoadOptions,
  NamedFactory,
  PluginOption,
} from "./client.js";
export type { CookieServiceOptions } from "./cookie-service.js";
export type { GtagOptions, PageOptions } from "./google.js";
export type { DeliveryConfig } from "./sender.js";
export type { SessionOptions } from "./sessions.js";
export type { ClassicIntegration } from "@ownside/analytics-js/classic";
export type { EventContext } from "@ownside/analytics-js/context";
export type {
  DestinationMiddleware,
  SourceMiddleware,
} from "@ownside/analytics-js/middleware";
export type { Plugin } from "@ownside/analytics-js/plugin";

export interface HightouchOptions extends HightouchLoadOptions {
  /** Integrations for the first version of Analytics.js, by name. */
  classicIntegrations?: Record<string, ClassicConstructor>;
  /** Consent. It defaults to granted. */
  consent?: boolean;
  /** Middleware by the name that the account settings enable. */
  middleware?: Record<string, SourceMiddleware>;
  /** Account settings to use instead of the built-in ones. */
  settings?: Fields;
  writeKey: string;
}
export type InstallOptions = Partial<HightouchOptions>;
export type HightouchHandle = BrowserClient<HightouchClient>;

const createSetup = (options: HightouchOptions) => {
  const {
    classicIntegrations,
    consent,
    middleware,
    settings,
    writeKey,
    ...loadOptions
  } = options;
  const code = {
    ...(classicIntegrations && { classicIntegrations }),
    ...(middleware && { middleware }),
  };
  // One request is enough until the visitor consents again.
  let cleared = false;
  return {
    consent,
    forget() {
      forgetVisitor(loadOptions);
      if (!cleared) {
        cleared = true;
        forgetOnServer(loadOptions);
      }
    },
    async load(loading: Loading<HightouchClient>) {
      cleared = false;
      try {
        await loadHightouch({ code, loadOptions, settings, writeKey }, loading);
      } catch (error) {
        if (!loading.signal.aborted) {
          console.error("[analytics.js]", "Failed to load Analytics.js", error);
        }
      }
    },
    writeKey,
  };
};

/** Send events to Hightouch from your own code. */
export const createHightouch = (options: HightouchOptions): HightouchHandle =>
  createBrowserClient(createSetup(options));

const standardKey = "htevents";
const registry = installations<Window, HightouchHandle>();

/** Serve an existing Hightouch snippet without its remote script. */
export const installHightouch = (
  options: InstallOptions = {}
): HightouchHandle => {
  const current = registry.get(window);
  if (current) {
    return current;
  }
  const stub = readStub(standardKey);
  const own: HightouchLoadOptions = stub?._loadOptions ?? {};
  const writeKey = options.writeKey ?? stub?._writeKey;
  if (!writeKey) {
    throw new Error("Hightouch needs a write key");
  }
  const setup = { ...own, ...options, writeKey };
  return installBrowserClient(
    registry,
    setup.globalAnalyticsKey ?? standardKey,
    createSetup(setup),
    ["startSession", "endSession", "getSessionId"]
  );
};
