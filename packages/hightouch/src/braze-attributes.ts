import { LayeredStorage, localStore } from "@ownside/analytics-js/stores";
import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  textOf,
} from "@ownside/analytics-js/values";
import type { Fields, Value } from "@ownside/analytics-js/values";

import type { BrazeSdk, BrazeUser } from "./braze-sdk.js";
import { BrazeTraits } from "./braze-traits.js";

export const attributesKey = "htjs_braze_attributes";
export const warnBraze = (...details: (string | Error)[]) => {
  console.warn("[Braze]", ...details);
};

type TextSetter =
  | "setCountry"
  | "setEmail"
  | "setFirstName"
  | "setHomeCity"
  | "setLastName"
  | "setPhoneNumber";
const textAttributes: [TextSetter, string[]][] = [
  ["setFirstName", ["firstName", "first_name"]],
  ["setLastName", ["lastName", "last_name"]],
  ["setEmail", ["email"]],
  ["setPhoneNumber", ["phone"]],
  ["setHomeCity", ["address.city", "home_city"]],
  ["setCountry", ["address.country", "country"]],
];
const subscriptions: [
  (
    | "setEmailNotificationSubscriptionType"
    | "setPushNotificationSubscriptionType"
  ),
  string,
][] = [
  ["setEmailNotificationSubscriptionType", "email_subscribe"],
  ["setPushNotificationSubscriptionType", "push_subscribe"],
];
const subscriptionTypes = new Set(["opted_in", "subscribed", "unsubscribed"]);
const genders = new Map([
  ["f", "f"],
  ["female", "f"],
  ["m", "m"],
  ["male", "m"],
  ["n", "n"],
  ["not_applicable", "n"],
  ["o", "o"],
  ["other", "o"],
  ["p", "p"],
  ["prefer_not_to_say", "p"],
  ["u", "u"],
  ["unknown", "u"],
]);

const listItem = (value: Value) => {
  if (isText(value)) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return isFields(value) || Array.isArray(value) || value === null
    ? JSON.stringify(value)
    : String(value);
};
/** Braze stores flat values, dates and lists of text. */
const customValue = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(listItem);
  }
  return isFields(value) ? JSON.stringify(value) : value;
};

type Day = [number | null, number | null, number | null];
const birthday = (value: Value): Day | undefined => {
  if (value === null) {
    return [null, null, null];
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? undefined
      : [value.getFullYear(), value.getMonth() + 1, value.getDate()];
  }
  const parts = isText(value)
    ? /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})/u.exec(value)?.groups
    : undefined;
  return parts && [Number(parts.year), Number(parts.month), Number(parts.day)];
};

/** Sends the traits that changed since the last visit to the Braze user. */
export class BrazeAttributes {
  #sent: Fields;
  readonly #store: LayeredStorage;
  #userId: string | undefined;

  constructor(signal: AbortSignal) {
    this.#store = new LayeredStorage([localStore()], signal);
    const { attributes, userId } = fieldsOf(this.#store.get(attributesKey));
    this.#sent = { ...fieldsOf(attributes) };
    this.#userId = textOf(userId);
  }

  forget() {
    this.#sent = {};
    this.#userId = undefined;
    this.#save();
  }

  identify(sdk: BrazeSdk, userId: string) {
    if (userId !== this.#userId) {
      sdk.changeUser(userId);
      this.#sent = {};
      this.#userId = userId;
      this.#save();
    }
  }

  update(user: BrazeUser, fields: Fields) {
    const traits = new BrazeTraits(fields);
    for (const [setter, names] of textAttributes) {
      const value = traits.take(names);
      if (value === null || isText(value)) {
        this.#send(setter, value, () => user[setter](value));
      } else if (value !== undefined) {
        warnBraze(`dropped ${String(names[0])}: expected a string`);
      }
    }
    this.#updateGender(user, traits.take(["gender"]));
    this.#updateBirthday(user, traits.take(["birthday", "dob"]));
    for (const [setter, name] of subscriptions) {
      const value = traits.take([name]);
      const type = textOf(value)?.trim().toLowerCase();
      if (type && subscriptionTypes.has(type)) {
        this.#send(setter, type, () => user[setter](type));
      } else if (value !== undefined) {
        warnBraze(`dropped ${name}: unsupported value "${String(value)}"`);
      }
    }
    for (const [name, raw] of traits.rest()) {
      const value = customValue(raw);
      const accepted =
        value === null ||
        value instanceof Date ||
        Array.isArray(value) ||
        isText(value) ||
        isNumber(value) ||
        isFlag(value);
      if (accepted) {
        this.#send(`custom:${name}`, value, () =>
          user.setCustomUserAttribute(name, value)
        );
      }
    }
    this.#save();
  }

  #updateGender(user: BrazeUser, value: Value) {
    if (value === undefined) {
      return;
    }
    const known = String(value)
      .toLowerCase()
      .replaceAll(/[\s-]+/gu, "_");
    const gender = value === null ? null : genders.get(known);
    if (gender === undefined) {
      warnBraze(`dropped gender: unsupported value "${String(value)}"`);
    } else {
      this.#send("setGender", gender, () => user.setGender(gender));
    }
  }

  #updateBirthday(user: BrazeUser, value: Value) {
    const day = birthday(value);
    if (day) {
      this.#send("setDateOfBirth", day, () => user.setDateOfBirth(...day));
    } else if (value !== undefined) {
      warnBraze("dropped birthday: expected an ISO 8601 date");
    }
  }

  /** Remember a value only after Braze accepted it. */
  #send(name: string, value: Value, set: () => boolean) {
    const text = JSON.stringify(value);
    if (this.#sent[name] !== text && set()) {
      this.#sent[name] = text;
    }
  }

  #save() {
    this.#store.set(attributesKey, {
      attributes: this.#sent,
      userId: this.#userId,
    });
  }
}
