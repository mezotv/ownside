import { isFields, listOf, textOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

const layerKeys = ["page_location", "page_url", "page", "dl", "page_path"];
const addressKeys = ["url", "referrer", "page_url", "ref_url"];

const parse = (address: string) =>
  URL.canParse(address) ? new URL(address) : undefined;
/** An address that names a page and not only a site. */
const isSpecific = (address: string) => {
  const url = parse(address);
  return url !== undefined && (url.pathname !== "/" || url.search !== "");
};
const isBare = (address: string) => {
  const url = parse(address);
  return url !== undefined && !isSpecific(address);
};
const better = (candidate: string | undefined, current: string) => {
  if (!candidate) {
    return current;
  }
  return isSpecific(current) && isBare(candidate) ? current : candidate;
};

/** Reading another origin's window throws. */
const attempt = <Result>(read: () => Result) => {
  try {
    return read();
  } catch {
    // The frame above belongs to another origin.
  }
};

const ancestors = function* ancestors() {
  let current: Window = window;
  while (current.parent !== current) {
    yield current;
    current = current.parent;
  }
};

/** Follow the parents, and take the referrer where a parent is out of reach. */
const fromParents = () => {
  let best = "";
  for (const frame of ancestors()) {
    const parent = attempt(() => frame.parent.location.href);
    const referrer = attempt(() => frame.document.referrer);
    if (parent) {
      best = parent;
    } else if (referrer === undefined) {
      break;
    } else {
      best = better(referrer, best);
    }
  }
  return best;
};
const fromOrigins = () => [...(location.ancestorOrigins ?? [])].at(-1);
const canonicalOf = (page: Document) =>
  page.querySelector<HTMLLinkElement>("link[rel='canonical']")?.href;
const fromCanonical = () => {
  const own = canonicalOf(document);
  if (own) {
    return own;
  }
  for (const frame of ancestors()) {
    const found = attempt(() => ({ href: canonicalOf(frame.parent.document) }));
    if (!found || found.href) {
      return found?.href;
    }
  }
};

const fromDataLayer = (known: string) => {
  const host: Window & { dataLayer?: Value } = window;
  const origin = parse(known)?.origin ?? "";
  for (const entry of listOf(host.dataLayer).toReversed()) {
    const fields = isFields(entry) ? entry : {};
    for (const key of layerKeys) {
      const value = textOf(fields[key]);
      if (value && isSpecific(value)) {
        return value;
      }
      if (value && !parse(value) && origin && /^\/./u.test(value)) {
        return origin + value;
      }
    }
  }
};
const fromParameters = (known: string) => {
  const sources = [location.href];
  if (parse(known)?.pathname === "/" || known.includes("cloudfront.net")) {
    sources.push(known);
  }
  for (const source of sources) {
    const params = parse(source)?.searchParams;
    for (const key of addressKeys) {
      const value = params?.get(key);
      if (value?.startsWith("http") && parse(value)) {
        return value;
      }
    }
  }
};

/** Find the address of the page that the visitor sees, also from inside a frame. */
export const pageAddress = () => {
  if (window.self === window.top) {
    return location.href;
  }
  const top = attempt(() => window.top?.location.href);
  if (top) {
    return top;
  }
  let best = fromParents();
  for (const find of [fromOrigins, fromCanonical, fromDataLayer]) {
    if (!best || isBare(best)) {
      best = better(find(best), best);
    }
  }
  return better(fromParameters(best), best);
};
