import type { Fields } from "./values.js";

export const decodeQuery = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};

/** Read a query. A later parameter replaces an earlier one with the same name. */
export const parseQuery = (search: string) =>
  Object.fromEntries(
    search
      .replace(/^\?/u, "")
      .split("&")
      .map((pair) => {
        const [name = "", value = ""] = pair.split("=");
        return [name, decodeQuery(value)];
      })
  );

export interface QueryPatterns {
  /** Accept an anonymous identifier only when it matches. */
  aid?: RegExp;
  /** Accept a user identifier only when it matches. */
  uid?: RegExp;
}

const withPrefix = (query: Record<string, string>, prefix: string): Fields =>
  Object.fromEntries(
    Object.entries(query)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, value]) => [name.slice(prefix.length), value])
  );

/** What an email link or an advertisement put in the address of the page. */
export const readQueryCalls = (
  address: string,
  { aid = /.+/u, uid = /.+/u }: QueryPatterns = {}
) => {
  const query = parseQuery(new URL(address, location.href).search);
  const { ajs_aid: anonymousId, ajs_event: event, ajs_uid: userId } = query;
  return {
    anonymousId: anonymousId && aid.test(anonymousId) ? anonymousId : undefined,
    event: event
      ? { name: event, properties: withPrefix(query, "ajs_prop_") }
      : undefined,
    user:
      userId && uid.test(userId)
        ? { id: userId, traits: withPrefix(query, "ajs_trait_") }
        : undefined,
  };
};

/** Campaign fields from utm parameters. "campaign" becomes "name". */
export const readCampaign = (search: string) => {
  const campaign: Fields = {};
  for (const pair of search
    .replace(/^\?/u, "")
    .replaceAll("?", "&")
    .split("&")) {
    const [name = "", value = ""] = pair.split("=");
    if (name.includes("utm_") && name.length > 4) {
      const key = name.slice(4);
      campaign[key === "campaign" ? "name" : key] = decodeQuery(value);
    }
  }
  return campaign;
};
