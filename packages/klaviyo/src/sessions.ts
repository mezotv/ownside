import { cookieEntries } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, isPresent, parseFields, textOf } from "@ownside/core/values";

import { fetchJson, jsonHeaders } from "./api.js";
import { readReply } from "./replies.js";
import { encodeToken } from "./visit.js";

const storeKey = "extendedIdIdentifiers";

/** A first-party value that can recognize a returning visitor. */
export interface IdentifierSource {
  from: "cookie" | "query" | "storage";
  key: string;
}

const unescape = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const order = ["cookie", "storage", "query"] as const;
const readValue = ({ from, key }: IdentifierSource) => {
  if (from === "cookie") {
    const value = cookieEntries().findLast(([name]) => unescape(name) === key);
    return value && unescape(value[1]);
  }
  return from === "storage"
    ? readStorage("localStorage", key)
    : new URLSearchParams(location.search).get(key);
};

/** Read the identifiers in the order that Klaviyo reports them. */
export const readIdentifiers = (sources: readonly IdentifierSource[]) => {
  const found: Record<string, string> = {};
  for (const from of order) {
    for (const source of sources) {
      const value = source.from === from ? readValue(source) : undefined;
      if (isPresent(value) && value !== "") {
        found[source.key] = value;
      }
    }
  }
  return found;
};

export const readMatches = (): Fields =>
  parseFields(readStorage("localStorage", storeKey)) ?? {};
export const saveMatches = (matches: Fields | null) =>
  writeStorage("localStorage", storeKey, matches && JSON.stringify(matches));

/** Ask Klaviyo whether it knows the identifiers. */
export const createSession = async (
  signal: AbortSignal,
  company: string,
  identifiers: Record<string, string>,
  token: string | undefined
) => {
  const { "X-Klaviyo-Js-Url": _route, ...headers } =
    jsonHeaders("2024-07-15.pre");
  const response = await fetch(
    `https://a.klaviyo.com/client/sessions/?company_id=${company}`,
    {
      body: JSON.stringify({
        data: {
          attributes: { identifiers: { ...identifiers, _kx: token } },
          type: "session",
        },
      }),
      headers,
      method: "POST",
      signal,
    }
  );
  const data = fieldsOf(parseFields(await readReply(response))?.data);
  const { identifiers: accepted, kx } = fieldsOf(data.attributes);
  const known = fieldsOf(accepted);
  const matches = Object.fromEntries(
    Object.keys(identifiers)
      .filter((key) => key in known)
      .map((key) => [key, known[key]])
  );
  return { id: textOf(data.id), matches, token: textOf(kx) };
};

/** The groups, out of the given ones, that the profile belongs to. */
export const readGroups = async (
  signal: AbortSignal,
  company: string,
  groups: readonly string[],
  token: string
): Promise<string[]> => {
  const names = groups
    .toSorted()
    .map((group) => `"${group}"`)
    .join(",");
  const filter = `any(id,[${names}]),equals(profile._kx,"${encodeToken(token)}")`;
  const response = await fetchJson(
    signal,
    `https://a.klaviyo.com/client/groups/?company_id=${company}&filter=${filter}`,
    { headers: jsonHeaders("2024-10-15"), method: "GET" }
  );
  const { data } = parseFields(await readReply(response)) ?? {};
  return Array.isArray(data)
    ? data.map((group) => textOf(fieldsOf(group).id)).filter(isPresent)
    : [];
};
