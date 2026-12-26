import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

// The lookaheads and single steps keep the work linear in the length of the text.
const email = /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]+$/u;
const emailInText =
  /(?<![\w.!#$%&'*+/=?^`{|}~-])[\w.!#$%&'*+/=?^`{|}~-]+@[\da-z-]+(?:\.[\da-z-]+)+/iu;
const separators = String.raw`[-. \\/]?`;
const phone = new RegExp(
  String.raw`^(?:\(?(?:00|\+)(?:[1-4]\d\d|[1-9]\d?)\)?)?${separators}(?:\(?\d\)?${separators})*(?:${separators}(?:#|ext\.?|extension|x)${separators}\d+)?$`,
  "iu"
);
const dataName = /^[\w-]{1,50}$/u;

export const isEmail = (value: Value) => email.test(textOf(value) ?? "");
export const isPhone = (value: Value) => phone.test(textOf(value) ?? "");
export const isAvatar = (value: Value) =>
  /^https?:\/\/.+/u.test(textOf(value) ?? "");
/** An encrypted address, which files may be sent to. */
export const isWebAddress = (value: Value): value is string =>
  /^https:\/\/[^\s/]/iu.test(textOf(value) ?? "");
export const isProof = (value: Value) =>
  /^[\da-f]{64}$/u.test(textOf(value) ?? "");
export const findEmail = (text: string) => {
  const found = emailInText.exec(text)?.[0];
  return found && isEmail(found) ? found : undefined;
};

const isPlain = (value: Value) =>
  isText(value) || isNumber(value) || isFlag(value);
export const isData = (value: Value) => {
  const entries = Object.entries(fieldsOf(value));
  return (
    entries.length > 0 &&
    entries.every(([name, item]) => dataName.test(name) && isPlain(item))
  );
};
export const isSegmentList = (value: Value) => {
  const names = listOf(value).map((item) => textOf(item)?.trim() ?? "");
  return (
    Array.isArray(value) &&
    names.every((name) => name && name.length <= 80) &&
    new Set(names).size === names.length
  );
};
const isEmpty = (value: Value) =>
  value === null ||
  value === undefined ||
  (isFields(value) && !Object.keys(value).length);
export const isEventList = (value: Value) => {
  const items = listOf(value);
  return (
    items.length > 0 &&
    items.every((item) => {
      const [name, data] = listOf(item);
      return Boolean(textOf(name)) && (isEmpty(data) || isData(data));
    })
  );
};
/** Text such as "true" and "42" becomes a flag or a number. */
export const convertData = (value: Value) => {
  const text = textOf(value);
  if (!text) {
    return value;
  }
  if (text === "true" || text === "false") {
    return text === "true";
  }
  return Number.isNaN(Number(text)) ? text : Number(text);
};
/** Keep the plain values, or nothing when there are none. */
export const cleanVariables = (value: Value) => {
  const kept = Object.entries(fieldsOf(value)).filter(
    ([name, item]) => name && isPlain(item)
  );
  return kept.length ? Object.fromEntries(kept) : undefined;
};

interface ContentRule {
  keeps: string[];
  needs: string[];
}
const contentRules = new Map<string, ContentRule>([
  ["animation", { keeps: ["url", "type"], needs: ["url", "type"] }],
  ["audio", { keeps: ["url", "type", "duration"], needs: ["url", "type"] }],
  ["carousel", { keeps: ["text", "targets"], needs: ["text"] }],
  [
    "field",
    { keeps: ["id", "text", "explain"], needs: ["id", "text", "explain"] },
  ],
  ["file", { keeps: ["name", "url", "type"], needs: ["name", "url", "type"] }],
  ["picker", { keeps: ["id", "text", "choices"], needs: ["id", "text"] }],
]);
const isComplete = (type: string, content: Fields) => {
  if (type === "audio") {
    return Number(content.duration) >= 0;
  }
  if (type === "picker") {
    return listOf(content.choices).length > 0;
  }
  return type !== "carousel" || listOf(content.targets).length > 0;
};

/** Check message content. An unknown type gives nothing, as in the original. */
export const checkContent = (type: string, value: Value): Value => {
  if (type === "text") {
    if (!textOf(value)) {
      throw new Error("Invalid text message");
    }
    return value;
  }
  const rule = contentRules.get(type);
  if (!rule) {
    return undefined;
  }
  const content = fieldsOf(value);
  if (
    !rule.needs.every((name) => content[name]) ||
    !isComplete(type, content)
  ) {
    throw new Error(`Invalid ${type} message`);
  }
  return Object.fromEntries(rule.keeps.map((name) => [name, content[name]]));
};
export const checkAttachments = (value: Value): Fields[] =>
  listOf(value).map((item) => {
    const file = fieldsOf(item);
    if (!file.name || file.url === null || !file.type) {
      throw new Error("Invalid message attachment");
    }
    return { name: file.name, type: file.type, url: file.url };
  });

export const checkCompany = (name: Value, extra: Fields): Fields => {
  if (!name) {
    throw new Error("Invalid company name");
  }
  const { description, url } = extra;
  if (url && !isText(url)) {
    throw new Error("Invalid URL");
  }
  if (description && !isText(description)) {
    throw new Error("Invalid description");
  }
  const [title, role] = listOf(extra.employment);
  if (title && !(isText(title) && isText(role))) {
    throw new Error("Invalid employment");
  }
  const [country, city] = listOf(extra.geolocation);
  if (country && (!isText(country) || (city && !isText(city)))) {
    throw new Error("Invalid geolocation");
  }
  const company: Fields = { name };
  if (url) {
    company.url = url;
  }
  if (description) {
    company.description = description;
  }
  if (title) {
    company.employment = { role, title };
  }
  if (country) {
    company.geolocation = { city: city || null, country };
  }
  return company;
};
