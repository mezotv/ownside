import { randomId } from "@ownside/core/crypto";
import {
  fieldsOf,
  isFields,
  isFlag,
  isPresent,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Consent } from "./consent.js";
import { encodeQuery } from "./encoding.js";
import { previewToken } from "./environment.js";
import { FlagStore, purgeFlags } from "./flag-store.js";
import type { PendingEvent, Variant } from "./flag-store.js";
import type { Logger } from "./logger.js";
import { libraryVersion } from "./options.js";
import type { FlagOptions } from "./options.js";
import { eventMatchesCriteria } from "./targeting.js";

export type { Variant } from "./flag-store.js";
export interface FlagObserver {
  changed: (flags: Map<string, Variant>) => void;
  /** The first request has finished, with or without flags. */
  ready: () => void;
  reset: () => void;
}
export interface FlagHost {
  readonly config: { flags: boolean | FlagOptions; token: string };
  readonly consent: Consent;
  readonly logger: Logger;
  readonly observer: FlagObserver;
  readonly signal: AbortSignal;
  endpoint: () => string;
  property: (name: string) => Value;
  setFlags: (options: FlagOptions) => void;
  track: (event: string, properties: Fields) => void;
}
type Fallback = Value;
type Reason = NonNullable<Variant["fallback_reason"]>;
interface Timing {
  completed?: number;
  started?: number;
  trace?: string;
}
interface VariantOptions {
  openfeature_provider?: boolean;
}

const traceparent = () => {
  const trace = randomId().replaceAll("-", "");
  const parent = randomId().replaceAll("-", "").slice(0, 16);
  return `00-${trace}-${parent}-01`;
};
const fallbackOf = (value: Fallback, reason: Reason): Variant => ({
  ...(isFields(value) ? value : { value }),
  fallback_reason: reason,
  variant_source: "fallback",
});
const variantOf = (reply: Fields): Variant => {
  const variant: Variant = {
    experiment_id: reply.experiment_id,
    is_experiment_active: reply.is_experiment_active,
    is_qa_tester: reply.is_qa_tester,
    key: reply.variant_key,
    value: reply.variant_value,
    variant_source: "network",
  };
  if (reply.is_preview === true) {
    variant.is_preview = true;
  }
  return variant;
};
const eventId = (flag: string, hash: Value) => `${flag}:${String(hash)}`;
const isoTime = (time: number | undefined) =>
  time === undefined ? null : new Date(time).toISOString();

const loadTargeting = () => Promise.resolve({ eventMatchesCriteria });

/** Feature flags and experiments. Reading a variant reports the exposure once. */
export class Flags {
  readonly #host: FlagHost;
  #activated = new Set<string>();
  #expiresAt: number | undefined;
  #fetching: Promise<void> | undefined;
  #flags: Map<string, Variant> | undefined;
  #inProgress = false;
  #loaded: Promise<void> | undefined;
  #pending: Record<string, PendingEvent> = {};
  #reported = new Set<string>();
  #reportedVisual = new Set<string>();
  #store: FlagStore | undefined;
  #timing: Timing = {};

  constructor(host: FlagHost) {
    this.#host = host;
  }

