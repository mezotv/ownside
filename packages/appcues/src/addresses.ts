const special = /[$()+.?[\\\]^{|}]/gu;
const placeholder = /\\\{\\\{.*?\\\}\\\}/gu;
const absolute = /^https?:\/\//iu;
const separator = /\s*,\s*(?=\/(?!\/)|https?:\/\/)/iu;

const withoutLastSlash = (address: string) =>
  address.replace(/\/(?<rest>[#?]?)$/u, "$<rest>");

const pathOf = (address: string) => {
  if (!URL.canParse(address, location.href)) {
    return address;
  }
  const { hash, pathname, search } = new URL(address, location.href);
  return `${pathname}${search}${hash}`;
};

const matchesPattern = (pattern: string, address: string) => {
  const source = pattern
    .replaceAll(special, String.raw`\$&`)
    .replaceAll("*", ".+")
    .replaceAll(placeholder, ".+");
  // The pattern comes from the account. Everything except the wildcards is escaped.
  // Appcues ignores case by the older rules, which differ for a few letters.
  return absolute.test(pattern)
    ? // oxlint-disable-next-line require-unicode-regexp
      new RegExp(`${source}$`, "i").test(address)
    : // oxlint-disable-next-line require-unicode-regexp
      new RegExp(`^/?${source}$`, "i").test(pathOf(address));
};

/** Compare an address with a path, a full address, or one with `*` or `{{name}}`. */
export const matchesAddress = (pattern = "/", address = "/") => {
  const [wanted, actual] = pattern.endsWith("/*")
    ? [pattern, address]
    : [withoutLastSlash(pattern), withoutLastSlash(address)];
  return (
    wanted.trim().toLowerCase() === actual.trim().toLowerCase() ||
    matchesPattern(wanted, actual)
  );
};

/** Accept a list of patterns that commas separate. */
export const matchesAnyAddress = (patterns: string, address: string) =>
  matchesAddress(patterns, address) ||
  patterns
    .split(separator)
    .map((pattern) => pattern.trim())
    .filter(Boolean)
    .some((pattern) => matchesAddress(pattern, address));

export const webAddress = (address: string) => {
  if (!URL.canParse(address)) {
    return;
  }
  const url = new URL(address);
  return /^https?:$/u.test(url.protocol) ? url : undefined;
};

const plainPath = ({ pathname }: URL) =>
  pathname.replace(/\/+$/u, "").toLowerCase();

/** Compare origin and path only. */
export const sharesPath = (first: string, second: string) => {
  const [one, two] = [webAddress(first), webAddress(second)];
  return Boolean(
    one && two && one.origin === two.origin && plainPath(one) === plainPath(two)
  );
};

const tracking = new Set([
  "appcue",
  "dclid",
  "fbclid",
  "gbraid",
  "gclid",
  "li_fat_id",
  "mc_cid",
  "mc_eid",
  "msclkid",
  "showappcue",
  "ttclid",
  "twclid",
  "wbraid",
]);

const nameOf = (part: string) => {
  const [encoded = ""] = part.split("=");
  try {
    return decodeURIComponent(encoded.replaceAll("+", " ")).toLowerCase();
  } catch {
    return encoded.toLowerCase();
  }
};

const ownParts = ({ search }: URL) =>
  search
    .slice(1)
    .split("&")
    .filter((part) => {
      const name = nameOf(part);
      return part !== "" && !name.startsWith("utm_") && !tracking.has(name);
    });

/** Drop campaign and click parameters. */
export const withoutTracking = (address: string) => {
  const url = webAddress(address);
  if (!url?.search) {
    return address;
  }
  url.search = ownParts(url).join("&");
  return url.href;
};

/** Compare two pages and ignore campaign parameters, their order and the fragment. */
export const isSamePage = (first: string, second: string) => {
  const [one, two] = [webAddress(first), webAddress(second)];
  return (
    sharesPath(first, second) &&
    one !== undefined &&
    two !== undefined &&
    ownParts(one).toSorted().join("&") === ownParts(two).toSorted().join("&")
  );
};

export const parameter = (name: string) => {
  const entry = location.search
    .slice(1)
    .split("&")
    .findLast((part) => part.split("=")[0] === name);
  const encoded = entry?.split("=")[1] ?? "";
  try {
    return decodeURIComponent(encoded) || undefined;
  } catch {
    return encoded || undefined;
  }
};

/** Remove one parameter and keep the rest of the address as it is. */
export const withoutParameter = (address: string, name = "appcue") => {
  const [beforeHash = "", ...hash] = address.split("#");
  const [path = "", query] = beforeHash.split("?");
  if (query === undefined) {
    return address;
  }
  const kept = query.split("&").filter((part) => !part.startsWith(`${name}=`));
  const rest = hash.length > 0 ? `#${hash.join("#")}` : "";
  return `${path}${kept.length > 0 ? `?${kept.join("&")}` : ""}${rest}`;
};

/** Open an address the way Appcues does: shortly after the current work. */
export const openAddress = (
  signal: AbortSignal,
  address: string,
  newTab = false
) => {
  const url = URL.canParse(address, location.href)
    ? new URL(address, location.href)
    : undefined;
  if (!url || !/^(?:https?|mailto|tel):$/u.test(url.protocol)) {
    return;
  }
  setTimeout(() => {
    if (signal.aborted) {
      return;
    }
    if (newTab) {
      window.open(url.href);
    } else {
      location.href = url.href;
    }
  }, 10);
};
