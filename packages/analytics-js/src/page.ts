import { isFields, isText } from "./values.js";
import type { Fields, Value } from "./values.js";

export interface PageContext extends Fields {
  path: string;
  referrer: string;
  search: string;
  title: string;
  url: string;
}
/** The compact page record that vendor snippets append to a queued call. */
export interface QueuedPage extends Fields {
  __t: "bpc";
  c?: string | undefined;
  p: string;
  r: string;
  s: string;
  t: string;
  u: string;
}

export const readQueuedPage = (): QueuedPage => ({
  __t: "bpc",
  c:
    document.querySelector("link[rel='canonical']")?.getAttribute("href") ??
    undefined,
  p: location.pathname,
  r: document.referrer,
  s: location.search,
  t: document.title,
  u: location.href,
});

const known = new Set(["__t", "c", "p", "r", "s", "t", "u"]);
export const isQueuedPage = (value: Value): value is QueuedPage =>
  isFields(value) &&
  value.__t === "bpc" &&
  Object.keys(value).every((key) => known.has(key)) &&
  [value.p, value.r, value.s, value.t, value.u].every(isText);

const canonicalPath = (canonical: string) => {
  try {
    return new URL(canonical).pathname;
  } catch {
    return canonical.startsWith("/") ? canonical : `/${canonical}`;
  }
};

export const pageContext = (page = readQueuedPage()): PageContext => {
  const { c: canonical, p: path, r: referrer, s: search, t: title } = page;
  if (!canonical) {
    const url = page.u.split("#", 1).at(0) ?? page.u;
    return { path, referrer, search, title, url };
  }
  return {
    path: canonicalPath(canonical),
    referrer,
    search,
    title,
    url: canonical.includes("?") ? canonical : canonical + search,
  };
};
