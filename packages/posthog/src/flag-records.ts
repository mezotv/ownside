import {
  isFlag,
  isMissing,
  isNumber,
  isRecord,
  isText,
  recordOf,
  textOf,
} from "./values.js";
import type { Properties, Value } from "./values.js";

export type FlagValue = boolean | string;
export type FlagValues = Record<string, FlagValue>;
/** PostHog's description of one evaluated flag. */
export type FlagRecord = Properties;
export type FlagRecords = Record<string, FlagRecord>;

const isInteger = (value: Value): value is number =>
  isNumber(value) && Number.isInteger(value);
type Check = (value: Value) => boolean;
const reasonFields = new Map<string, Check>(
  Object.entries({
    code: isText,
    condition_index: isInteger,
    description: isText,
  })
);
const metadataFields = new Map<string, Check>(
  Object.entries({
    config_version: isInteger,
    description: isText,
    experiment_id: isInteger,
    forced_variant: isFlag,
    has_experiment: isFlag,
    id: isInteger,
    rule_id: isText,
    rule_type: isText,
    variant_key: isText,
    version: isInteger,
  })
);
class InvalidRecordError extends Error {
  override name = "InvalidRecordError";
}

const pick = (source: Value, fields: ReadonlyMap<string, Check>) => {
  if (isMissing(source)) {
    return;
  }
  if (!isRecord(source)) {
    throw new InvalidRecordError();
  }
  const entries = Object.entries(source).filter(
    ([name, value]) => fields.has(name) && !isMissing(value)
  );
  if (entries.some(([name, value]) => !fields.get(name)?.(value))) {
    throw new InvalidRecordError();
  }
  return Object.fromEntries(entries);
};

/** A flag that has a number or an object as its value counts as enabled. */
export const flagState = (value: Value): FlagValue =>
  isText(value) ? value : isNumber(value) || isRecord(value) || value === true;

const recordFields = new Map<string, Check>(
  Object.entries({ failed: isFlag, key: isText })
);
const readTyped = (key: string, source: Properties): FlagRecord => {
  const fields = pick({ failed: source.failed, key: source.key }, recordFields);
  const { value } = source;
  const valid =
    value === null ||
    isFlag(value) ||
    isText(value) ||
    isRecord(value) ||
    isNumber(value);
  if (!valid) {
    throw new InvalidRecordError();
  }
  const failed = fields?.failed === true;
  const metadata = pick(source.metadata, metadataFields);
  const typed = failed ? null : value;
  const structured = isNumber(typed) || isRecord(typed);
  const state = flagState(typed);
  const record: FlagRecord = {
    enabled: state !== false,
    key,
    reason: pick(source.reason, reasonFields),
    value: typed,
    variant: textOf(state) ?? null,
  };
  if (metadata || structured) {
    const { experiment_id: _, ...rest } = metadata ?? {};
    const given = recordOf(source.metadata).payload;
    record.metadata = {
      ...rest,
      payload: structured ? JSON.stringify(typed) : given,
    };
    if (failed) {
      record.metadata.payload = null;
    }
  }
  if (failed) {
    record.failed = true;
  }
  return record;
};

const readRecord = (key: string, source: Value): FlagRecord => {
  if (isRecord(source) && !("value" in source)) {
    return source;
  }
  try {
    return readTyped(key, recordOf(source));
  } catch {
    return { enabled: false, key };
  }
};

export interface FlagReply {
  details: FlagRecords | undefined;
  values: FlagValues;
  payloads: Properties;
}

const valueOf = (value: Value): FlagValue => textOf(value) ?? Boolean(value);
/** Read a reply from the flags endpoint, including formats of older servers. */
export const readFlags = (reply: Properties): FlagReply | undefined => {
  if (isRecord(reply.flags)) {
    const details = Object.fromEntries(
      Object.entries(reply.flags).map(([key, item]) => [
        key,
        readRecord(key, item),
      ])
    );
    const working = Object.entries(details).filter(([, item]) => !item.failed);
    return {
      details,
      payloads: Object.fromEntries(
        working
          .map(([key, item]) => [
            key,
            item.enabled ? recordOf(item.metadata).payload : undefined,
          ])
          .filter(([, payload]) => payload !== undefined)
      ),
      values: Object.fromEntries(
        working.map(([key, item]) => [
          key,
          textOf(item.variant) ?? Boolean(item.enabled),
        ])
      ),
    };
  }
  if (Array.isArray(reply.featureFlags)) {
    return {
      details: undefined,
      payloads: {},
      values: Object.fromEntries(
        reply.featureFlags.filter(isText).map((key) => [key, true])
      ),
    };
  }
  return isRecord(reply.featureFlags)
    ? {
        details: undefined,
        payloads: recordOf(reply.featureFlagPayloads),
        values: Object.fromEntries(
          Object.entries(reply.featureFlags).map(([key, value]) => [
            key,
            valueOf(value),
          ])
        ),
      }
    : undefined;
};

const internalMetadata = new Set([
  "config_version",
  "rule_type",
  "rule_id",
  "variant_key",
  "forced_variant",
]);
/** Leave out evaluation details that PostHog does not document. */
export const publicDetails = (record: FlagRecord): FlagRecord => {
  if (!("value" in record)) {
    return record;
  }
  const { value: _, ...rest } = record;
  return isRecord(rest.metadata)
    ? {
        ...rest,
        metadata: Object.fromEntries(
          Object.entries(rest.metadata).filter(
            ([name]) => !internalMetadata.has(name)
          )
        ),
      }
    : rest;
};
