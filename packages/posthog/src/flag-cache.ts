import type {
  FlagRecord,
  FlagRecords,
  FlagReply,
  FlagValues,
} from "./flag-records.js";
import type { Host } from "./host.js";
import { stored } from "./property-names.js";
import {
  isFlag,
  isRecord,
  isText,
  numberOf,
  recordOf,
  textOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

export const flagValuesOf = (value: Value): FlagValues =>
  Object.fromEntries(
    Object.entries(recordOf(value)).filter(
      (entry): entry is [string, boolean | string] =>
        isFlag(entry[1]) || isText(entry[1])
    )
  );
export const flagRecordsOf = (value: Value): FlagRecords =>
  Object.fromEntries(
    Object.entries(recordOf(value)).filter(
      (entry): entry is [string, Properties] => isRecord(entry[1])
    )
  );
const withoutFailed = <Item extends Value>(
  values: Record<string, Item>,
  details: FlagRecords
) =>
  Object.fromEntries(
    Object.entries(values).filter(([key]) => !details[key]?.failed)
  );
export const activeKeys = (values: FlagValues) =>
  Object.keys(values).filter((key) => values[key]);

/** Apply a local override to one stored evaluation, and keep the original answer beside it. */
const overridden = (
  record: FlagRecord | undefined,
  value: Value,
  payload: Value
): FlagRecord => {
  const enabled =
    value === undefined ? (record?.enabled ?? false) : Boolean(value);
  const variant = value === undefined ? record?.variant : textOf(value);
  const result: FlagRecord = {
    ...record,
    enabled,
    variant: enabled ? (variant ?? record?.variant) : undefined,
  };
  if (enabled !== record?.enabled) {
    result.original_enabled = record?.enabled;
  }
  if (variant !== record?.variant) {
    result.original_variant = record?.variant;
  }
  if (payload) {
    const metadata = recordOf(record?.metadata);
    result.metadata = {
      ...metadata,
      original_payload: metadata.payload,
      payload,
    };
  }
  return result;
};

/** The latest evaluation, in the storage that PostHog's own script reads. */
export class FlagCache {
  readonly #host: Host;
  /** Values the page supplied at startup. They hide older stored values until a reply arrives. */
  #temporary: Properties | undefined;
  #event: Properties = {};
  #staleEvent: Properties = {};

  constructor(host: Host) {
    this.#host = host;
  }
  get(name: string): Value {
    return this.#temporary && name in this.#temporary
      ? this.#temporary[name]
      : this.#host.persistence.get(name);
  }
  set(values: Properties) {
    this.#host.persistence.register(values);
  }
  remove(...names: string[]) {
    this.#host.persistence.unregister(...names);
  }
  dropTemporary() {
    const present = this.#temporary !== undefined;
    this.#temporary = undefined;
    return present;
  }
  /** After a failed request, older stored values are better than startup values. */
  preferStored() {
    return (
      this.#host.persistence.get(stored.flagValues) !== undefined &&
      this.dropTemporary()
    );
  }
  clear() {
    this.#temporary = undefined;
    this.#event = {};
    this.#staleEvent = {};
  }

  get details() {
    return flagRecordsOf(this.get(stored.flagDetails));
  }
  get #overrides() {
    const value = this.get(stored.flagOverrides);
    return value ? recordOf(value) : undefined;
  }
  get #payloadOverrides() {
    const value = this.get(stored.flagPayloadOverrides);
    return value ? recordOf(value) : undefined;
  }
  get values(): FlagValues {
    return {
      ...withoutFailed(flagValuesOf(this.get(stored.flagValues)), this.details),
      ...flagValuesOf(this.#overrides),
    };
  }
  get payloads(): Properties {
    return {
      ...withoutFailed(recordOf(this.get(stored.flagPayloads)), this.details),
      ...this.#payloadOverrides,
    };
  }
  /** Evaluations with overrides applied. */
  get records(): FlagRecords {
    const { details } = this;
    const values = this.#overrides ?? {};
    const payloads = this.#payloadOverrides ?? {};
    const result: FlagRecords = { ...details };
    for (const key of new Set([
      ...Object.keys(payloads),
      ...Object.keys(values),
    ])) {
      result[key] = overridden(details[key], values[key], payloads[key]);
    }
    return result;
  }
  isOverridden(key: string) {
    return Object.hasOwn(this.#overrides ?? {}, key);
  }
  /** One flag without the values that a failed evaluation left behind. */
  lookup(key: string) {
    const failed = Boolean(this.details[key]?.failed);
    const values = failed ? {} : flagValuesOf(this.get(stored.flagValues));
    const payloads = failed ? {} : recordOf(this.get(stored.flagPayloads));
    const changed = this.#payloadOverrides ?? {};
    const known = this.isOverridden(key) || Object.hasOwn(values, key);
    return {
      known,
      payload: Object.hasOwn(changed, key) ? changed[key] : payloads[key],
      value: this.isOverridden(key)
        ? flagValuesOf(this.#overrides)[key]
        : values[key],
    };
  }

  get isStale() {
    const limit = this.#host.config.feature_flag_cache_ttl_ms;
    if (!limit || limit <= 0) {
      return false;
    }
    const time = numberOf(this.get(stored.flagEvaluatedAt));
    return time === undefined || Date.now() - time > limit;
  }

  /** Refresh the properties that every event carries. */
  describe() {
    const { details } = this;
    const base: Properties = {};
    for (const name of [stored.flagRequestId, stored.flagOverrides]) {
      const value = this.get(name);
      if (value !== undefined) {
        base[name] = value;
      }
    }
    const active = this.get(stored.flagsActive);
    if (Array.isArray(active)) {
      base[stored.flagsActive] = active
        .filter(isText)
        .filter((key) => !details[key]?.failed);
    }
    const payloads = this.get(stored.flagPayloads);
    if (payloads) {
      base[stored.flagPayloads] = withoutFailed(recordOf(payloads), details);
    }
    this.#staleEvent = base;
    const values = withoutFailed(
      flagValuesOf(this.get(stored.flagValues)),
      details
    );
    this.#event = {
      ...base,
      ...Object.fromEntries(
        Object.entries(values).map(([key, value]) => [`$feature/${key}`, value])
      ),
    };
  }
  get eventProperties() {
    return this.isStale ? this.#staleEvent : this.#event;
  }

  /** Combine a reply with what is known. Partial replies leave other flags alone. */
  #combine(reply: Properties, flags: FlagReply, partial: boolean): Properties {
    const known = {
      details: this.records,
      payloads: this.payloads,
      values: this.values,
    };
    let { details, payloads, values } = flags;
    if (partial || reply.errorsWhileComputingFlags) {
      const received = Object.keys(values);
      payloads = { ...known.payloads, ...payloads };
      if (partial || details) {
        for (const key of received) {
          if (!(key in flags.payloads)) {
            Reflect.deleteProperty(payloads, key);
          }
        }
      }
      const replaced = Object.entries(details ?? {}).filter(
        ([key, item]) => !item.failed || known.values[key] === undefined
      );
      details = details
        ? { ...known.details, ...Object.fromEntries(replaced) }
        : Object.fromEntries(
            Object.entries(known.details).filter(
              ([key, item]) => !(received.includes(key) && item.failed)
            )
          );
      values = { ...known.values, ...values };
    }
    const next: Properties = {
      [stored.flagDetails]: details ?? {},
      [stored.flagPayloads]: payloads,
      [stored.flagValues]: values,
      [stored.flagsActive]: activeKeys(values),
      [stored.flagsMinimal]: reply.minimalFlagCalledEvents === true,
    };
    if (reply.requestId) {
      next[stored.flagRequestId] = reply.requestId;
    }
    if (reply.evaluatedAt) {
      next[stored.flagEvaluatedAt] = reply.evaluatedAt;
    }
    return next;
  }

  apply(
    reply: Properties,
    flags: FlagReply | undefined,
    { failed = false, partial = false, temporary = false } = {}
  ) {
    if (!flags) {
      if (failed) {
        this.preferStored();
      }
      return;
    }
    const next = this.#combine(reply, flags, partial);
    if (temporary) {
      const known = this.#host.persistence.get(stored.flagValues) !== undefined;
      this.#temporary = next;
      if (!known) {
        this.set(next);
      }
    } else {
      this.dropTemporary();
      this.set(next);
    }
  }
}
