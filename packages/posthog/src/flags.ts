import { FlagCache, activeKeys, flagRecordsOf } from "./flag-cache.js";
import { describeFlagUse } from "./flag-exposure.js";
import type { FlagEvent } from "./flag-exposure.js";
import { FlagLoader } from "./flag-loader.js";
import { publicDetails, readFlags } from "./flag-records.js";
import type { FlagRecord, FlagValue, FlagValues } from "./flag-records.js";
import { refreshFlags } from "./flag-refresh.js";
import type { Feature, Host } from "./host.js";
import { stored } from "./property-names.js";
import {
  decodePayload,
  isRecord,
  listOf,
  recordOf,
  sameValue,
  stringify,
  textOf,
  textsOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

export interface FlagLookup {
  /** Set to false to read a flag without reporting its use. */
  send_event?: boolean;
  /** Ignore values from an earlier page view. */
  fresh?: boolean;
}
export interface FlagResult {
  key: string;
  enabled: boolean;
  variant: string | undefined;
  payload: Value;
}
export type FlagListener = (
  keys: string[],
  values: FlagValues,
  context?: { errorsLoading?: boolean | undefined }
) => void;
export interface FlagOverrides {
  flags?: string[] | FlagValues | false;
  payloads?: Properties | false;
  suppressWarning?: boolean;
}
export interface EarlyAccessFeature {
  name: string;
  flagKey: string | null;
  [key: string]: Value;
}
export type EarlyAccessListener = (features: Value) => void;
/** For each flag, the values that were reported. */
type History = Record<string, string[]>;
interface Pending {
  value: string;
  calledKey: string | undefined;
  context: Properties;
}

const isOverrides = (
  options: FlagValues | FlagOverrides
): options is FlagOverrides => "flags" in options || "payloads" in options;
const enable = (keys: readonly string[]): FlagValues =>
  Object.fromEntries(keys.map((key) => [key, true]));

/** Feature flags: loading, reading, overriding and reporting their use. */
export class FeatureFlags implements Feature {
  readonly #host: Host;
  readonly #cache: FlagCache;
  readonly #loader: FlagLoader;
  readonly #refresh: ReturnType<typeof refreshFlags>;
  #listeners: FlagListener[] = [];
  #reloadListeners: (() => void)[] = [];
  #ready = false;
  #notifying = false;
  #refreshedStale = false;
  #reporting = false;
  #pending = new Map<string, Pending>();
  readonly #failures = new Map<string, number>();

  constructor(
    host: Host,
    options: Pick<
      ConstructorParameters<typeof FlagLoader>[2],
      "beforeFlags" | "disabled" | "initialProperties" | "measure"
    >
  ) {
    this.#host = host;
    this.#cache = new FlagCache(host);
    this.#loader = new FlagLoader(host, this.#cache, {
      ...options,
      isNotifying: () => this.#notifying,
      onReloading: () => {
        for (const listener of this.#reloadListeners) {
          listener();
        }
      },
      onReply: (failed) => {
        this.#ready = true;
        if (!failed) {
          this.#refreshedStale = false;
        }
        this.#notify(failed);
      },
    });
    this.#refresh = refreshFlags(host, () => this.reloadFeatureFlags());
    this.watch();
  }
  /** Follow changes that other tabs make. */
  watch() {
    this.#host.persistence.onFlagsChanged = () => {
      this.#cache.dropTemporary();
      this.#notify();
    };
  }
  start() {
    this.#refresh.configure();
    this.#cache.describe();
    this.initialize();
  }
  onOptions() {
    this.#refresh.configure();
  }

  /** Apply the evaluations that the page was started with. */
  initialize() {
    const { featureFlagPayloads: payloads = {}, featureFlags: flags = {} } =
      this.#host.config.bootstrap;
    const values = Object.fromEntries(
      Object.entries(flags).filter(([, value]) => value !== undefined)
    );
    if (Object.keys(values).length === 0) {
      return;
    }
    const reply: Properties = {
      featureFlagPayloads: Object.fromEntries(
        Object.entries(payloads).filter(([key]) => values[key])
      ),
      featureFlags: values,
    };
    this.receivedFeatureFlags(reply, false, { persist: false });
  }
  receivedFeatureFlags(
    reply: Properties,
    failed = false,
    options: { persist?: boolean; partialResponse?: boolean } = {}
  ) {
    this.#ready = true;
    this.#cache.apply(reply, readFlags(reply), {
      failed,
      partial: options.partialResponse === true,
      temporary: options.persist === false,
    });
    this.#notify(failed || undefined);
  }
  /** Set evaluations that the page obtained in another way. */
  updateFlags(
    flags: FlagValues,
    payloads: Properties = {},
    { merge = false } = {}
  ) {
    const values = merge
      ? { ...recordOf(this.#cache.get(stored.flagValues)), ...flags }
      : flags;
    const all = merge
      ? { ...recordOf(this.#cache.get(stored.flagPayloads)), ...payloads }
      : payloads;
    this.receivedFeatureFlags({
      flags: Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          key,
          {
            enabled: Boolean(value),
            key,
            variant: textOf(value),
            ...(all[key] !== undefined && {
              metadata: { id: 0, payload: all[key] },
            }),
          },
        ])
      ),
    });
  }

  #notify(errorsLoading?: boolean) {
    this.#cache.describe();
    const { flags, values } = this.#active();
    const nested = this.#notifying;
    this.#notifying = true;
    for (const listener of this.#listeners) {
      try {
        listener(flags, values, { errorsLoading });
      } catch (error) {
        this.#host.log.error("A feature flag listener failed", String(error));
      }
    }
    this.#notifying = nested;
  }
  #active() {
    const { values } = this.#cache;
    const flags = activeKeys(values);
    return {
      flags,
      values: Object.fromEntries(
        Object.entries(values).filter(([, value]) => value)
      ),
    };
  }
  onFeatureFlags(listener: FlagListener) {
    this.#listeners = [...this.#listeners, listener];
    if (this.#ready) {
      const { flags, values } = this.#active();
      try {
        listener(flags, values);
      } catch (error) {
        this.#host.log.error("A feature flag listener failed", String(error));
      }
    }
    return () => this.removeFeatureFlagsHandler(listener);
  }
  addFeatureFlagsHandler(listener: FlagListener) {
    this.#listeners = [...this.#listeners, listener];
  }
  removeFeatureFlagsHandler(listener: FlagListener) {
    this.#listeners = this.#listeners.filter((item) => item !== listener);
  }
  onReloading(listener: () => void) {
    this.#reloadListeners = [...this.#reloadListeners, listener];
    return () => {
      this.#reloadListeners = this.#reloadListeners.filter(
        (item) => item !== listener
      );
    };
  }

  get hasLoadedFlags() {
    return this.#ready;
  }
  get eventProperties() {
    return this.#cache.eventProperties;
  }
  getFlags() {
    return Object.keys(this.#cache.values);
  }
  getFlagVariants() {
    return this.#cache.values;
  }
  getFlagPayloads() {
    return this.#cache.payloads;
  }
  getFlagsWithDetails() {
    return Object.fromEntries(
      Object.entries(this.#cache.records).map(([key, record]) => [
        key,
        publicDetails(record),
      ])
    );
  }
  getAllFeatureFlags(): FlagResult[] {
    const { payloads } = this.#cache;
    return Object.entries(this.#cache.values).map(([key, value]) => ({
      enabled: Boolean(value),
      key,
      payload: decodePayload(payloads[key]),
      variant: textOf(value),
    }));
  }
  getFeatureFlagDetails(key: string) {
    const record = this.#cache.records[key];
    return record && publicDetails(record);
  }

  reloadFeatureFlags() {
    this.#loader.reload();
  }
  reloadFeatureFlagsAsync = async () => ({
    status: await this.#loader.reloadAndWait(),
  });
  ensureFlagsLoaded() {
    if (!this.#ready && !this.#loader.pending) {
      this.reloadFeatureFlags();
    }
  }
  setReloadingPaused(paused: boolean) {
    this.#loader.paused = paused;
  }
  setAnonymousDistinctId(id: string | undefined) {
    this.#loader.previousId = id;
  }
  resetFlagCallReported() {
    this.#cache.remove(stored.flagCalls);
    this.#pending.clear();
    this.#failures.clear();
  }

  /** Values are not trusted before the first load, or after the cache expired. */
  #unavailable(key: string) {
    const failed = Boolean(this.#cache.details[key]?.failed);
    if (!this.#ready && this.getFlags().length === 0 && !failed) {
      this.#host.log.warn(
        `Feature flag "${key}" was read before flags loaded.`
      );
      return true;
    }
    if (!this.#cache.isStale) {
      this.#refreshedStale = false;
      return false;
    }
    if (!this.#refreshedStale && !this.#loader.loading && !this.#notifying) {
      this.#refreshedStale = true;
      this.reloadFeatureFlags();
    }
    return true;
  }
  getFeatureFlag(key: string, options: FlagLookup = {}): FlagValue | undefined {
    const result = this.getFeatureFlagResult(key, options);
    return result?.variant ?? result?.enabled;
  }
  isFeatureEnabled(
    key: string,
    options: FlagLookup & { defaultValue?: boolean } = {}
  ) {
    const value = this.getFeatureFlag(key, options);
    return value === undefined ? options.defaultValue : Boolean(value);
  }
  getFeatureFlagPayload(key: string) {
    return this.getFeatureFlagResult(key, { send_event: false })?.payload;
  }
  getFeatureFlagResult(
    key: string,
    options: FlagLookup = {}
  ): FlagResult | undefined {
    if ((options.fresh && !this.#loader.fresh) || this.#unavailable(key)) {
      return;
    }
    const { known, payload, value } = this.#cache.lookup(key);
    this.#report(key, value, payload, options);
    return known
      ? {
          enabled: Boolean(value),
          key,
          payload: decodePayload(payload),
          variant: textOf(value),
        }
      : undefined;
  }

  #reported(): History {
    return Object.fromEntries(
      Object.entries(recordOf(this.#cache.get(stored.flagCalls))).map(
        ([key, value]) => [key, textsOf(value)]
      )
    );
  }
  #context(): Properties {
    return {
      distinctId: this.#host.distinctId,
      groups: { ...this.#host.groups },
      sessionId: this.#host.config.advanced_feature_flags_dedup_per_session
        ? this.#host.session?.check(true).sessionId
        : undefined,
    };
  }
  #hold(key: string, value: string, calledKey?: string) {
    this.#pending.set(key, { calledKey, context: this.#context(), value });
  }
  /** The calls reported so far. A new session starts an empty list when the page asks for that. */
  #history() {
    const session = this.#host.config.advanced_feature_flags_dedup_per_session
      ? this.#host.session?.check(true).sessionId
      : undefined;
    const renewed =
      session && session !== this.#cache.get(stored.flagCallsSession)
        ? session
        : undefined;
    return { renewed, reported: renewed ? {} : this.#reported() };
  }
  #use(key: string, value: FlagValue | undefined) {
    return this.#cache.isOverridden(key)
      ? undefined
      : describeFlagUse(
          key,
          value,
          flagRecordsOf(this.#cache.get(stored.flagDetails))[key],
          this.#host.groups
        );
  }

  #report(
    key: string,
    value: FlagValue | undefined,
    payload: Value,
    options: FlagLookup
  ) {
    const { renewed, reported } = this.#history();
    const silent = "send_event" in options && !options.send_event;
    const { capturing, limited } = this.#host;
    if (silent) {
      this.#saveHistory(reported, renewed);
    } else if (capturing && !limited) {
      this.#pending.delete(key);
      this.#send(key, value, payload, { renewed, reported });
    } else {
      this.#defer(key, value, reported, renewed);
    }
  }
  #saveHistory(reported: History, renewed: string | undefined) {
    if (renewed) {
      this.#cache.set({
        [stored.flagCalls]: reported,
        [stored.flagCallsSession]: renewed,
      });
    }
  }
  /** Remember a use that cannot be sent now. */
  #defer(
    key: string,
    value: FlagValue | undefined,
    known: History,
    renewed: string | undefined
  ) {
    let reported = known;
    if (!this.#host.capturing && Object.keys(known).length > 0) {
      reported = {};
      this.#cache.set({ [stored.flagCalls]: reported });
    }
    const use = this.#use(key, value);
    const names = [use?.calledKey ?? String(value), use?.exposureKey];
    if (names.some((name) => name && !reported[key]?.includes(name))) {
      this.#hold(key, String(value), use?.calledKey);
    }
    this.#saveHistory(reported, renewed);
  }
  #send(
    key: string,
    value: FlagValue | undefined,
    payload: Value,
    { renewed, reported }: { renewed: string | undefined; reported: History }
  ) {
    const text = String(value);
    const use = this.#use(key, value);
    const calledKey = use?.calledKey ?? text;
    const isNew = (name: string | undefined) =>
      name !== undefined && !reported[key]?.includes(name);
    const called = isNew(calledKey);
    if (!called && !isNew(use?.exposureKey)) {
      this.#saveHistory(reported, renewed);
      return;
    }
    const details = this.#describe(key, value, payload);
    if (use) {
      this.#saveHistory(reported, renewed);
      const events = use.describe(details);
      const hold = () => this.#hold(key, text, use.calledKey);
      const context = called
        ? this.#sendOnce(key, calledKey, events.called, hold)
        : undefined;
      if (use.exposureKey && isNew(use.exposureKey) && events.exposure) {
        this.#sendOnce(key, use.exposureKey, events.exposure, hold, context);
      }
      return;
    }
    const next: Properties = {
      [stored.flagCalls]: {
        ...reported,
        [key]: [...(reported[key] ?? []), text],
      },
    };
    if (renewed) {
      next[stored.flagCallsSession] = renewed;
    }
    this.#cache.set(next);
    const sent = this.#host.capture("$feature_flag_called", details);
    if (!sent && this.#host.limited) {
      this.#forget(key, text);
      this.#hold(key, text);
    }
  }
  #forget(key: string, name: string) {
    const reported = this.#reported();
    if (reported[key]?.includes(name)) {
      reported[key] = reported[key].filter((item) => item !== name);
      this.#cache.set({ [stored.flagCalls]: reported });
    }
  }

  /** Send an event with rule details, and pair the exposure with the same visitor and session. */
  #sendOnce(
    key: string,
    name: string,
    { event, keep, omit, properties }: FlagEvent,
    hold: () => void,
    expected?: string
  ) {
    const reported = this.#reported();
    const failureKey = key + name;
    const failures = this.#failures.get(failureKey) ?? 0;
    if (reported[key]?.includes(name) || failures > 1) {
      return;
    }
    this.#cache.set({
      [stored.flagCalls]: {
        ...reported,
        [key]: [...(reported[key] ?? []), name].slice(-10),
      },
    });
    let failed = false;
    let mismatch = false;
    let context: string | undefined;
    let session: string | undefined;
    const result = this.#host.capture(event, properties, undefined, {
      failed: () => {
        failed = true;
      },
      keep,
      omit,
      resolved: (final) => {
        session = textOf(final.$session_id);
        context = stringify([
          final.distinct_id,
          final.$groups,
          session,
          final.$process_person_profile,
        ]);
        mismatch = expected !== undefined && context !== expected;
        return !mismatch;
      },
    });
    const accepted =
      (result !== undefined || !this.#host.limited) && this.#host.capturing;
    if (!accepted) {
      hold();
    }
    if (failed) {
      this.#failures.set(failureKey, failures + 1);
    }
    const sent = accepted && !failed && !mismatch;
    if (!sent) {
      this.#forget(key, name);
    }
    if (
      this.#host.config.advanced_feature_flags_dedup_per_session &&
      session &&
      session !== this.#cache.get(stored.flagCallsSession)
    ) {
      this.#cache.set({
        [stored.flagCalls]: sent ? { [key]: [name] } : {},
        [stored.flagCallsSession]: session,
      });
    }
    return context;
  }

  #describe(key: string, value: FlagValue | undefined, payload: Value) {
    const record: FlagRecord = this.#cache.records[key] ?? {};
    const metadata = recordOf(record.metadata);
    const reason = recordOf(record.reason);
    const { featureFlagPayloads: payloads, featureFlags: flags } =
      this.#host.config.bootstrap;
    const errors = textsOf(this.#cache.get(stored.flagErrors));
    if (value === undefined) {
      errors.push(record.failed ? "evaluation_failed" : "flag_missing");
    }
    const properties: Properties = {
      $feature_flag: key,
      $feature_flag_bootstrapped_payload: payloads?.[key] ?? null,
      $feature_flag_bootstrapped_response: flags?.[key] ?? null,
      $feature_flag_evaluated_at:
        this.#cache.get(stored.flagEvaluatedAt) || undefined,
      $feature_flag_payload: payload ?? null,
      $feature_flag_request_id:
        this.#cache.get(stored.flagRequestId) || undefined,
      $feature_flag_response: value,
      $used_bootstrap_value: !this.#loader.fresh,
    };
    const optional: Properties = {
      $feature_flag_error: errors.join(",") || undefined,
      $feature_flag_has_experiment: metadata.has_experiment,
      $feature_flag_id: metadata.id || undefined,
      $feature_flag_original_payload: metadata.original_payload || undefined,
      $feature_flag_original_response:
        record.original_variant ?? record.original_enabled,
      $feature_flag_reason: reason.description ?? reason.code,
      $feature_flag_version: metadata.version,
    };
    for (const [name, item] of Object.entries(optional)) {
      if (item !== undefined && item !== "") {
        properties[name] = item;
      }
    }
    return properties;
  }

  /** Report flags that were read while events could not be sent. */
  sendFlagCallsPendingCapture() {
    if (
      this.#pending.size === 0 ||
      this.#reporting ||
      !this.#host.capturing ||
      this.#host.limited
    ) {
      return;
    }
    this.#reporting = true;
    try {
      const { values } = this.#cache;
      for (const [key, pending] of new Map(this.#pending)) {
        const calledKey = this.#use(key, values[key])?.calledKey;
        const changed =
          pending.value !== String(values[key]) ||
          (pending.calledKey !== undefined &&
            pending.calledKey !== calledKey) ||
          !sameValue(pending.context, this.#context());
        if (changed) {
          this.#pending.delete(key);
          continue;
        }
        this.getFeatureFlagResult(key);
        if (this.#pending.has(key)) {
          break;
        }
      }
    } finally {
      this.#reporting = false;
    }
  }

  getRemoteConfigPayload(key: string, listener: (payload: Value) => void) {
    this.#loader.readRemote(key, (payload) => {
      listener(decodePayload(payload));
    });
  }

  overrideFeatureFlags(options: false | string[] | FlagValues | FlagOverrides) {
    const names = [stored.flagOverrides, stored.flagPayloadOverrides];
    if (options === false) {
      this.#cache.remove(...names);
    } else if (Array.isArray(options)) {
      this.#cache.set({ [stored.flagOverrides]: enable(options) });
    } else if (isOverrides(options)) {
      this.#override(options);
    } else {
      this.#cache.set({ [stored.flagOverrides]: { ...options } });
    }
    this.#notify();
  }
  #override({ flags, payloads }: FlagOverrides) {
    const next = {
      [stored.flagOverrides]: Array.isArray(flags)
        ? enable(textsOf(flags))
        : flags,
      [stored.flagPayloadOverrides]: payloads,
    };
    for (const [name, value] of Object.entries(next)) {
      if (value === false) {
        this.#cache.remove(name);
      } else if (isRecord(value)) {
        this.#cache.set({ [name]: value });
      }
    }
  }
  override(flags: false | string[] | FlagValues) {
    this.overrideFeatureFlags({ flags });
  }

  updateEarlyAccessFeatureEnrollment(
    key: string,
    enrolled: boolean,
    stage?: string
  ) {
    const feature = listOf(this.#cache.get(stored.earlyAccess))
      .map(recordOf)
      .find(({ flagKey }) => flagKey === key);
    const person = { [`$feature_enrollment/${key}`]: enrolled };
    const values = { ...this.#cache.values, [key]: enrolled };
    const { [key]: record, ...details } = this.#cache.details;
    const { [key]: _, ...payloads } = recordOf(
      this.#cache.get(stored.flagPayloads)
    );
    this.#cache.set({
      [stored.flagValues]: values,
      [stored.flagsActive]: activeKeys(values),
      ...(record?.failed && {
        [stored.flagDetails]: details,
        [stored.flagPayloads]: payloads,
      }),
      [stored.personProperties]: {
        ...recordOf(this.#cache.get(stored.personProperties)),
        ...person,
      },
    });
    this.#notify();
    this.#host.capture("$feature_enrollment_update", {
      $feature_enrollment: enrolled,
      $feature_flag: key,
      $set: person,
      ...(feature && { $early_access_feature_name: feature.name }),
      ...(stage && { $feature_enrollment_stage: stage }),
    });
  }
  getEarlyAccessFeatures(
    listener: EarlyAccessListener,
    force = false,
    stages: readonly string[] = []
  ) {
    const known = this.#cache.get(stored.earlyAccess);
    if (known && !force) {
      listener(known);
      return;
    }
    const query = stages.map((stage) => `&stage=${stage}`).join("");
    this.#host.send({
      callback: ({ json }) => {
        if (json) {
          const { earlyAccessFeatures: features } = recordOf(json);
          this.#cache.set({ [stored.earlyAccess]: features });
          listener(features);
        }
      },
      callbackOnDrop: true,
      method: "GET",
      stamp: "query",
      url: this.#host.router.url(
        "api",
        `/api/early_access_features/?token=${this.#host.config.token}${query}`
      ),
    });
  }

  setPersonPropertiesForFlags(properties: Properties, reload = true) {
    const known = recordOf(this.#cache.get(stored.personProperties));
    const { $set: always, $set_once: once } = properties;
    const structured = isRecord(always) || isRecord(once);
    this.#cache.set({
      [stored.personProperties]: {
        ...recordOf(once),
        ...known,
        ...(structured ? recordOf(always) : properties),
      },
    });
    if (reload) {
      this.reloadFeatureFlags();
    }
  }
  unsetPersonPropertiesForFlags(names: readonly string[], reload = true) {
    const known = recordOf(this.#cache.get(stored.personProperties));
    this.#cache.set({
      [stored.personProperties]: Object.fromEntries(
        Object.entries(known).filter(([name]) => !names.includes(name))
      ),
    });
    if (reload) {
      this.reloadFeatureFlags();
    }
  }
  resetPersonPropertiesForFlags(reload = true) {
    this.#cache.remove(stored.personProperties);
    if (reload) {
      this.reloadFeatureFlags();
    }
  }
  setGroupPropertiesForFlags(
    groups: Record<string, Properties>,
    reload = true
  ) {
    const known = recordOf(this.#cache.get(stored.groupProperties));
    this.#cache.set({
      [stored.groupProperties]: {
        ...known,
        ...Object.fromEntries(
          Object.entries(groups).map(([type, properties]) => [
            type,
            { ...recordOf(known[type]), ...properties },
          ])
        ),
      },
    });
    if (reload) {
      this.reloadFeatureFlags();
    }
  }
  resetGroupPropertiesForFlags(type?: string) {
    if (type) {
      this.#cache.set({
        [stored.groupProperties]: {
          ...recordOf(this.#cache.get(stored.groupProperties)),
          [type]: {},
        },
      });
    } else {
      this.#cache.remove(stored.groupProperties);
    }
  }

  discard() {
    this.#loader.abandon();
  }
  onReset() {
    this.#loader.reset();
    this.#cache.clear();
    this.#ready = false;
    this.#refreshedStale = false;
    this.#pending.clear();
    this.#failures.clear();
  }
  dispose() {
    this.#loader.reset();
    this.#refresh.stop();
    this.#listeners = [];
    this.#reloadListeners = [];
    this.#host.persistence.onFlagsChanged = undefined;
  }
}
