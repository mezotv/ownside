import {
  compact,
  fieldsOf,
  isDate,
  isFields,
  isText,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { AmazonAttributes } from "./types.js";

const longestName = 256;
const longestValue = 1000;
export const consentFields = ["gdpr", "gdpr_pd", "gdpr_consent"];
const reporting = new Set([
  "brand",
  "category",
  "productid",
  ...Array.from({ length: 10 }, (_, index) => `attr${index + 1}`),
]);
const deduplication = new Set(["clientDedupeId", "eventId"]);

const lengthOf = (value: Value) =>
  isText(value) || Array.isArray(value) ? value.length : 0;

/** Problems that Amazon's browser extension shows to an advertiser. */
export type AttributeWarnings = Record<
  string,
  { messages: string[]; value: Value }
>;
export interface CheckedAttributes {
  attributes: AmazonAttributes;
  errors: string[];
  warnings: AttributeWarnings;
}

const nameError = "Length of event's parameter name exceeds 256 characters.";
const keyError = "Length of event's parameter key exceeds 256 characters.";
const valueError = "Length of event's parameter value exceeds 1000 characters.";
const exceeds = (value: Value, limit: number, message: string) =>
  lengthOf(value) > limit ? [`${message}, ${String(value)}`] : [];

const checkItems = (items: Fields[]) =>
  items.flatMap((item) => {
    const [name = "", value] = Object.entries(item)[0] ?? [];
    return [
      ...exceeds(name, longestName, nameError),
      ...exceeds(value, longestName, valueError),
    ];
  });
const checkValue = (value: Value) => {
  if (isText(value)) {
    return exceeds(value, longestValue, valueError);
  }
  const members =
    isFields(value) || Array.isArray(value) ? Object.entries(value) : [];
  return members.flatMap(([name, member]) => [
    ...exceeds(name, longestName, keyError),
    ...exceeds(member, longestValue, valueError),
  ]);
};
/** Reporting attributes allow 1 to 256 letters, numbers and underscores. */
const reportingProblems = (value: Value) => {
  const messages: string[] = [];
  const length = isText(value) || Array.isArray(value) ? value.length : 1;
  if (length > longestName || length < 1) {
    messages.push("Length of attribute must be between 1 and 256 characters.");
  }
  if (!isText(value)) {
    messages.push(
      "Attribute must be a string and cannot be an object or array."
    );
  }
  return messages;
};

/** Dates become text, as they do in JSON. */
const plain = (value: Value): Value => {
  if (isDate(value)) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => plain(item) ?? null);
  }
  return isFields(value)
    ? compact(
        Object.fromEntries(
          Object.entries(value).map(([name, member]) => [name, plain(member)])
        )
      )
    : value;
};
const plainFields = (value: Fields) => fieldsOf(plain(value));

/** Validate an event as the vendor does. Any error stops the whole event. */
export const checkAttributes = (
  name: string,
  given: AmazonAttributes
): CheckedAttributes => {
  const errors = exceeds(
    name,
    longestName,
    "Length of event's name is longer than 256 characters."
  );
  const warnings: AttributeWarnings = {};
  if (Array.isArray(given)) {
    errors.push(...checkItems(given));
    return { attributes: given.map(plainFields), errors, warnings };
  }
  const attributes: Fields = {};
  for (const [key, value] of Object.entries(plainFields(given))) {
    if (consentFields.includes(key)) {
      continue;
    }
    errors.push(...exceeds(key, longestName, nameError));
    if (deduplication.has(key)) {
      if (isText(value) && value && value.length <= longestName) {
        attributes[key] = value;
      }
      continue;
    }
    errors.push(...checkValue(value));
    const messages = reporting.has(key.toLowerCase())
      ? reportingProblems(value)
      : undefined;
    const text =
      messages && isText(value)
        ? value.replaceAll(/[^a-zA-Z0-9]+/gu, "_")
        : value;
    if (messages?.length) {
      warnings[key] = { messages, value: text };
    } else {
      attributes[key] = text;
    }
  }
  return { attributes, errors, warnings };
};