  get #options(): FlagOptions {
    const { flags } = this.#host.config;
    return flags === true || flags === false ? {} : flags;
  }
  get #enabled() {
    return Boolean(this.#host.config.flags) && this.#host.consent.canFetch;
  }
  #context(): Fields {
    // The text of the request keeps the order of these properties.
    return Object.fromEntries([
      ["distinct_id", this.#host.property("distinct_id")],
      ["device_id", this.#host.property("$device_id")],
      ...Object.entries(this.#options.context ?? {}),
    ]);
  }

  /** Load saved flags, then request current ones. */
  start() {
    const { config, consent, logger, observer, signal } = this.#host;
    if (!consent.canFetch) {
      return;
    }
    this.#store = new FlagStore(this.#options.persistence, {
      canPersist: () => !signal.aborted && consent.canPersist,
      logger,
      token: config.token,
    });
    this.#loaded = this.#restore(this.#store);
    const begin = async () => {
      try {
        await this.#loaded;
        await this.#request();
      } catch {
        logger.error("Error initializing feature flags");
      }
      observer.ready();
    };
    begin();
  }
  async #restore(store: FlagStore) {
    const saved = previewToken()
      ? undefined
      : await store.load(this.#context());
    if (saved) {
      this.#flags = saved.flags;
      this.#pending = saved.pending;
      this.#expiresAt = saved.expiresAt;
      this.#host.observer.changed(saved.flags);
    }
  }

  /** Forget the flags of the previous visitor and request new ones. */
  async reset() {
    const store = this.#store;
    if (!store) {
      return;
    }
    this.#flags = undefined;
    this.#pending = {};
    this.#activated = new Set();
    this.#reported = new Set();
    this.#reportedVisual = new Set();
    this.#expiresAt = undefined;
    this.#inProgress = false;
    this.#host.observer.reset();
    const renew = async () => {
      await store.clear();
      await this.#request();
    };
    this.#fetching = renew();
    try {
      await this.#fetching;
    } catch {
      this.#host.logger.error("Error during flags reset");
    }
  }
  purge() {
    purgeFlags(this.#host.config.token);
  }

  #request(): Promise<void> {
    if (!this.#enabled) {
      return Promise.resolve();
    }
    const fetching = this.#fetch();
    this.#fetching = fetching;
    // Callers that wait for flags handle the failure. Nobody may be waiting.
    Promise.allSettled([fetching]);
    return fetching;
  }
  async #fetch() {
    const { config, logger, signal } = this.#host;
    const context = this.#context();
    const trace = traceparent();
    const preview = previewToken();
    const query = new URLSearchParams({
      $lib_version: libraryVersion,
      context: JSON.stringify(context),
      mp_lib: "web",
      token: config.token,
    });
    if (preview) {
      query.set("mp_preview_token", preview);
    }
    const started = Date.now();
    this.#inProgress = true;
    try {
      const response = await fetch(`${this.#host.endpoint()}?${query}`, {
        headers: {
          Authorization: `Basic ${btoa(`${config.token}:`)}`,
          traceparent: trace,
        },
        method: "GET",
        signal,
        ...(preview && { referrerPolicy: "no-referrer" as const }),
      });
      this.#inProgress = false;
      this.#timing = { completed: Date.now(), started };
      const reply: Value = await response.json();
      this.#accept(fieldsOf(reply), trace);
      await this.#store?.save(context, this.#flags ?? new Map(), this.#pending);
    } catch (error) {
      this.#inProgress = false;
      const failure = preview
        ? new Error("Error fetching preview flags")
        : error;
      logger.error(String(failure));
      throw failure;
    }
  }

  #accept(reply: Fields, trace: string) {
    if (isFields(reply.preview_error)) {
      this.#host.logger.warn(
        "The shared preview is unavailable; using normal flags",
        reply.preview_error.code
      );
    }
    if (!isFields(reply.flags)) {
      throw new Error("No flags in API response");
    }
    const current = this.#flags;
    const next = new Map<string, Variant>();
    for (const [name, value] of Object.entries(reply.flags)) {
      const variant = variantOf(fieldsOf(value));
      const own = [...this.#activated].filter((id) =>
        id.startsWith(`${name}:`)
      );
      if (variant.is_preview) {
        for (const id of own) {
          this.#activated.delete(id);
        }
        next.set(name, variant);
      } else {
        // A first-time event has already changed this flag for the visitor.
        const kept = own.length > 0 ? current?.get(name) : variant;
        if (kept) {
          next.set(name, kept);
        }
      }
    }
    const pending: Record<string, PendingEvent> = {};
    for (const entry of listOf(reply.pending_first_time_events)) {
      const event = fieldsOf(entry);
      const flag = String(event.flag_key);
      const id = eventId(flag, event.first_time_event_hash);
      if (!next.get(flag)?.is_preview && !this.#activated.has(id)) {
        pending[id] = {
          event_name: String(event.event_name),
          first_time_event_hash: String(event.first_time_event_hash),
          flag_id: String(event.flag_id),
          flag_key: flag,
          pending_variant: fieldsOf(event.pending_variant),
          project_id: event.project_id,
          property_filters: event.property_filters,
        };
      }
    }
    for (const id of this.#activated) {
      const [name = ""] = id.split(":");
      const kept = current?.get(name);
      if (kept && !next.has(name)) {
        next.set(name, kept);
      }
    }
    this.#flags = next;
    this.#pending = pending;
    this.#reported = new Set();
    this.#reportedVisual = new Set();
    this.#expiresAt = undefined;
    this.#timing.trace = trace;
    this.#host.observer.changed(next);
  }

  /** Apply the variants that a first occurrence of this event unlocks. */
  onEvent(event: string, properties: Fields) {
    let changed = false;
    for (const [id, pending] of Object.entries(this.#pending)) {
      const flag = pending.flag_key;
      if (this.#activated.has(id) || this.#flags?.get(flag)?.is_preview) {
        continue;
      }
      const { error, matches } = eventMatchesCriteria(
        event,
        properties,
        pending
      );
      if (error) {
        this.#host.logger.error(`Error checking flag "${flag}": ${error}`);
      } else if (matches) {
        const variant = variantOf(pending.pending_variant);
        this.#flags?.set(flag, {
          experiment_id: variant.experiment_id,
          is_experiment_active: variant.is_experiment_active,
          key: variant.key,
          value: variant.value,
        });
        this.#reported.delete(flag);
        this.#reportedVisual.delete(flag);
        this.#activated.add(id);
        changed = true;
        this.#recordFirstEvent(pending);
      }
    }
    if (changed && this.#flags) {
      this.#host.observer.changed(this.#flags);
    }
  }
  async #recordFirstEvent(pending: PendingEvent) {
    const { config, consent, logger } = this.#host;
    if (!consent.canFetch) {
      return;
    }
    const endpoint = this.#host.endpoint().replace(/\/$/u, "");
    const query = encodeQuery({ $lib_version: libraryVersion, mp_lib: "web" });
    try {
      await fetch(`${endpoint}/${pending.flag_id}/first-time-events?${query}`, {
        body: JSON.stringify({
          distinct_id: this.#host.property("distinct_id"),
          first_time_event_hash: pending.first_time_event_hash,
          project_id: pending.project_id,
        }),
        headers: {
          Authorization: `Basic ${btoa(`${config.token}:`)}`,
          "Content-Type": "application/json",
          traceparent: traceparent(),
        },
        method: "POST",
      });
    } catch (error) {
      logger.error("Failed to record a first-time event", String(error));
    }
  }

  get #expired() {
    return this.#expiresAt !== undefined && Date.now() >= this.#expiresAt;
  }
  are_flags_ready() {
    if (!this.#enabled) {
      this.#host.logger.error("Feature Flags not enabled");
    }
    return Boolean(this.#flags);
  }
  /** Request the flags again. A request that is under way is shared. */
  load_flags() {
    if (!this.#enabled || !this.#store) {
      return Promise.resolve();
    }
    return this.#inProgress && this.#fetching
      ? this.#fetching
      : this.#request();
  }
  when_ready() {
    return this.#fetching ?? Promise.resolve();
  }
  /** Change the context that Mixpanel uses to assign variants. */
  async update_context(context: Fields, options: { replace?: boolean } = {}) {
    if (!this.#enabled) {
      this.#host.logger.critical("Feature Flags not enabled");
      return;
    }
    const current = options.replace ? {} : this.#options.context;
    this.#host.setFlags({
      ...this.#options,
      context: { ...current, ...context },
    });
    try {
      await this.#request();
    } catch {
      this.#host.logger.error("Error fetching flags after a context change");
    }
  }

  /** Wait for flags according to the persistence policy. */
  async #settled(): Promise<Reason | undefined> {
    if (!this.#loaded || !this.#store) {
      this.#host.logger.critical("Feature Flags not initialized");
      return "NOT_READY";
    }
    const { policy } = this.#store;
    await this.#loaded;
    const preferSaved = policy === "persistenceUntilNetworkSuccess";
    if (preferSaved && this.#flags && !this.#expired) {
      return;
    }
    if (!this.#fetching) {
      return "NOT_READY";
    }
    try {
      await this.#fetching;
    } catch {
      if (preferSaved || !this.#flags) {
        return "BACKEND_ERROR";
      }
    }
  }

  async get_variant(
    name: string,
    fallback?: Fallback,
    options?: VariantOptions
  ): Promise<Variant> {
    const failure = await this.#settled();
    return failure
      ? fallbackOf(fallback, failure)
      : this.get_variant_sync(name, fallback, options);
  }
  get_variant_sync(
    name: string,
    fallback?: Fallback,
    options?: VariantOptions
  ): Variant {
    if (this.#expired || !this.#flags) {
      return fallbackOf(fallback, "NOT_READY");
    }
    const variant = this.#flags.get(name);
    if (!variant) {
      return fallbackOf(fallback, "FLAG_NOT_FOUND");
    }
    this.#report(name, variant, "feature_flag", options);
    return variant;
  }
  async get_all_variants() {
    const failure = await this.#settled();
    return failure ? new Map<string, Variant>() : this.get_all_variants_sync();
  }
  get_all_variants_sync() {
    return this.#expired || !this.#flags
      ? new Map<string, Variant>()
      : this.#flags;
  }
  async get_variant_value(name: string, fallback?: Value) {
    const { value } = await this.get_variant(name, { value: fallback });
    return value;
  }
  get_variant_value_sync(name: string, fallback?: Value) {
    return this.get_variant_sync(name, { value: fallback }).value;
  }
  /** @deprecated Use `get_variant_value`. */
  get_feature_data(name: string, fallback?: Value) {
    return this.get_variant_value(name, fallback);
  }
  async is_enabled(name: string, fallback = false) {
    await this.get_variant_value(name);
    return this.is_enabled_sync(name, fallback);
  }
  is_enabled_sync(name: string, fallback = false) {
    const value = this.get_variant_value_sync(name, fallback);
    if (isFlag(value)) {
      return value;
    }
    this.#host.logger.error(`Feature flag "${name}" is not a boolean`);
    return fallback;
  }
  /** The rule matcher that Mixpanel loads from its CDN. */
  readonly getTargeting = loadTargeting;

  reportVisual(name: string, variant: Variant) {
    this.#report(name, variant, "visual");
  }
  #report(
    name: string,
    variant: Variant,
    kind: "feature_flag" | "visual",
    options?: VariantOptions
  ) {
    const reported = kind === "visual" ? this.#reportedVisual : this.#reported;
    if (variant.is_preview || reported.has(name)) {
      return;
    }
    reported.add(name);
    const { completed, started, trace } = this.#timing;
    const properties: Fields = {
      $experiment_type: kind,
      "Experiment name": name,
      "Variant fetch complete time": isoTime(completed),
      "Variant fetch latency (ms)":
        completed === undefined || started === undefined
          ? undefined
          : completed - started,
      "Variant fetch start time": isoTime(started),
      "Variant fetch traceparent": trace,
      "Variant name": variant.key,
    };
    const optional = {
      $experiment_id: variant.experiment_id,
      $is_experiment_active: variant.is_experiment_active,
      $is_qa_tester: variant.is_qa_tester,
      $matched_url: variant.matched_url,
      $persisted_at_in_ms: variant.persisted_at_in_ms,
      $ttl_in_ms: variant.ttl_in_ms,
      $variant_source: variant.variant_source,
    };
    for (const [key, value] of Object.entries(optional)) {
      if (isPresent(value)) {
        properties[key] = value;
      }
    }
    if (options?.openfeature_provider === true) {
      properties.$openfeature_provider = true;
    }
    this.#host.track("$experiment_started", properties);
  }
}
