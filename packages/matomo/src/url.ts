import type { Scalar } from "./types.js";

export const encode = (value: Scalar) => encodeURIComponent(String(value));

const escaped = /%u(?<wide>[\da-f]{4})|%(?<narrow>[\da-f]{2})/giu;
/** Decode text. Text that is not valid UTF-8 is read one byte at a time. */
export const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text.replaceAll(escaped, (_match, wide?: string, narrow?: string) =>
      String.fromCodePoint(Number(`0x${wide ?? narrow}`))
    );
  }
};

const scheme = /^(?<name>[a-z]+):/u;
export const schemeOf = (url: string) => scheme.exec(url)?.groups?.name;

const host = /^(?:https?|ftp):\/*(?:[^@]+@)?(?<name>[^:/#]+)/u;
/** The host of an address. Text without a scheme is returned as it is. */
export const hostOf = (url: string) => host.exec(url)?.groups?.name ?? url;

/** Clean a host from a domain list, such as "*.example.com/path". */
export const cleanDomain = (domain: string) => {
  const trimmed = domain.endsWith(".") ? domain.slice(0, -1) : domain;
  const [name = ""] = (
    trimmed.startsWith("*.") ? trimmed.slice(1) : trimmed
  ).split("/");
  return name;
};

const isNamed = (pair: string, name: string) => {
  const [written = ""] = pair.split("=");
  return written === name || decode(written.replaceAll("+", " ")) === name;
};
const withoutPair = (text: string, name: string) =>
  text
    .split("&")
    .filter((pair) => !isNamed(pair, name))
    .join("&");

const cut = (text: string, mark: string): [string, string | undefined] => {
  const index = text.indexOf(mark);
  return index === -1
    ? [text, undefined]
    : [text.slice(0, index), text.slice(index + 1)];
};

const cleanHash = (hash: string, name: string) => {
  if (hash.indexOf("=") <= 0) {
    return hash && `#${hash}`;
  }
  const marked = hash.startsWith("?");
  const rest = withoutPair(marked ? hash.slice(1) : hash, name);
  return rest && `#${marked ? "?" : ""}${rest}`;
};

/** Remove a parameter from the query and from a hash that holds parameters. */
export const removeParameter = (url: string, name: string) => {
  const [, ...pairs] = url.split(/[?&#]/u);
  if (!pairs.some((pair) => pair.includes("=") && isNamed(pair, name))) {
    return url;
  }
  const [address, hash = ""] = cut(url, "#");
  const [base, query = ""] = cut(address, "?");
  const rest = withoutPair(query, name);
  return `${base}${rest && `?${rest}`}${cleanHash(hash, name)}`;
};

/** Read a parameter from the query or the hash. */
export const readParameter = (url: string, name: string) => {
  const literal = name.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
  const found = new RegExp(`[?&#]${literal}=(?<value>[^&#]*)`, "u").exec(url);
  return decode(found?.groups?.value ?? "");
};

export const addParameter = (url: string, name: string, value: string) => {
  const [address, hash] = cut(url, "#");
  let mark = "?";
  if (address.includes("?")) {
    mark = address.endsWith("?") ? "" : "&";
  }
  return `${address}${mark}${encode(name)}=${encode(value)}${hash === undefined ? "" : `#${hash}`}`;
};

/** Resolve a link the way Matomo's content tracking does. */
export const absoluteUrl = (url: string) => {
  const { href, origin, pathname, protocol } = window.location;
  if (url === "") {
    return href;
  }
  if (url.startsWith("//")) {
    return `${protocol}${url}`;
  }
  if (url.includes("://") || /^[a-z]{2,11}:/iu.test(url)) {
    return url;
  }
  if (url.startsWith("#") || url.startsWith("?")) {
    return `${origin}${pathname}${url}`;
  }
  return url.startsWith("/")
    ? `${origin}${url}`
    : `${origin}${pathname.slice(0, pathname.lastIndexOf("/") + 1)}${url}`;
};

/** The path of an address or of an entry in a domain list. */
export const pathOf = (address: string) => {
  let url = address;
  if (!url.startsWith("//") && !url.startsWith("http")) {
    url = `http://${url.replace(/^\*?\.?/u, "")}`;
  }
  try {
    return new URL(absoluteUrl(url)).pathname;
  } catch {
    // The entry is not an address.
    return "";
  }
};

const withoutWww = (name: string) =>
  name.startsWith("www.") ? name.slice(4) : name;

/** Compare a host with an entry. An entry such as ".example.com" covers subdomains. */
export const sameHost = (name: string, entry: string) => {
  const actual = name.toLowerCase();
  const expected = entry.toLowerCase();
  return (
    actual === expected ||
    (expected.startsWith(".") &&
      (actual === expected.slice(1) || actual.endsWith(expected)))
  );
};

const rooted = (path: string) => (path.startsWith("/") ? path : `/${path}`);
const closed = (path: string) => (path.endsWith("/") ? path : `${path}/`);
const samePath = (path: string, entry: string) => {
  const actual = rooted(path).toLowerCase();
  const expected = rooted(entry).toLowerCase();
  return expected.endsWith("*")
    ? actual.startsWith(expected.slice(0, -1))
    : closed(actual).startsWith(closed(expected));
};

export const matchesSite = (
  name: string,
  path: string,
  entries: readonly string[]
) =>
  entries.some(
    (entry) =>
      sameHost(name, cleanDomain(entry)) && samePath(path, pathOf(entry))
  );

/** Tell if a referrer is in a list. "www." does not count. */
export const matchesReferrer = (url: string, entries: readonly string[]) =>
  entries.some(
    (entry) =>
      sameHost(withoutWww(hostOf(url)), withoutWww(cleanDomain(entry))) &&
      samePath(pathOf(url), pathOf(entry))
  );

/** Find the original address of a page that a cache or translator shows. */
export const originalPage = (name: string, href: string, referrer: string) => {
  if (name === "translate.googleusercontent.com") {
    const url = readParameter(href, "u");
    return { href: url, name: hostOf(url), referrer: referrer || href };
  }
  if (
    name === "cc.bingj.com" ||
    name === "webcache.googleusercontent.com" ||
    name.startsWith("74.6.")
  ) {
    const url = document.links[0]?.href ?? href;
    return { href: url, name: hostOf(url), referrer };
  }
  return { href, name, referrer };
};
