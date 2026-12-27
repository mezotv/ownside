import { isFields, isFlag, isText } from "@ownside/core/values";
import type { Fields as InputFields, Value } from "@ownside/core/values";

import { isName, nameRule } from "./names.js";

/** Circulating ISO 4217 codes. The runtime checks only the format. */
export type Currency =
  | "AED"
  | "AFN"
  | "ALL"
  | "AMD"
  | "ANG"
  | "AOA"
  | "ARS"
  | "AUD"
  | "AWG"
  | "AZN"
  | "BAM"
  | "BBD"
  | "BDT"
  | "BGN"
  | "BHD"
  | "BIF"
  | "BMD"
  | "BND"
  | "BOB"
  | "BRL"
  | "BSD"
  | "BTN"
  | "BWP"
  | "BYN"
  | "BZD"
  | "CAD"
  | "CDF"
  | "CHF"
  | "CLP"
  | "CNY"
  | "COP"
  | "CRC"
  | "CUP"
  | "CVE"
  | "CZK"
  | "DJF"
  | "DKK"
  | "DOP"
  | "DZD"
  | "EGP"
  | "ERN"
  | "ETB"
  | "EUR"
  | "FJD"
  | "FKP"
  | "GBP"
  | "GEL"
  | "GHS"
  | "GIP"
  | "GMD"
  | "GNF"
  | "GTQ"
  | "GYD"
  | "HKD"
  | "HNL"
  | "HTG"
  | "HUF"
  | "IDR"
  | "ILS"
  | "INR"
  | "IQD"
  | "IRR"
  | "ISK"
  | "JMD"
  | "JOD"
  | "JPY"
  | "KES"
  | "KGS"
  | "KHR"
  | "KMF"
  | "KPW"
  | "KRW"
  | "KWD"
  | "KYD"
  | "KZT"
  | "LAK"
  | "LBP"
  | "LKR"
  | "LRD"
  | "LSL"
  | "LYD"
  | "MAD"
  | "MDL"
  | "MGA"
  | "MKD"
  | "MMK"
  | "MNT"
  | "MOP"
  | "MRU"
  | "MUR"
  | "MVR"
  | "MWK"
  | "MXN"
  | "MYR"
  | "MZN"
  | "NAD"
  | "NGN"
  | "NIO"
  | "NOK"
  | "NPR"
  | "NZD"
  | "OMR"
  | "PAB"
  | "PEN"
  | "PGK"
  | "PHP"
  | "PKR"
  | "PLN"
  | "PYG"
  | "QAR"
  | "RON"
  | "RSD"
  | "RUB"
  | "RWF"
  | "SAR"
  | "SBD"
  | "SCR"
  | "SDG"
  | "SEK"
  | "SGD"
  | "SHP"
  | "SLE"
  | "SOS"
  | "SRD"
  | "SSP"
  | "STN"
  | "SVC"
  | "SYP"
  | "SZL"
  | "THB"
  | "TJS"
  | "TMT"
  | "TND"
  | "TOP"
  | "TRY"
  | "TTD"
  | "TWD"
  | "TZS"
  | "UAH"
  | "UGX"
  | "USD"
  | "UYU"
  | "UZS"
  | "VES"
  | "VND"
  | "VUV"
  | "WST"
  | "XAF"
  | "XCD"
  | "XCG"
  | "XOF"
  | "XPF"
  | "YER"
  | "ZAR"
  | "ZMW"
  | "ZWG";
export interface Money {
  value: number;
  currency: Currency;
}
export interface Item {
  id: string;
  name?: string | undefined;
  price?: number | undefined;
  quantity?: number | undefined;
}
export interface Cart extends Money {
  items: readonly Item[];
}
/** Events that every vendor with an equivalent understands. The names follow GA4. */
export interface StandardEvents {
  add_to_cart: Cart;
  begin_checkout: Cart;
  purchase: Cart & { order_id: string };
  generate_lead: Money | { value?: undefined; currency?: undefined };
  sign_up: { method?: string | undefined };
}
export type StandardName = keyof StandardEvents;

type CustomKind = "string" | "number" | "boolean";
type Kind = CustomKind | "amount" | "currency" | "items";
type Allowed = readonly [string, ...string[]];
/** A kind, an optional kind, or the list of allowed values. */
export type Field =
  | CustomKind
  | `${CustomKind}?`
  | Allowed
  | { readonly optional: Allowed };
export type EventFields = Readonly<Record<string, Field>>;
type CheckedFields = Readonly<Record<string, Field | Kind | `${Kind}?`>>;

const cart = { currency: "currency", items: "items", value: "amount" } as const;
export const standard: Readonly<Record<StandardName, CheckedFields>> = {
  add_to_cart: cart,
  begin_checkout: cart,
  generate_lead: { currency: "currency?", value: "amount?" },
  purchase: { ...cart, order_id: "string" },
  sign_up: { method: "string?" },
};
export const isStandard = (name: string): name is StandardName =>
  Object.hasOwn(standard, name);

export interface Invalid {
  message: string;
  field?: string;
}
export interface Schema {
  fields: EventFields;
  shareWith: readonly string[];
}

export const isFilled = (value: Value): value is string =>
  isText(value) && value !== "" && Object(value) !== value;
const isFilledList = (value: Value): value is string[] =>
  // Copying first turns a hole into undefined.
  Array.isArray(value) && [...value].every(isFilled);
const kinds = new Set(["string", "number", "boolean"]);
const isKind = (field: CheckedFields[string]): field is Kind | `${Kind}?` =>
  Object(field) !== field;
