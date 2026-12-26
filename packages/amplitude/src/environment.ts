import { readStorage } from "@ownside/core/storage";
import { fieldsOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Logger } from "./logger.js";

export const libraryVersion = "2.44.4";
export const libraryName = "amplitude-ts-sdk-script";
export const pageViewKey = "AMP_PAGE_VIEW";

const decode = (text = "") => {
  try {
    return decodeURIComponent(text);
  } catch {
    return "";
  }
};
/** The query as Amplitude reads it: a plus sign stays a plus sign, and the last value wins. */
export const queryParameters = () =>
  new Map(
    location.search
      .slice(1)
      .split("&")
      .map((pair): [string, string] => {
        const [name, value] = pair.split("=");
        return [decode(name), decode(value)];
      })
      .filter(([, value]) => value)
  );

/** Make an address readable. A malformed one stays as it is. */
export const readable = (address: string, logger?: Logger) => {
  try {
    return decodeURI(address);
  } catch {
    logger?.error("Malformed URI sequence: ", address);
    return address;
  }
};
export const withoutQuery = (address: string) => address.split("?")[0] ?? "";
export const language = () =>
  navigator.languages?.[0] ?? navigator.language ?? "";

export const isListed = (
  address: string,
  rules: readonly (RegExp | string)[]
) =>
  rules.some((rule) =>
    rule instanceof RegExp ? address.search(rule) !== -1 : address === rule
  );

/** Patterns of a project are written without the unicode flag, which rejects some of them. */
export const projectPattern = (source: string, flags = "") =>
  new RegExp(source, flags);

/** The ID that connects the events of one page view. */
export const pageViewId = () =>
  textOf(
    fieldsOf(parseFields(readStorage("sessionStorage", pageViewKey))).pageViewId
  );

const isEmpty = (value: Value) =>
  value === null ||
  value === undefined ||
  (value === Object(value) &&
    Object.keys(fieldsOf(value)).length === 0 &&
    !Array.isArray(value)) ||
  (Array.isArray(value) && value.length === 0) ||
  textOf(value)?.trim() === "";
/** Remove properties without information. */
export const withoutEmpty = (properties: Fields): Fields =>
  Object.fromEntries(
    Object.entries(properties).filter(([, value]) => !isEmpty(value))
  );
