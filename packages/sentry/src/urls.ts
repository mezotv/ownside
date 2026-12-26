import type { Client } from "./client.js";

/** Collect everything, nothing, or only keys that match or avoid some terms. */
export type CollectBehavior =
  | boolean
  | { allow: string[] }
  | { deny: string[] };

export const filteredValue = "[Filtered]";
// Values under keys like these never leave the page.
const sensitive = [
  "auth",
  "token",
  "secret",
  "session",
  "password",
  "passwd",
  "pwd",
  "key",
  "jwt",
  "bearer",
  "sso",
  "saml",
  "csrf",
  "xsrf",
  "credentials",
  "sid",
  "identity",
  "set-cookie",
  "cookie",
];

export const isFiltered = (key: string, behavior: CollectBehavior) => {
  if (behavior === false) {
    return true;
  }
  const name = key.toLowerCase();
  if (sensitive.some((term) => name.includes(term))) {
    return true;
  }
  if (behavior === true) {
    return false;
  }
  const hit = (terms: string[]) =>
    terms.some((term) => name.includes(term.toLowerCase()));
  return "deny" in behavior ? hit(behavior.deny) : !hit(behavior.allow);
};

export const filterValues = (
  data: Record<string, string>,
  behavior: CollectBehavior
): Record<string, string> =>
  behavior === false
    ? {}
    : Object.fromEntries(
        Object.entries(data).map(([key, value]) => [
          key,
          isFiltered(key, behavior) ? filteredValue : value,
        ])
      );

const keyOf = (encoded: string) =>
  /[%+]/u.test(encoded)
    ? [...new URLSearchParams(`${encoded}=`).keys()][0]
    : encoded;
/** A value can be an address with parameters of its own. Remove it from the first private one. */
const filterValue = (pair: string, behavior: CollectBehavior) => {
  for (const { groups, index } of pair.matchAll(/[?#](?<key>[^?#=]*)=/gu)) {
    const { key = "" } = groups ?? {};
    const name = keyOf(key);
    if (name !== undefined && isFiltered(name, behavior)) {
      return `${pair.slice(0, index + 1)}${key}=${filteredValue}`;
    }
  }
  return pair;
};

export const filterQuery = (
  query: string | undefined,
  behavior: CollectBehavior
) => {
  if (!query || behavior === false) {
    return;
  }
  return query
    .split("&")
    .map((pair) => {
      const [encoded = ""] = pair.split("=", 1);
      const key = keyOf(encoded);
      return key !== undefined && isFiltered(key, behavior)
        ? `${encoded}=${filteredValue}`
        : filterValue(pair, behavior);
    })
    .join("&");
};

/** A fragment can carry a query too, such as the tokens after a sign-in. */
const filterHash = (hash: string, behavior: CollectBehavior) => {
  const start = hash.indexOf("?");
  const head = start === -1 ? hash : hash.slice(0, start);
  const query =
    start === -1 ? "" : filterQuery(hash.slice(start + 1), behavior);
  const kept = head.includes("=")
    ? `#${filterQuery(head.slice(1), behavior) ?? ""}`
    : head;
  if (query) {
    return `${kept}?${query}`;
  }
  return kept === "#" && head !== "#" ? "" : kept;
};
export const filterUrl = (url: string, behavior: CollectBehavior) => {
  const hashAt = url.indexOf("#");
  const end = hashAt === -1 ? url.length : hashAt;
  const start = url.slice(0, end).indexOf("?");
  const hash = hashAt === -1 ? "" : filterHash(url.slice(end), behavior);
  if (start === -1) {
    return `${url.slice(0, end)}${hash}`;
  }
  const query = filterQuery(url.slice(start + 1, end), behavior);
  return `${url.slice(0, start)}${query ? `?${query}` : ""}${hash}`;
};

/** Parse a URL. A relative one keeps only its path, query and hash. */
export const parseAddress = (url: string) => {
  const relative = url.indexOf("://") <= 0 && !url.startsWith("//");
  const parsed = URL.parse(url, relative ? "thismessage:/" : undefined);
  return parsed && { relative, url: parsed };
};

/** Remove the query, hash and credentials for use in a span name. */
export const sanitizeAddress = (text: string) => {
  const parsed = parseAddress(text);
  if (!parsed) {
    return text;
  }
  if (parsed.relative) {
    return parsed.url.pathname;
  }
  const url = new URL(parsed.url);
  url.search = "";
  url.hash = "";
  if (["80", "443"].includes(url.port)) {
    url.port = "";
  }
  if (url.password) {
    url.password = "%filtered%";
  }
  if (url.username) {
    url.username = "%filtered%";
  }
  return url.href;
};

export const domainOf = (url: string, base?: string) =>
  URL.parse(url, base)?.hostname || undefined;

// This matches every text at once. A pattern that can fail tries each length of the host.
const urlParts =
  /^(?:(?<protocol>[^:/?#]+):)?(?:\/\/(?<host>[^/?#]*))?(?<path>[^?#]*)(?<query>\?[^#]*)?(?<hash>#[^]*)?$/u;
/** Split a URL without resolving it. */
export const splitUrl = (url: string | undefined) => {
  const parts = url ? urlParts.exec(url)?.groups : undefined;
  const isBroken = /[\n\r\u2028\u2029]/u.test(parts?.hash ?? "");
  const {
    hash = "",
    host,
    path,
    protocol,
    query = "",
  } = (isBroken ? undefined : parts) ?? {};
  return {
    hash,
    host,
    path,
    protocol,
    query,
    relative: `${path}${query}${hash}`,
  };
};

export const withoutQuery = (url: string) => url.split(/[?#]/u, 1)[0] ?? "";

/** Keep the media type and a short prefix of a data URL. */
export const shortenDataUrl = (url: string, keepPrefix = true) => {
  if (!url.startsWith("data:")) {
    return url;
  }
  const type = /^data:(?<type>[^;,]+)/u.exec(url)?.groups?.type ?? "text/plain";
  const encoding = url.includes(";base64,") ? ",base64" : "";
  const comma = url.indexOf(",");
  const data = comma === -1 ? "" : url.slice(comma + 1);
  const prefix =
    data.length > 10 ? `${data.slice(0, 10)}... [truncated]` : data;
  return `data:${type}${encoding}${keepPrefix && prefix ? `,${prefix}` : ""}`;
};

const withoutSlash = (url: string) => url.replace(/\/$/u, "");
/** Sentry's own requests are not reported. */
export const isOwnRequest = (client: Client, url: string) => {
  const dsn = client.getDsn();
  const { tunnel } = client.getOptions();
  return (
    (dsn !== undefined &&
      url.includes(dsn.host) &&
      /[?&]sentry_key=/u.test(url)) ||
    (tunnel !== undefined && withoutSlash(url) === withoutSlash(tunnel))
  );
};
