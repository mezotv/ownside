import type { Value } from "@ownside/core/values";

/** HubSpot leaves these values out, and sends them as empty text inside events. */
export const isBlank = (value: Value) =>
  value === undefined ||
  value === null ||
  value === false ||
  value === 0 ||
  value === "" ||
  value === "-";
export type Parameters = Map<string, Value>;

const encode = (value: Value) =>
  encodeURIComponent(String(value)).replaceAll("%20", "+");
/** Write parameters in order. Lists repeat their name. */
export const writeQuery = (values: Iterable<readonly [string, Value]>) =>
  [...values]
    .flatMap(([name, value]) =>
      (Array.isArray(value) ? value : [value]).map(
        (item) => `${encode(name)}=${encode(item)}`
      )
    )
    .join("&");

export const readAddress = (text: string, base?: string) =>
  URL.canParse(text, base) ? new URL(text, base) : undefined;

/** Add the parameters that a script removed before HubSpot started. */
export const withFirstAddress = (text: string, first?: string) => {
  const early = first ? readAddress(first, location.origin) : undefined;
  const address = text ? readAddress(text, location.origin) : undefined;
  if (!early?.search || !address) {
    return text;
  }
  for (const [name, value] of early.searchParams) {
    if (!address.searchParams.has(name)) {
      address.searchParams.set(name, value);
    }
  }
  return /^https?:\/\//u.test(text)
    ? address.href
    : `${address.pathname}${address.search}${address.hash || early.hash}`;
};
export const withFirstReferrer = (text: string, first?: string) => {
  const early = first ? readAddress(first) : undefined;
  const address = readAddress(text);
  let isChanged = false;
  if (early?.search && address) {
    for (const [name, value] of early.searchParams) {
      if (!address.searchParams.has(name)) {
        address.searchParams.set(name, value);
        isChanged = true;
      }
    }
  }
  return address && isChanged ? address.href : text;
};

/** Set a parameter of a link without touching the rest of its text. */
export const withParameter = (link: string, name: string, value: string) => {
  const existing = new RegExp(`(?<lead>[?&])${name}=[^&#]*`, "giu");
  if (existing.test(link)) {
    return link.replaceAll(existing, `$<lead>${name}=${value}`);
  }
  const [path = "", ...hash] = link.split("#");
  const tail = hash[0] ? `#${hash[0]}` : "";
  return `${path}${path.includes("?") ? "&" : "?"}${name}=${value}${tail}`;
};

const pathOf = (address: string) =>
  `/${(address.split("//")[1] ?? "").split("/").slice(1).join("/")}`;
/** Compare an address with a pattern of an event, in which `*` stands for anything. */
export const matchesAddress = (pattern: string, address: string) => {
  const wanted = pattern.toLowerCase();
  if (address === wanted) {
    return true;
  }
  const actual = wanted.includes("?") ? address : (address.split("?")[0] ?? "");
  if (!wanted.includes("*")) {
    const [left, right] = [wanted, actual].map((text) =>
      text.replace(/\/$/u, "")
    );
    return (
      left === right || (wanted.startsWith("/") && pathOf(right ?? "") === left)
    );
  }
  const source = wanted
    .replaceAll(/[()+.?[\\\]{|}]/gu, String.raw`\$&`)
    .replaceAll("*", ".*?");
  const expression = new RegExp(
    `^${source}${source.endsWith("/") ? "" : "/?"}$`,
    "iu"
  );
  return (
    expression.test(actual) ||
    (wanted.startsWith("/") && expression.test(pathOf(actual)))
  );
};
