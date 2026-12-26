import type { Fields } from "@ownside/core/values";

const canonicalAddress = () =>
  [...document.querySelectorAll("link")]
    .find((link) => link.getAttribute("rel") === "canonical")
    ?.getAttribute("href");

/** What every event says about the page. */
export const describePage = () => {
  const canonical = canonicalAddress();
  const { href, pathname, search } = location;
  const start = href.indexOf("?");
  const ownAddress = canonical?.includes("?")
    ? canonical
    : (canonical ?? "") + search;
  return {
    path: canonical ? new URL(canonical, href).pathname : pathname,
    referrer: document.referrer,
    // Clearbit cuts off the last character and keeps the fragment.
    search: start === -1 ? "" : href.slice(start, -1),
    title: document.title,
    url: canonical ? ownAddress : (href.split("#").at(0) ?? ""),
  } satisfies Fields;
};

const decode = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};
const reserved = new Set(["__proto__", "constructor", "prototype"]);

/** Parse a query. A later value replaces an earlier one. */
export const parseQuery = (query: string) => {
  const found = new Map<string, string>();
  for (const pair of query.trim().replace(/^\?/u, "").split("&")) {
    const [name = "", value = ""] = pair.split("=");
    const key = decode(name);
    if (key && !reserved.has(key.toLowerCase())) {
      found.set(key, decode(value));
    }
  }
  return found;
};

/** The parameters that start with a prefix, without it. */
export const withPrefix = (query: Map<string, string>, prefix: string) =>
  Object.fromEntries(
    [...query]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length), value])
  );
