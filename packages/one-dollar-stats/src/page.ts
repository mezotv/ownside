const campaignFields = [
  "utm_campaign",
  "utm_source",
  "utm_medium",
  "utm_term",
  "utm_content",
];

/** Decode a value that may have been encoded several times. */
const decodeFully = (value: string): string => {
  try {
    const decoded = decodeURIComponent(value);
    return decoded === value ? value.trim() : decodeFully(decoded);
  } catch {
    return value.trim();
  }
};

export const readCampaign = () => {
  const query = new URLSearchParams(location.search);
  return Object.fromEntries(
    campaignFields
      .map((name) => [name, decodeFully(query.get(name) ?? "")])
      .filter(([, value]) => value)
  );
};

/** Parse properties written as `plan=pro;seats=3`. */
export const parseProps = (text: string | null | undefined) =>
  Object.fromEntries(
    (text ?? "")
      .split(";")
      .map((pair) => pair.split("=").map((part) => part.trim()))
      .filter((pair) => pair.length === 2 && pair[0] && pair[1])
  );

/** One Dollar Stats accepts `data-s-name` and `data-s:name`. */
export const readEither = (element: Element | null, name: string) =>
  element?.getAttribute(`data-s-${name}`) ||
  element?.getAttribute(`data-s:${name}`) ||
  undefined;

const readMeta = (name: string) =>
  document
    .querySelector(`meta[name="stonks-${name}"]`)
    ?.getAttribute("content") || undefined;

/** The path to report: an explicit one, then the page's markup, then the address. */
export const resolvePath = (path: string | undefined, hashRouting: boolean) => {
  if (path) {
    return path;
  }
  const marked = ["data-s-path", "data-s:path"].map((name) =>
    document.body?.getAttribute(name)
  );
  const sources = [...marked, readMeta("path")].filter(Boolean);
  if (sources.length > 1) {
    console.warn("The page sets several paths. The first one is used.");
  }
  if (sources[0]) {
    return sources[0];
  }
  if (hashRouting && location.hash) {
    return location.hash.replace(/^#!?\/?/u, "/").split("?", 1)[0] ?? "/";
  }
  return location.protocol === "file:" ? "/" : location.pathname;
};

export const pageProps = (props: Record<string, string> = {}) => {
  const merged = { ...props };
  for (const element of document.querySelectorAll(
    String.raw`[data-s\:view-props], [data-s-view-props]`
  )) {
    Object.assign(merged, parseProps(readEither(element, "view-props")));
  }
  return Object.assign(merged, parseProps(readMeta("props")));
};

/** The page's markup can turn automatic page views on or off. */
export const collectsViews = (autocollect: boolean) => {
  const settings = new Set([
    readMeta("collect"),
    readEither(document.body, "collect"),
  ]);
  if (settings.has("false")) {
    return false;
  }
  return autocollect || settings.has("true");
};

/** Report a referrer only when it is another website. */
export const externalReferrer = (hostname: string) => {
  const { referrer } = document;
  if (!URL.canParse(referrer)) {
    return;
  }
  const url = new URL(referrer);
  const external =
    /^https?:$/u.test(url.protocol) &&
    url.hostname !== hostname &&
    url.hostname !== location.hostname;
  return external ? url.href : undefined;
};
