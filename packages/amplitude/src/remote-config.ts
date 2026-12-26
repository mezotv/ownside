import { pause, quietly } from "@ownside/core/async";
import { replyText } from "@ownside/core/request";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { isFields, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Logger } from "./logger.js";

interface Subscriber {
  key: string;
  notify: (config: Fields | undefined) => void;
}
const attempts = 3;
const longestReply = 5 * 1024 * 1024;
const attemptTimeout = 1000;
const freshFor = 300_000;
const servers = {
  EU: "https://sr-client-cfg.eu.amplitude.com/config",
  US: "https://sr-client-cfg.amplitude.com/config",
};

const select = (config: Fields, key: string) => {
  let current: Value = config;
  for (const name of key.split(".")) {
    current = isFields(current) ? current[name] : undefined;
  }
  return isFields(current) ? current : undefined;
};

/** Reads the settings of a project as JSON. A copy in storage answers first on later visits. */
export class RemoteConfigClient {
  readonly #address: string;
  readonly #logger: Logger;
  readonly #signal: AbortSignal;
  readonly #storageKey: string;
  readonly #subscribers = new Set<Subscriber>();
  #fetching: Promise<Fields | undefined> | undefined;
  #isRefused = false;
  #lastSuccess = 0;

  constructor(
    apiKey: string,
    {
      logger,
      serverUrl,
      signal,
      zone,
    }: {
      logger: Logger;
      serverUrl: string | undefined;
      signal: AbortSignal;
      zone: "EU" | "US";
    }
  ) {
    const server = serverUrl || servers[zone];
    this.#address = `${server}/${encodeURIComponent(apiKey)}?config_group=browser`;
    this.#logger = logger;
    this.#signal = signal;
    this.#storageKey = `AMP_remote_config_${apiKey.slice(0, 10)}`;
  }

  /** Resolves after the first answer. The stored copy and the fetched settings are both reported. */
  async subscribe(key: string, notify: Subscriber["notify"]) {
    const subscriber = { key, notify };
    this.#subscribers.add(subscriber);
    const stored = this.#readStored();
    const fetched = this.#deliver(subscriber);
    if (stored) {
      notify(select(stored, key));
    } else {
      await fetched;
    }
    return () => {
      this.#subscribers.delete(subscriber);
    };
  }
  /** Fetch the settings again, at most once in five minutes. */
  async updateConfigs() {
    if (Date.now() - this.#lastSuccess < freshFor) {
      return;
    }
    const config = await this.#load();
    this.#store(config);
    for (const { key, notify } of this.#subscribers) {
      notify(config && select(config, key));
    }
  }

  async #deliver(subscriber: Subscriber) {
    const config = await this.#load();
    if (this.#signal.aborted) {
      return;
    }
    if (this.#subscribers.has(subscriber)) {
      subscriber.notify(config && select(config, subscriber.key));
    }
    this.#store(config);
  }
  #readStored() {
    const stored = parseFields(readStorage("localStorage", this.#storageKey));
    return isFields(stored?.remoteConfig) ? stored.remoteConfig : undefined;
  }
  #store(config: Fields | undefined) {
    if (!this.#signal.aborted) {
      const entry = Object.fromEntries([
        ["remoteConfig", config ?? null],
        ["lastFetch", new Date()],
      ]);
      writeStorage("localStorage", this.#storageKey, JSON.stringify(entry));
    }
  }
  #load() {
    this.#fetching ??= this.#fetch();
    return this.#fetching;
  }
  async #fetch() {
    try {
      return await this.#tryFetch(1);
    } finally {
      this.#fetching = undefined;
    }
  }
  async #tryFetch(attempt: number): Promise<Fields | undefined> {
    if (this.#isRefused || this.#signal.aborted) {
      return;
    }
    const { config, isFinal } = await this.#attempt();
    if (config) {
      this.#lastSuccess = Date.now();
      return config;
    }
    if (isFinal || attempt === attempts) {
      return;
    }
    const wait = Math.floor((Math.random() * attemptTimeout) / attempts);
    await quietly(pause(this.#signal, wait));
    return this.#signal.aborted ? undefined : await this.#tryFetch(attempt + 1);
  }
  async #attempt(): Promise<{ config?: Fields; isFinal: boolean }> {
    try {
      const response = await fetch(this.#address, {
        headers: { Accept: "*/*" },
        method: "GET",
        signal: AbortSignal.any([
          this.#signal,
          AbortSignal.timeout(attemptTimeout),
        ]),
      });
      const { status } = response;
      if (response.ok) {
        const config = parseFields(
          (await replyText(response, longestReply, this.#signal)) ?? ""
        );
        return config ? { config, isFinal: true } : { isFinal: false };
      }
      this.#isRefused = status === 401 || status === 403;
      if (this.#isRefused) {
        this.#logger.error(
          `Remote config client fetch failed with ${status}. Invalid API key; future fetches will be skipped.`
        );
      }
      return { isFinal: status >= 400 && status < 500 && status !== 429 };
    } catch (error) {
      this.#logger.debug("Remote config request failed", String(error));
      return { isFinal: false };
    }
  }
}
