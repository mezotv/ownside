import { isText, parseValue } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { allFields, filterFields } from "./request-fields.js";

/** The parts of a request or a reply that may be recorded, by each rule for its address. */
export type BodyRules = (typeof allFields)[];

export interface DescribedBody {
  size: number;
  text: string | undefined;
}

export type Body = Value | BodyInit | Document;

const readable = new Set([
  "application/json",
  "application/vnd.api+json",
  "text/plain",
]);
const named = new Set([
  "Document",
  "FormData",
  "ReadableStream",
  "URLSearchParams",
]);

export const isReadable = (type: string | null | undefined) =>
  readable.has((type || "text/plain").split(";", 1)[0] ?? "");

const tagName = (value: Body) =>
  Object.prototype.toString.call(value).slice(8, -1);

const filterText = (text: string, rules: BodyRules, maximum: number) => {
  if (rules.length === 0) {
    return;
  }
  const value = parseValue(text);
  if (value !== undefined) {
    return filterFields(value, rules, maximum);
  }
  // The rules name fields, so other text is only recorded if everything is.
  return rules.every((paths) => paths === allFields)
    ? text.slice(0, maximum)
    : undefined;
};

const describeBlob = async (blob: Blob, rules: BodyRules, maximum: number) => {
  let text: string | undefined;
  if (rules.length > 0) {
    text = isReadable(blob.type)
      ? filterText(await blob.text(), rules, maximum)
      : undefined;
    text ||= "[Blob]";
  }
  return { size: blob.size, text };
};

const describeRecord = (value: Body, rules: BodyRules, maximum: number) => {
  let json = "";
  try {
    json = JSON.stringify(value) ?? "";
  } catch {
    // The value refers to itself.
  }
  return {
    size: json.length,
    text:
      rules.length > 0
        ? filterFields(parseValue(json), rules, maximum)
        : undefined,
  };
};

/** Give the size of a body, and its text if the account records it. */
export const describeBody = async (
  body: Body,
  rules: BodyRules,
  maximum: number
): Promise<DescribedBody> => {
  if (body === null || body === undefined) {
    return { size: 0, text: undefined };
  }
  const name = tagName(body);
  const label = (text: string) => (rules.length > 0 ? text : undefined);
  // SAFETY: Primitive values and objects of the browser are told apart by their name.
  const value = body as Value;
  if (isText(value)) {
    return { size: value.length, text: filterText(value, rules, maximum) };
  }
  if (name === "Blob" || name === "File") {
    // SAFETY: Both names belong to blobs.
    return await describeBlob(body as Blob, rules, maximum);
  }
  if (name === "ArrayBuffer") {
    // SAFETY: The name belongs to this type.
    const { byteLength } = body as ArrayBuffer;
    return { size: byteLength, text: label("[ArrayBuffer]") };
  }
  if (named.has(name) || name.endsWith("Document")) {
    return { size: -1, text: label(name) };
  }
  return Object(body) === body
    ? describeRecord(body, rules, maximum)
    : { size: -1, text: label("[unknown]") };
};
