import {
  objectOf,
  inspect,
  isBoolean,
  isFinite,
  isPrimitive,
  isString,
} from "./detail.js";
import type { Detail } from "./detail.js";
import type { Attributes, SpanLinkRecord } from "./events.js";
import type { StreamedSpan } from "./quiet-span.js";

/** An attribute in the format that Sentry's item containers use. */
export interface TypedAttribute {
  value: Detail;
  type: "array" | "string" | "boolean" | "integer" | "double";
  unit?: string;
}
export type TypedAttributes = Record<string, TypedAttribute>;

const typeOf = (value: Detail): TypedAttribute["type"] | undefined => {
  if (Array.isArray(value)) {
    return "array";
  }
  if (isString(value)) {
    return "string";
  }
  if (isBoolean(value)) {
    return "boolean";
  }
  const isNumber = Object.prototype.toString.call(value) === "[object Number]";
  if (isNumber && isPrimitive(value) && !Number.isNaN(value)) {
    return Number.isInteger(value) ? "integer" : "double";
  }
};

const convert = (
  raw: Detail,
  fallback: boolean | "skip-undefined"
): TypedAttribute | undefined => {
  const wrapped =
    !isPrimitive(raw) &&
    !Array.isArray(raw) &&
    Object.keys(raw).includes("value");
  const { unit, value }: { unit?: Detail; value: Detail } = wrapped
    ? objectOf(raw)
    : { value: raw };
  const type = typeOf(value);
  const typed: TypedAttribute = { type: type ?? "string", value };
  if (!type) {
    if (!fallback || (fallback === "skip-undefined" && value === undefined)) {
      return;
    }
    try {
      typed.value = JSON.stringify(value) ?? "";
    } catch {
      typed.value = "";
    }
  }
  if (isString(unit) && unit) {
    typed.unit = unit;
  }
  return typed;
};

/** Add types. Values JSON cannot type are left out unless a fallback is asked for. */
export const typeAttributes = (
  attributes: Attributes = {},
  fallback: boolean | "skip-undefined" = false
) => {
  const typed: TypedAttributes = {};
  for (const [key, raw] of Object.entries(attributes)) {
    const item = convert(raw, fallback);
    if (item) {
      typed[key] = item;
    }
  }
  return typed;
};

export type SerializedSpan = Omit<StreamedSpan, "attributes" | "links"> & {
  attributes: TypedAttributes;
  links?:
    | (Omit<SpanLinkRecord, "attributes"> & { attributes: TypedAttributes })[]
    | undefined;
};
export const serializeSpan = (span: StreamedSpan): SerializedSpan => ({
  ...span,
  attributes: typeAttributes(span.attributes),
  end_timestamp: span.end_timestamp ?? span.start_timestamp,
  links: span.links?.map((link) => ({
    ...link,
    attributes: typeAttributes(link.attributes),
  })),
});

const primitiveSize = (value: Detail) => {
  if (isString(value)) {
    return value.length * 2;
  }
  if (isBoolean(value)) {
    return 4;
  }
  return isFinite(value) ? 8 : 0;
};
/** Estimate the size of a value in memory, to decide when a buffer is full. */
export const valueSize = (value: Detail) => {
  if (Array.isArray(value)) {
    return primitiveSize(value[0]) * value.length;
  }
  return isPrimitive(value) ? primitiveSize(value) : 100;
};
export const attributesSize = (attributes: Attributes = {}) =>
  Object.values(attributes).reduce<number>(
    (total, value) => total + valueSize(value),
    0
  );
const typedSize = (attributes: TypedAttributes) =>
  Object.entries(attributes).reduce(
    (total, [key, { type, unit = "", value }]) =>
      total + (key.length + type.length + unit.length) * 2 + valueSize(value),
    0
  );
export const spanSize = (span: SerializedSpan) => {
  const [link] = span.links ?? [];
  const links = link
    ? (100 + typedSize(link.attributes)) * (span.links?.length ?? 0)
    : 0;
  return 156 + span.name.length * 2 + typedSize(span.attributes) + links;
};

/** Set values that are present, and keep those the span already has. */
export const fillAttributes = (span: StreamedSpan, values: Attributes) => {
  for (const [key, value] of Object.entries(values)) {
    if (
      !(key in span.attributes) &&
      inspect(value) !== null &&
      value !== undefined
    ) {
      span.attributes[key] = value;
    }
  }
};
