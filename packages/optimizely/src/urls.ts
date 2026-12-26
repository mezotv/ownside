import type { Fields, Value } from "@ownside/core/values";

/** Prefixes that the original ignores when it compares addresses. */
const prefixes = [
  /^https?:\/\/.*?.?optimizelyedit.(?:com|test)\//u,
  /^https?:\/\/.*.?optimizelypreview.(?:com|test)\//u,
  /^https?:\/\/(?:edit|preview)(?:-hrd|-devel)?.optimizely.(?:com|test)\//u,
  /^https?:\/\/.*?.?optimizelyedit(?:-hrd)?.appspot.com\//u,
  /^https?:\/\//u,
];

const simplify = (address: string, keepHost = false) => {
  let text = address
    .replace("/?", "?")
    .toLowerCase()
    .replace(/[/&?]+$/u, "");
  for (const prefix of prefixes) {
    text = text.replace(prefix, "");
  }
  return keepHost ? text : text.replace(/^www./u, "");
};
const withoutParameters = (address: string) =>
  simplify(address.replace(/\?.*$/su, "").replace(/#.*$/su, ""));

/** Drop Optimizely's own parameters, which would change the comparison. */
const withoutOwnParameters = (address: string) => {
  const [base = "", query, ...rest] = address.split("?");
  if (!query) {
    return address;
  }
  const [parameters = "", ...hash] = query.split("#");
  const kept = parameters
    .split("&")
    .filter((item) => !item.startsWith("optimizely_"));
  const search = kept.length ? `?${kept.join("&")}` : "";
  const fragment = hash.join("#");
  return [base, search, fragment && `#${fragment}`, ...rest].join("");
};

/** Compare an address with a page or referrer condition. */
export const matchesUrl = (
  address: string,
  condition: { match?: string; value: string }
) => {
  const url = withoutOwnParameters(address);
  const { match, value } = condition;
  switch (match) {
    case "exact": {
      return simplify(url) === simplify(value);
    }
    case "simple": {
      return withoutParameters(url) === withoutParameters(value);
    }
    case "substring": {
      return simplify(url, true).includes(simplify(value, true));
    }
    case "regex": {
      try {
        // oxlint-disable-next-line require-unicode-regexp -- Existing patterns may be invalid in Unicode mode.
        return new RegExp(value).test(url);
      } catch {
        return false;
      }
    }
    default: {
      return false;
    }
  }
};

/** The first value of a query parameter, exactly as the address spells it. */
export const queryValue = (name: string) => {
  for (const pair of location.search.replace(/^\?/u, "").split("&")) {
    const [key, value = ""] = pair.split("=");
    if (key === name) {
      return value;
    }
  }
};

/** Read a global such as `account.id`. A missing parent throws. */
export const globalValue = (path: string): Value => {
  const scope: object = globalThis;
  // SAFETY: The path names data that the page published for Optimizely.
  let value = scope as Value;
  for (const key of path.split(".")) {
    if (value === null || value === undefined) {
      throw new Error(`Attempted to access nonexistent property. Path ${path}`);
    }
    // SAFETY: Reading a missing member of any other value gives undefined.
    value = (value as Fields)[key];
  }
  return value;
};
