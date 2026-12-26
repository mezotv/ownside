import { isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { visibleText } from "./visible-text.js";

/**
 * Where contact details are on the page. Each entry is a CSS selector, the path of a
 * global variable such as `customer.email`, or the name of a value in the data layer
 * such as `dataLayer.email`. A comma separates alternatives.
 */
export interface UserDataFields {
  city?: string;
  country?: string;
  email?: string;
  first_name?: string;
  last_name?: string;
  phone_number?: string;
  postal_code?: string;
  region?: string;
  street?: string;
}
/** Read a value by its name in the data layer. */
export type LayerReader = (name: string) => Value;

const places = { layer: "d", selector: "c", variable: "j" } as const;
const layerPrefix = "dataLayer.";
const matchLimit = 5;

interface Found {
  location: string;
  selector: string;
  value: Value;
}

const readVariable = (path: string): Value => {
  const host: object = window;
  // SAFETY: The site names a variable of its own. Only text and numbers are used later.
  let value: Value = host as Fields;
  for (const name of path.split(".")) {
    // SAFETY: Reading a member of any present value is safe, and gives undefined at worst.
    value = isPresent(value) ? (value as Fields)[name] : undefined;
  }
  return value;
};

const isControl = (element: Element): element is HTMLInputElement =>
  element.matches("input,select,textarea");
const textOf = (element: Element) =>
  visibleText(element) || (isControl(element) ? element.value : "");
const readElements = (selector: string, limit: number): Value => {
  try {
    const texts = [...document.querySelectorAll(selector)]
      .slice(0, limit)
      .map((element) => textOf(element));
    return texts.length > 1 ? texts : texts[0];
  } catch {
    return undefined;
  }
};

const read = (
  source: string,
  { layer, limit }: { layer: LayerReader; limit: number }
): Found | undefined => {
  const names = source
    .replaceAll(/\["?'?/gu, ".")
    .replaceAll(/"?'?\]/gu, "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name && !/^[#.]/u.test(name));
  for (const name of names) {
    const inLayer = name.startsWith(layerPrefix);
    const value = inLayer
      ? layer(name.slice(layerPrefix.length))
      : readVariable(name);
    if (value !== undefined) {
      return {
        location: inLayer ? places.layer : places.variable,
        selector: name,
        value,
      };
    }
  }
  return {
    location: places.selector,
    selector: source,
    value: readElements(source, limit),
  };
};

/** Read contact details from the places that the account names. */
export const readFields = (sources: UserDataFields, layer: LayerReader) => {
  const contacts: Fields = {};
  const address: Fields = {};
  const contactOrigins: Fields = {};
  const addressOrigins: Fields = {};
  for (const [name, source] of Object.entries(sources)) {
    const isContact = name === "email" || name === "phone_number";
    const found = read(source, { layer, limit: isContact ? matchLimit : 1 });
    if (found?.value) {
      const { location, selector, value } = found;
      const origin: Fields = { location, mode: "m", selector };
      (isContact ? contacts : address)[name] = value;
      (isContact ? contactOrigins : addressOrigins)[name] = Array.isArray(value)
        ? value.map(() => origin)
        : origin;
    }
  }
  return Object.keys({ ...contacts, ...address }).length > 0
    ? {
        ...contacts,
        _tag_metadata: contactOrigins,
        _tag_mode: "MANUAL",
        address: [{ ...address, _tag_metadata: addressOrigins }],
      }
    : undefined;
};
