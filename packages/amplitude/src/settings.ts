import { fieldsOf, isFlag, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { CookieStore } from "./cookie-store.js";
import { topLevelDomain } from "./domains.js";
import { ConsoleLogger, LogLevel } from "./logger.js";
import type { Logger } from "./logger.js";
import type { AmplitudeOptions, Autocapture } from "./options.js";
import type { RemoteConfigClient } from "./remote-config.js";
import { webStore } from "./stores.js";
import type { Store } from "./stores.js";
import { createTransport } from "./transport.js";
import type { Transport } from "./transport.js";

/** What Amplitude remembers about a visitor between pages. */
export interface Remembered {
  debugLogsEnabled?: boolean | undefined;
  deferredSessionId?: number | undefined;
  deviceId?: string | undefined;
  lastEventId?: number | undefined;
  lastEventTime?: number | undefined;
  optOut?: boolean | undefined;
  pageCounter?: number | undefined;
  sessionId?: number | undefined;
  userId?: string | undefined;
}
export const readRemembered = (value: Fields): Remembered => ({
  debugLogsEnabled: isFlag(value.debugLogsEnabled)
    ? value.debugLogsEnabled
    : undefined,
  deferredSessionId: numberOf(value.deferredSessionId),
  deviceId: textOf(value.deviceId),
  lastEventId: numberOf(value.lastEventId),
  lastEventTime: numberOf(value.lastEventTime),
  optOut: isFlag(value.optOut) ? value.optOut : undefined,
  pageCounter: numberOf(value.pageCounter),
  sessionId: numberOf(value.sessionId),
  userId: textOf(value.userId),
});

export const defaultInstance = "$default_instance";
export const storageKey = (apiKey: string, area = "") =>
  ["AMP", area, apiKey.slice(0, 10)].filter(Boolean).join("_");

/** Amplitude keeps the last separator when the key is empty. */
export const unsentKey = (apiKey: string) =>
  `AMP_unsent_${apiKey.slice(0, 10)}`;

const hosts = {
  EU: "https://api.eu.amplitude.com",
  US: "https://api2.amplitude.com",
};
const ownUrls = new Set(
  Object.values(hosts).flatMap((host) => [`${host}/2/httpapi`, `${host}/batch`])
);

export const wantsRemoteConfig = ({
  fetchRemoteConfig = true,
  remoteConfig,
}: AmplitudeOptions) => remoteConfig?.fetchRemoteConfig ?? fetchRemoteConfig;

interface Environment {
  cookieStorage: Store;
  remembered: Remembered;
  signal: AbortSignal;
}

/** The options of one client with their defaults, and the state that is kept between pages. */
export class Settings {
  autocapture: Autocapture | undefined;
  defaultTracking: Autocapture | undefined;
  flushQueueSize: number;
  offline: boolean | null;
  remoteConfigClient: RemoteConfigClient | undefined;
  requestMetadata: Fields | undefined;
  storageProvider: Store;
  transportProvider: Transport;
  readonly apiKey: string;
  readonly cookieStorage: Store;
  readonly fetchRemoteConfig: boolean;
  readonly flushIntervalMillis: number;
  readonly flushMaxRetries: number;
  readonly instanceName: string;
  readonly loggerProvider: Logger;
  readonly options: AmplitudeOptions;
  readonly serverZone: "EU" | "US";
  readonly sessionTimeout: number;
  readonly signal: AbortSignal;
  readonly topLevelDomain: string;
  readonly #state: Remembered;

  constructor(
    apiKey: string,
    options: AmplitudeOptions,
    { cookieStorage, remembered, signal }: Environment
  ) {
    this.apiKey = apiKey;
    this.options = options;
    this.signal = signal;
    this.cookieStorage = cookieStorage;
    this.autocapture = options.autocapture;
    this.defaultTracking = options.autocapture ?? options.defaultTracking;
    this.fetchRemoteConfig = wantsRemoteConfig(options);
    this.flushIntervalMillis = options.flushIntervalMillis ?? 1000;
    this.flushMaxRetries = options.flushMaxRetries || 5;
    this.flushQueueSize = options.flushQueueSize || 30;
    this.instanceName = options.instanceName || defaultInstance;
    this.loggerProvider = options.loggerProvider ?? new ConsoleLogger();
    this.offline = options.offline === undefined ? false : options.offline;
    this.serverZone = options.serverZone === "EU" ? "EU" : "US";
    this.sessionTimeout = options.sessionTimeout ?? 1_800_000;
    this.storageProvider =
      options.storageProvider ??
      webStore("localStorage", (count) =>
        this.loggerProvider.error(
          `Failed to save ${count} events because the queue length exceeded 1000.`
        )
      );
    this.topLevelDomain = topLevelDomain(location.hostname);
    this.transportProvider = createTransport(options.transport);
    this.#state = { ...remembered };
    this.loggerProvider.enable(
      remembered.debugLogsEnabled
        ? LogLevel.Debug
        : (options.logLevel ?? LogLevel.Warn)
    );
    this.#save();
  }

  get uploadUrl() {
    const { serverUrl, useBatch } = this.options;
    return (
      serverUrl ||
      `${hosts[this.serverZone]}/${useBatch ? "batch" : "2/httpapi"}`
    );
  }
  get compresses() {
    return (
      ownUrls.has(this.uploadUrl) ||
      Boolean(this.options.enableRequestBodyCompression)
    );
  }

  get deviceId() {
    return this.#state.deviceId;
  }
  set deviceId(value) {
    this.#update({ deviceId: value });
  }
  get userId() {
    return this.#state.userId;
  }
  set userId(value) {
    this.#update({ userId: value });
  }
  get sessionId() {
    return this.#state.sessionId;
  }
  set sessionId(value) {
    this.#update({
      sessionId: value,
      ...(value !== undefined && { deferredSessionId: undefined }),
    });
  }
  /** The session to start when tracking is allowed again. -1 stands for a new one. */
  get deferredSessionId() {
    return this.#state.deferredSessionId;
  }
  set deferredSessionId(value) {
    if (value !== this.sessionId) {
      this.#update({ deferredSessionId: value });
    }
  }
  get optOut() {
    return this.#state.optOut ?? false;
  }
  set optOut(value) {
    this.#update({ optOut: value });
  }
  get lastEventTime() {
    return this.#state.lastEventTime;
  }
  set lastEventTime(value) {
    this.#update({ lastEventTime: value });
  }
  get lastEventId() {
    return this.#state.lastEventId;
  }
  set lastEventId(value) {
    this.#update({ lastEventId: value });
  }
  get pageCounter() {
    return this.#state.pageCounter;
  }
  set pageCounter(value) {
    this.#update({ pageCounter: value });
  }

  #update(change: Remembered) {
    const before = JSON.stringify(this.#state);
    Object.assign(this.#state, change);
    if (JSON.stringify(this.#state) !== before) {
      this.#save();
    }
  }
  #save() {
    if (this.signal.aborted) {
      return;
    }
    const state = this.#state;
    // Other Amplitude libraries read this cookie. Keep the member order of the original.
    const value = Object.fromEntries([
      ["deviceId", state.deviceId],
      ["userId", state.userId],
      ["sessionId", state.sessionId],
      ["deferredSessionId", state.deferredSessionId],
      ["optOut", this.optOut],
      ["lastEventTime", state.lastEventTime],
      ["lastEventId", state.lastEventId],
      ["pageCounter", state.pageCounter],
      ["debugLogsEnabled", state.debugLogsEnabled],
      [
        "cookieDomain",
        this.cookieStorage instanceof CookieStore
          ? this.cookieStorage.scope.domain
          : undefined,
      ],
    ]);
    this.cookieStorage.set(storageKey(this.apiKey), fieldsOf(value));
  }
}
