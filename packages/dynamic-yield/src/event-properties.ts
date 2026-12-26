import { sha256Hex } from "@ownside/core/digests";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const properNames = new Map(
  ["dyType", "productId", "itemPrice", "uniqueTransactionId"].map((name) => [
    name.toLowerCase(),
    name,
  ])
);
const textNames = new Set(["productId", "uniqueTransactionId"]);
const numberNames = new Set(["itemPrice", "value", "quantity"]);
const fixValue = (name: string, value: Value) => {
  if (textNames.has(name) && isNumber(value)) {
    return String(value);
  }
  return numberNames.has(name) &&
    isText(value) &&
    value.trim() &&
    !Number.isNaN(Number(value))
    ? Number(value)
    : value;
};
const fixFields = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => {
      const name = properNames.get(key.toLowerCase()) ?? key;
      return [name, fixValue(name, value)];
    })
  );

const hashed = "hashedPhoneNumber";
const phone = "phoneNumber";
const isHash = (value: Value) => isText(value) && /^[\da-f]{64}$/iu.test(value);
const identifying = new Set([
  "identify-v1",
  "login-v1",
  "newsletter-subscription-v1",
  "signup-v1",
]);
const hashText = (value: Value) => sha256Hex(String(value));

/** Phone numbers only leave the page as a hash. */
const hidePhone = ({ phoneNumber, ...rest }: Fields): Fields => {
  const others = phoneNumber
    ? [{ type: hashed, value: hashText(phoneNumber) }]
    : listOf(rest.secondaryIdentifiers).map((item) => fieldsOf(item));
  const usesPhone = rest.cuidType === phone;
  const secondaryIdentifiers = others.map((item) =>
    item.type === phone && !isHash(item.value)
      ? { ...item, type: hashed, value: hashText(item.value) }
      : item
  );
  return {
    ...rest,
    ...(usesPhone && !isHash(rest.cuid)
      ? { cuid: hashText(rest.cuid), cuidType: hashed }
      : undefined),
    ...(others.length ? { secondaryIdentifiers } : undefined),
  };
};

/** The id of a visitor as it may be sent. Phone numbers are hashed here too. */
export const hideId = (id: Value, type: Value) =>
  type === phone && !isHash(id)
    ? { id: hashText(id), type: hashed }
    : { id, type };

/** Bring the properties of an event into the form that Dynamic Yield expects. */
export const prepareProperties = (value: Value): Value => {
  if (!isFields(value)) {
    return value;
  }
  const fixed = fixFields(value);
  if (Array.isArray(fixed.cart)) {
    fixed.cart = fixed.cart.map((item) =>
      isFields(item) ? fixFields(item) : item
    );
  }
  return identifying.has(String(fixed.dyType)) ? hidePhone(fixed) : fixed;
};

const emailPattern =
  /^[^\s"(),.:;<>@[\\\]]+(?:\.[^\s"(),.:;<>@[\\\]]+)*@(?:[a-z\d-]+\.)+[a-z]{2,}$/iu;
export interface MessagingChoice {
  body: { cuidType: string; cuidValue: Value };
  id: Value;
  idType: Value;
  path: "optIn" | "optOut";
  /** The properties that the event itself reports, without a plain address. */
  properties: Fields;
}

const isIdentified = (given: Fields, optIn: boolean) => {
  const { cuidType, externalId, hashedEmail, plainTextEmail, pushID } = given;
  switch (cuidType) {
    case "email": {
      return (
        optIn && isText(plainTextEmail) && emailPattern.test(plainTextEmail)
      );
    }
    case "he": {
      return !optIn && isText(hashedEmail);
    }
    case "pushID": {
      return isText(pushID);
    }
    default: {
      return cuidType === "external" && isText(externalId);
    }
  }
};

/** An address that visitors type only leaves the page in an opt-in request. */
export const hideEmail = (value: Value): Value => {
  if (!(isFields(value) && Object.hasOwn(value, "plainTextEmail"))) {
    return value;
  }
  const { plainTextEmail, ...properties } = value;
  return isText(plainTextEmail) && plainTextEmail
    ? { ...properties, hashedEmail: sha256Hex(plainTextEmail.toLowerCase()) }
    : properties;
};

/** Read an event with which a visitor allows or stops messages. */
export const messagingChoice = (value: Value): MessagingChoice | undefined => {
  const given = fieldsOf(value);
  const optIn = given.dyType === "message-optin-v1";
  if (!optIn && given.dyType !== "message-optout-v1") {
    return;
  }
  if (!isIdentified(given, optIn)) {
    return;
  }
  const { cuidType, externalId, hashedEmail, plainTextEmail, pushID } = given;
  const properties = { ...fieldsOf(hideEmail(given)) };
  if (properties.hashedEmail && cuidType === "email") {
    properties.cuidType = "he";
  }
  const candidates: [string, Value][] = [
    ["email", optIn ? plainTextEmail : undefined],
    ["he", hashedEmail],
    ["pushID", pushID],
    ["external", externalId],
  ];
  const [type, id] = candidates.find(([, item]) => Boolean(item)) ?? ["", ""];
  return {
    body: { cuidType: type, cuidValue: id },
    id: externalId || properties.hashedEmail || pushID || given.cuid,
    idType: properties.cuidType,
    path: optIn ? "optIn" : "optOut",
    properties,
  };
};