const kindOf = (field: string) =>
  field.endsWith("?") ? field.slice(0, -1) : field;

/** Copy one declaration, so that later changes to it have no effect. */
const copyField = (field: Value): Field | undefined => {
  if (isText(field)) {
    // SAFETY: The list holds every kind that a custom event can use.
    return kinds.has(kindOf(field)) ? (field as Field) : undefined;
  }
  const isOptional = isFields(field);
  const allowed = isOptional ? field.optional : field;
  if (!isFilledList(allowed)) {
    return;
  }
  const [first, ...rest] = allowed;
  if (first === undefined) {
    return;
  }
  return isOptional ? { optional: [first, ...rest] } : [first, ...rest];
};

/** Check and copy the declaration of a custom event. */
export const copyEvent = (name: string, declared: Value): Invalid | Schema => {
  if (!isName(name)) {
    return { message: nameRule };
  }
  if (
    !isFields(declared) ||
    !isFields(declared.fields) ||
    !isFilledList(declared.shareWith)
  ) {
    return { message: "Declare the event with event()." };
  }
  const fields: Record<string, Field> = {};
  for (const [key, given] of Object.entries(declared.fields)) {
    if (!isName(key)) {
      return { field: key, message: nameRule };
    }
    const field = copyField(given);
    if (!field) {
      return {
        field: key,
        message:
          'Expected a kind such as "string" or "number?", or a list of allowed values.',
      };
    }
    fields[key] = field;
  }
  return { fields, shareWith: [...declared.shareWith] };
};

const isFinite = (value: Value) => Number.isFinite(value);
/** The limit keeps minor units exact and in plain notation. */
const isAmount = (value: Value) =>
  isFinite(value) && Number(value) >= 0 && Number(value) <= 1e12;
const isCount = (value: Value) => Number.isInteger(value) && Number(value) > 0;
type Check = (value: Value) => boolean;
const checks = new Map<string, Check>([
  ["amount", isAmount],
  ["boolean", isFlag],
  ["currency", (value) => isFilled(value) && /^[A-Z]{3}$/u.test(value)],
  ["number", isFinite],
  ["string", isFilled],
]);
const itemChecks = new Map<string, Check>([
  ["name", isFilled],
  ["price", isAmount],
  ["quantity", isCount],
]);

const copyItem = (id: Value, item: InputFields, removed: Set<string>) => {
  const copy: InputFields = { id };
  for (const key of Object.keys(item)) {
    const value = item[key];
    if (key === "id" || (value === undefined && itemChecks.has(key))) {
      continue;
    }
    // A wrong detail must not lose the sale.
    if (itemChecks.get(key)?.(value)) {
      copy[key] = value;
    } else {
      removed.add(`items[].${key}`);
    }
  }
  return Object.freeze(copy);
};
const copyItems = (list: Value, removed: Set<string>): Invalid | Value[] => {
  if (!Array.isArray(list)) {
    return { field: "items", message: "Expected items to be a list." };
  }
  const items: Value[] = [];
  for (const [index, item] of list.entries()) {
    const field = `items[${index}]`;
    if (!isFields(item)) {
      return { field, message: `Expected ${field} to be an object.` };
    }
    const id = Object.hasOwn(item, "id") ? item.id : undefined;
    if (!isFilled(id)) {
      return {
        field: `${field}.id`,
        message: `Expected ${field}.id to be a valid id.`,
      };
    }
    items.push(copyItem(id, item, removed));
  }
  return items;
};

const readField = (
  name: string,
  field: CheckedFields[string],
  value: Value,
  removed: Set<string>
): Invalid | { value: Value } => {
  if (!isKind(field)) {
    const isOptional = "optional" in field;
    const allowed: readonly Value[] = isOptional ? field.optional : field;
    return (isOptional && value === undefined) || allowed.includes(value)
      ? { value }
      : {
          field: name,
          message: `Expected ${name} to be one of ${allowed.join(", ")}.`,
        };
  }
  if (field.endsWith("?") && value === undefined) {
    return { value };
  }
  const kind = kindOf(field);
  if (kind === "items") {
    const items = copyItems(value, removed);
    if (!Array.isArray(items)) {
      return items;
    }
    Object.freeze(items);
    return { value: items };
  }
  return checks.get(kind)?.(value)
    ? { value }
    : { field: name, message: `Expected ${name} to be a valid ${kind}.` };
};

/** Copy the declared, valid data of an event. Throws when a getter of the page does. */
export const readEvent = (
  fields: CheckedFields,
  input: Value,
  hasMoney: boolean
): Invalid | { data: InputFields; removed: string[] } => {
  const source = input === undefined ? {} : input;
  if (!isFields(source)) {
    return { message: "Expected the event data to be an object." };
  }
  const data: InputFields = {};
  const removed = new Set(
    Object.keys(source).filter((key) => !Object.hasOwn(fields, key))
  );
  for (const [name, field] of Object.entries(fields)) {
    const read = readField(
      name,
      field,
      Object.hasOwn(source, name) ? source[name] : undefined,
      removed
    );
    if ("message" in read) {
      return read;
    }
    if (read.value !== undefined) {
      data[name] = read.value;
    }
  }
  if (
    hasMoney &&
    (data.value === undefined) !== (data.currency === undefined)
  ) {
    return {
      field: data.value === undefined ? "value" : "currency",
      message: "Pass value and currency together.",
    };
  }
  return { data: Object.freeze(data), removed: [...removed] };
};
