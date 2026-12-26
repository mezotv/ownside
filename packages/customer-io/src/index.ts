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
import { forgetIdentity } from "@ownside/analytics-js/forget";
import type { AccountCode } from "@ownside/analytics-js/loader";
import type { Fields } from "@ownside/analytics-js/values";
import { installations } from "@ownside/core/lifecycle";

import { identityKeys, loadCustomerIo, reportFailure } from "./client.js";
import type {
  CustomerIoClient,
  CustomerIoIntegrations,
  CustomerIoLoadOptions,
  UserJwt,
} from "./client.js";
import { forgetDevices } from "./device-record.js";
import { forgetMessages } from "./in-app/message-storage.js";

export interface CustomerIoOptions extends CustomerIoLoadOptions, AccountCode {
  /** Origin that serves the account settings. */
  cdnURL?: string;
  /** Consent. It defaults to granted. */
  consent?: boolean;
  /** Where Customer.io stores the account. It defaults to the United States. */
  region?: "eu" | "us";
  /** Account settings to use instead of the downloaded ones. */
  settings?: Fields;
  /** The public key of the source. */
  writeKey: string;
}
export interface InstallOptions extends Partial<CustomerIoOptions> {
  /** Name of the page global. */
  globalKey?: string;
}

const missingInbox =
  "Customer.io In-App Plugin is not loaded yet. Ensure the plugin is initialized before calling inbox().";
const extend = (handle: BrowserClient<CustomerIoClient>) =>
  Object.assign(handle, {
    /** Read the inbox. Wait for ready first. */
    inbox: (...topics: string[]) => {
      const { client } = handle;
      if (!client?.inbox) {
        throw new Error(missingInbox);
      }
      return client.inbox(...topics);
    },
    /** Prove who the visitor is. A reset forgets the token. */
    setUserJwt: (jwt: UserJwt) => handle.invoke("setUserJwt", jwt),
  });
export type { CustomerIoIntegrations } from "./client.js";
export type CustomerIoHandle = ReturnType<typeof extend>;

const secretKey =
  "Secret keys (sk_) must not be used in the browser. Use the public key.";
const euHost = "cdp-eu.customer.io";

/** Accounts in Europe use other hosts, unless the page names one. */
const regionOptions = (
  region: CustomerIoOptions["region"],
  loadOptions: CustomerIoLoadOptions
): CustomerIoLoadOptions => {
  const name = "Customer.io Data Pipelines";
  const { integrations } = loadOptions;
  const own = integrations?.[name];
  if (region !== "eu" || own === false) {
    return loadOptions;
  }
  const apiHost = `${euHost}/v1`;
  const changed: CustomerIoIntegrations = {
    ...integrations,
    [name]: own === true ? { apiHost } : { apiHost, ...own },
  };
  return { ...loadOptions, integrations: changed };
};

const createSetup = (options: CustomerIoOptions, stub?: Stub) => {
  const {
    cdnURL = options.region === "eu" ? `https://${euHost}` : undefined,
    classicIntegrations,
    consent,
    destinations,
    middleware,
    plugins,
    region,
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
    forget() {
      forgetIdentity(identityKeys(loadOptions), loadOptions);
      forgetMessages();
      forgetDevices();
    },
    async load(loading: Loading<CustomerIoClient>) {
      const { signal } = loading;
      if (writeKey.trim().startsWith("sk_")) {
        console.error(secretKey);
        return;
      }
      try {
        await loadCustomerIo(
          {
            cdnURL,
            code,
            loadOptions: regionOptions(region, loadOptions),
            settings,
            stub,
            writeKey,
          },
          loading
        );
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        console.error("[analytics.js]", "Failed to load Analytics.js", error);
        const details =
          error instanceof Error
            ? [`message:${error.message}`, `name:${error.name}`]
            : [];
        reportFailure(["type:initialization", ...details], writeKey, signal);
      }
    },
    queuePrefix: "",
    replaces: { reset: "setUserJwt" },
    writeKey,
  };
};

/** Send events to Customer.io from your own code. */
export const createCustomerIo = (
  options: CustomerIoOptions
): CustomerIoHandle => extend(createBrowserClient(createSetup(options)));

const registry = installations<Window, BrowserClient<CustomerIoClient>>();
/** Customer.io's own hosted forms keep nothing about their visitors. */
const hostedForm = /^form(?:-[\da-z]+)?\.customer\.io$/u;

/** Serve an existing Customer.io snippet without its remote script. */
export const installCustomerIo = ({
  globalKey = "cioanalytics",
  ...options
}: InstallOptions = {}): CustomerIoHandle => {
  const current = registry.get(window);
  if (current) {
    return extend(current);
  }
  const stub = readStub(globalKey);
  const own: CustomerIoLoadOptions = stub?._loadOptions ?? {};
  const writeKey = options.writeKey ?? stub?._writeKey;
  if (!writeKey) {
    throw new Error("Customer.io needs a write key");
  }
  const setup: CustomerIoOptions = { ...own, ...options, writeKey };
  if (hostedForm.test(location.hostname)) {
    setup.disableClientPersistence = true;
  }
  return extend(
    installBrowserClient(registry, globalKey, createSetup(setup, stub), [
      "setUserJwt",
    ])
  );
};
