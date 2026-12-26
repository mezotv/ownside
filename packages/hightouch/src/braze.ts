import type { AnalyticsClient } from "@ownside/analytics-js/client";
import { within } from "@ownside/analytics-js/timing";
import { textOf } from "@ownside/analytics-js/values";
import type { Fields } from "@ownside/analytics-js/values";
import { isCallable } from "@ownside/core/callable";

import { BrazeAttributes, warnBraze } from "./braze-attributes.js";
import { BrazeOrders, defined } from "./braze-purchases.js";
import type { PurchaseOptions } from "./braze-purchases.js";
import type { BrazeSdk } from "./braze-sdk.js";
import { LocalDestination } from "./local-destination.js";

type SdkLoader = () => BrazeSdk | Promise<BrazeSdk>;
export interface BrazeOptions extends PurchaseOptions {
  apiKey?: string;
  /** Let Braze show its messages. It defaults to on. */
  automaticallyShowInAppMessages?: boolean;
  /** The Braze endpoint of the account. */
  baseUrl?: string;
  /** Further options for the initialize call of Braze. */
  initOptions?: Fields;
  /** A Braze SDK that the page has already initialized. */
  instance?: BrazeSdk;
  onReady?: (sdk: BrazeSdk) => void;
  /** Send page calls by path, or by name when there is one. */
  pageTracking?: boolean | "name" | "path";
  /** The Braze Web SDK from your own bundle, or a function that loads it. */
  sdk?: BrazeSdk | SdkLoader;
  sessionTimeoutInSeconds?: number;
}
type Operation = (sdk: BrazeSdk) => void;

const loadLimit = 30_000;
const longestQueue = 1000;

const openSdk = async (options: BrazeOptions) => {
  const {
    apiKey,
    automaticallyShowInAppMessages = true,
    baseUrl,
    initOptions,
    instance,
    sdk: source,
    sessionTimeoutInSeconds,
  } = options;
  if (instance) {
    return instance;
  }
  const sdk = isCallable(source)
    ? await within(Promise.resolve(source()), loadLimit)
    : source;
  if (!sdk) {
    throw new Error("Braze needs the option sdk or instance");
  }
  if (!apiKey || !baseUrl) {
    throw new Error("Braze needs the options apiKey and baseUrl");
  }
  const settings: Fields = { ...initOptions };
  if (sessionTimeoutInSeconds !== undefined) {
    settings.sessionTimeoutInSeconds = sessionTimeoutInSeconds;
  }
  if (!sdk.initialize(apiKey, { ...settings, baseUrl })) {
    throw new Error("The initialize call of Braze returned false");
  }
  if (automaticallyShowInAppMessages) {
    sdk.automaticallyShowInAppMessages();
  }
  return sdk;
};

/** Holds operations until the SDK is there, and drops the oldest at the limit. */
class BrazeSession {
  failed = false;
  sdk: BrazeSdk | undefined;
  #waiting: Operation[] = [];

  readonly run = (operation: Operation) => {
    if (this.failed) {
      return;
    }
    if (!this.sdk) {
      if (this.#waiting.length >= longestQueue) {
        this.#waiting.shift();
        warnBraze(
          `pending queue reached ${longestQueue} operations; dropped the oldest operation while waiting for the SDK loader`
        );
      }
      this.#waiting.push(operation);
      return;
    }
    try {
      operation(this.sdk);
    } catch (error) {
      warnBraze(error instanceof Error ? error : String(error));
    }
  };

  open(sdk: BrazeSdk) {
    this.sdk = sdk;
    for (const operation of this.#waiting.splice(0)) {
      this.run(operation);
    }
  }

  fail(error: Error) {
    this.failed = true;
    const { length } = this.#waiting.splice(0);
    warnBraze(`failed to load; dropped ${length} queued operations`, error);
  }
}

/** Forward events to a Braze SDK that the page supplies. */
export const brazeDestination = (
  options: BrazeOptions,
  signal: AbortSignal
) => {
  const attributes = new BrazeAttributes(signal);
  const orders = new BrazeOrders(options);
  const session = new BrazeSession();
  const start = async (client: AnalyticsClient) => {
    try {
      const sdk = await openSdk(options);
      if (client.signal.aborted) {
        return;
      }
      const userId = client.user().id();
      if (userId) {
        attributes.identify(sdk, userId);
      }
      try {
        options.onReady?.(sdk);
      } catch (error) {
        warnBraze(error instanceof Error ? error : String(error));
      }
      if (!options.instance) {
        sdk.openSession();
      }
      session.open(sdk);
    } catch (error) {
      session.fail(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const { pageTracking = false } = options;
  return new LocalDestination(
    "Braze",
    {
      identify({ event: { traits = {}, userId } }) {
        session.run((sdk) => {
          if (userId) {
            attributes.identify(sdk, userId);
          }
          const user = sdk.getUser();
          if (user) {
            attributes.update(user, traits);
          }
        });
      },
      page({ event }) {
        if (!pageTracking) {
          return;
        }
        const { name: pageName, properties = {} } = event;
        const path = textOf(properties.path) ?? location.pathname;
        const name = (pageTracking === "name" && pageName) || path;
        const details = defined({
          hostname: location.hostname,
          title: document.title,
          ...properties,
        });
        session.run((sdk) => {
          sdk.logCustomEvent(name, details);
        });
      },
      track({ event }) {
        session.run((sdk) => orders.track(sdk, event));
      },
    },
    {
      alternativeNames: ["Appboy"],
      isLoaded: () => session.sdk !== undefined,
      load(client) {
        client.on("reset", () => attributes.forget());
        start(client);
      },
    }
  );
};
