import type { MaskUrlFunction, PageFacts, Settings } from "./settings.js";
import { isBlank, isEmail, queryOf } from "./text.js";

/** The parts of an address as PX reports them. */
export interface Address {
  hash: string;
  host: string;
  path: string;
  query: string;
  scheme: string;
}
export interface PageAddress extends Address {
  referrer: string;
  title: string;
}
/** Read the name of a parameter as a server does. */
const parameterName = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};
const maskedPath = "/apt-masked-url";

export const addressOf = (url: string | Pick<URL, "href">): Address => {
  const { hash, host, pathname, protocol, search } = new URL(
    String(url),
    document.baseURI
  );
  return { hash, host, path: pathname, query: search, scheme: `${protocol}//` };
};
export const joinAddress = ({ hash, host, path, query, scheme }: Address) =>
  `${scheme}${host}${path}${query}${hash}`;

const replaced = (
  mask: MaskUrlFunction,
  address: Address,
  facts: PageFacts
): [Address, PageFacts] => {
  const answer = mask(
    { ...facts, path: undefined, url: joinAddress(address) },
    "track"
  );
  return answer.url
    ? [addressOf(answer.url), answer]
    : [{ ...address, path: answer.path || address.path }, answer];
};

/** Decide which addresses PX may report, and hide the private parts of them. */
export class Addresses {
  readonly #settings: Settings;
  constructor(settings: Settings) {
    this.#settings = settings;
  }
  #filter(address?: string) {
    const { hash, hostname, pathname, search } = window.location;
    const patterns = this.#settings.list("filterUrls");
    const target = address ?? hostname + pathname + search + hash;
    return patterns.length > 0 && this.#settings.matches(patterns, target)
      ? this.#settings.text("filterType")
      : undefined;
  }
  /** Whether nothing may be reported from this page. */
  isExcluded(address?: string) {
    const { hash, hostname, pathname, search } = window.location;
    const patterns = this.#settings.list("excludeUrls");
    const target = address ?? hostname + pathname + search + hash;
    return (
      this.#filter(address) === "exclude" ||
      (patterns.length > 0 && this.#settings.matches(patterns, target))
    );
  }
  query(search: string) {
    const names = this.#settings.list("namedParamFilter");
    if (names.length === 0 || isBlank(search)) {
      return search;
    }
    const parameters = new Map<string, string>();
    for (const part of search.replace(/^\?/u, "").split("&")) {
      const [name = "", value = "", ...rest] = part.split("=");
      if (rest.length === 0) {
        parameters.set(name, value);
      }
    }
    const filtered = [...parameters.keys()].filter(
      (name) => names.includes(name) || names.includes(parameterName(name))
    );
    for (const name of filtered) {
      if (this.#settings.text("nameParamFilterType") === "mask") {
        parameters.set(name, "apt-masked");
      } else {
        parameters.delete(name);
      }
    }
    return `?${queryOf(Object.fromEntries(parameters))}`;
  }
  #referrer(referrer: string, answer: PageFacts | undefined) {
    if (!referrer || this.isExcluded(referrer)) {
      return "";
    }
    const { hash, host, path, query, scheme } = addressOf(referrer);
    if (host === window.location.host) {
      return "";
    }
    if (this.#filter(referrer) !== "mask") {
      return `${scheme}${host}${path}${this.query(query)}${hash}`;
    }
    return answer ? (answer.referrer ?? "") : `${scheme}${host}${maskedPath}`;
  }
  /** Apply every filter to an address, its title and its referrer. */
  mask(
    address: Address,
    { referrer = "", title = "" }: PageFacts = {},
    source?: string
  ): PageAddress {
    const { mask } = this.#settings;
    let shown = address;
    let shownTitle = title;
    let answer: PageFacts | undefined;
    if (mask) {
      [shown, answer] = replaced(mask, address, { referrer, title });
      shownTitle = answer.title ?? "";
    } else if (this.#filter(source) === "mask") {
      shown = { ...address, hash: "", path: maskedPath, query: "" };
      shownTitle = "";
    } else {
      shown = { ...address, query: this.query(address.query) };
    }
    return {
      ...shown,
      referrer: this.#referrer(referrer, answer),
      title: this.#settings.is("trackPageTitles") ? shownTitle : "",
    };
  }
  /** The masked address of the current page. */
  current() {
    return joinAddress(this.mask(addressOf(window.location)));
  }
  /** Mask the `href` or `src` of an element and keep the way it was written. */
  attribute(value: string) {
    const { protocol } = new URL(value, document.baseURI);
    const { hash, host, path, query, scheme } = this.mask(
      addressOf(value),
      {},
      value
    );
    const shownPath = isEmail(path) ? "" : path;
    const rest = query + hash;
    if (value.startsWith("http")) {
      return `${scheme}${host}${shownPath}${rest}`;
    }
    if (value.startsWith("mailto:")) {
      return protocol + shownPath;
    }
    if (value.startsWith("#")) {
      return hash;
    }
    const isRelative = !value.startsWith("/") && shownPath.startsWith("/");
    return (isRelative ? shownPath.slice(1) : shownPath) + rest;
  }
}
