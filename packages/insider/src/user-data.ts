import { isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ObjectReader } from "./insider-object.js";
import type { UserAttribute } from "./settings.js";
import { hasFields, isEmail, isMissing } from "./text.js";

/** What Insider may learn about the visitor. The names are Insider's own. */
export interface InsiderUser extends Fields {
  age?: number;
  birthday?: string;
  city?: string;
  country?: string;
  custom?: Fields;
  custom_identifiers?: Record<string, string>;
  email?: string;
  email_md5?: string;
  email_optin?: boolean;
  email_pixel_tracking_optin?: boolean;
  email_sha256?: string;
  gdpr_optin?: boolean;
  gender?: string;
  language?: string;
  name?: string;
  phone_number?: string;
  sms_optin?: boolean;
  surname?: string;
  username?: string;
  uuid?: string;
  whatsapp_optin?: boolean;
}

const placeholders = new Set([
  "undefined",
  "unknown",
  "null",
  "object",
  "array",
  "empty",
  "/>",
  "",
]);
/** Shops often send texts such as "undefined". Insider drops those. */
export const isUsable = (value: Value) =>
  value !== null && !(isText(value) && placeholders.has(value.toLowerCase()));

/** Choose between the page's data and what the visitor entered in a form. */
export const readUser = (options: {
  data: ObjectReader;
  form: Fields | undefined;
  /** The form was just sent, so its data wins over a page without contacts. */
  isLead: boolean;
  matches: boolean;
}): Fields => {
  const user = options.matches ? options.data.part("user") : {};
  const page: Fields = {
    ...user,
    ...(isText(user.email) &&
      !isMissing(user.email) && { email: user.email.toLowerCase() }),
  };
  const hasContact =
    isEmail(page.email) ||
    (options.isLead &&
      !isMissing(page.phone_number) &&
      isUsable(page.phone_number));
  return options.form && !hasContact ? options.form : page;
};

const midnight = "T00:00:00Z";
/** Insider wants birthdays as ISO dates. It accepts several notations. */
export const birthdayOf = (value: Value) => {
  const text = isMissing(value) ? "" : String(value);
  if (text.length < 10 || (text.includes("T") && text.endsWith("Z"))) {
    return text;
  }
  if (/^\d+$/u.test(text)) {
    const time = Number(text) * (text.length === 10 ? 1000 : 1);
    return new Date(time).toISOString().slice(0, 10) + midnight;
  }
  const parts = text.replaceAll(/\D/gu, "-").split("-");
  if (parts.length !== 3) {
    return "";
  }
  const [first = ""] = parts;
  return (first.length < 4 ? parts.toReversed() : parts).join("-") + midnight;
};

const hashes = [
  ["email_sha256", /^[\da-f]{64}$/iu],
  ["email_md5", /^[\da-f]{32}$/iu],
] as const;
/** Collect everything that can recognize the visitor on another device. */
export const identifiersOf = (user: Fields, enteredEmail?: Value) => {
  const found: Fields = {};
  const custom = user.custom_identifiers;
  if (hasFields(custom)) {
    for (const [name, value] of Object.entries(custom)) {
      found[`c_${name}`] = value;
    }
  }
  const email = isEmail(enteredEmail) ? enteredEmail : user.email;
  if (isEmail(email)) {
    found.em = email;
  }
  if (user.phone_number) {
    found.pn = user.phone_number;
  }
  if (user.uuid) {
    found.uuid = user.uuid;
  }
  for (const [name, pattern] of hashes) {
    const hash = user[name];
    if (isText(hash) && pattern.test(hash)) {
      found[name] = hash;
    }
  }
  return found;
};

const isDay = (item: Value) => !Number.isNaN(new Date(String(item)).getTime());
const matchesType = (type: string, value: Value) => {
  const every = (check: (item: Value) => boolean) =>
    Array.isArray(value) && value.every((item) => check(item));
  switch (type) {
    case "strings": {
      return every(isText);
    }
    case "numbers": {
      return every(isNumber);
    }
    case "dates": {
      return every(isDay);
    }
    case "booleans": {
      return every((item) => item === true || item === false);
    }
    case "date": {
      return isDay(value);
    }
    case "url": {
      return isText(value) && /^https?:\/\/[^ "]+$/u.test(value);
    }
    case "string": {
      return isText(value);
    }
    case "number": {
      return isNumber(value);
    }
    case "boolean": {
      return value === true || value === false;
    }
    default: {
      return false;
    }
  }
};
const isList = new Set(["strings", "numbers", "booleans", "dates"]);
/** Check an attribute against the type and the size that the account set. */
export const isValidAttribute = (type: string, value: Value) => {
  if (!matchesType(type, value)) {
    return false;
  }
  if (type === "string") {
    return String(value).length <= 512;
  }
  return !isList.has(type) || !Array.isArray(value) || value.length <= 1024;
};
export const isRightType = matchesType;

/** A failing rule of the account must not lose the page view. */
export const readAttribute = (
  { read }: UserAttribute,
  report: (error: Error) => void
): Value => {
  try {
    return read();
  } catch (error) {
    report(error instanceof Error ? error : new Error(String(error)));
  }
};
