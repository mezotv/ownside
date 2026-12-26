import { readStorage } from "@ownside/core/storage";

import { listOf } from "./types.js";
import type { EventOptions, PirschOptions } from "./types.js";

const addressLimit = 1800;
const localHost = /^localhost|^127(?:\.\d{1,3}){3}$/iu;

const matchesPath = (patterns: readonly string[]) =>
  patterns.some((pattern) =>
    // oxlint-disable-next-line require-unicode-regexp -- Accounts write patterns that only the older syntax allows, such as `/my\-page`.
    new RegExp(pattern).test(location.pathname)
  );

/** An invalid pattern is reported and then ignored. */
const testPath = (patterns: readonly string[], fallback: boolean) => {
  if (!patterns.length) {
    return fallback;
  }
  try {
    return matchesPath(patterns);
  } catch (error) {
    console.error(error);
    return fallback;
  }
};

/** Decide once per page load whether Pirsch ignores this page. */
export const isIgnored = ({ dev, exclude, include }: PirschOptions) => {
  if (readStorage("localStorage", "disable_pirsch")) {
    return true;
  }
  const allowsLocal = dev !== undefined && dev !== false;
  if (
    !allowsLocal &&
    (localHost.test(location.hostname) || location.protocol === "file:")
  ) {
    console.info(
      "Pirsch is ignored on localhost. Set the dev option to enable it."
    );
    return true;
  }
  return !testPath(listOf(include), true) || testPath(listOf(exclude), false);
};

/** One dashboard that receives the page's hits and events. */
interface Target {
  /** Undefined when a domain has no code of its own. */
  code: string | undefined;
  hostname: string;
  pathPrefix: string;
  pathSuffix: string;
  titlePrefix: string;
  titleSuffix: string;
}

const pick = (values: PirschOptions["pathPrefix"], index: number) => {
  const list = listOf(values);
  return list[index] ?? list.at(-1) ?? "";
};

const affixes = (options: PirschOptions, index: number) => ({
  pathPrefix: pick(options.pathPrefix, index),
  pathSuffix: pick(options.pathSuffix, index),
  titlePrefix: pick(options.titlePrefix, index),
  titleSuffix: pick(options.titleSuffix, index),
});
const noAffixes = {
  pathPrefix: "",
  pathSuffix: "",
  titlePrefix: "",
  titleSuffix: "",
};

export const listTargets = (options: PirschOptions): Target[] => {
  const domains = listOf(options.domain);
  const { dev, identificationCode } = options;
  const rewrite = dev === true || dev === false ? "" : (dev ?? "");
  return [
    {
      ...(domains.length ? noAffixes : affixes(options, 0)),
      code: identificationCode,
      hostname: rewrite,
    },
    ...domains.map((domain, index) => {
      const [hostname = "", code] = domain.split(":");
      return { ...affixes(options, index), code, hostname };
    }),
  ];
};

/** Replace only the first match, which is the host in any normal address. */
const withHost = (address: string, hostname: string) =>
  hostname ? address.replace(location.hostname, () => hostname) : address;

const pageUrl = ({ hostname, pathPrefix, pathSuffix }: Target) => {
  const url = new URL(withHost(location.href, hostname));
  url.pathname = pathPrefix + url.pathname + pathSuffix;
  return url;
};

const describePage = (options: PirschOptions, target: Target) => {
  const url = pageUrl(target);
  if (options.disableQuery) {
    url.search = "";
  }
  if (options.stripAnchor && !options.extended) {
    url.hash = "";
  }
  return {
    referrer: options.disableReferrer
      ? ""
      : withHost(document.referrer, target.hostname),
    title: target.titlePrefix + document.title + target.titleSuffix,
    url: url.href.slice(0, addressLimit),
  };
};

const query = (fields: Record<string, string | number | undefined>) =>
  Object.entries(fields)
    .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`)
    .join("&");

export const hitQuery = (options: PirschOptions, target: Target) => {
  const { referrer, title, url } = describePage(options, target);
  const hidden = options.disableResolution;
  const tags = Object.entries(options.tags ?? {}).map(([name, value]) => [
    `tag_${encodeURIComponent(name)}`,
    value || "1",
  ]);
  return query({
    code: target.code,
    h: hidden ? "" : screen.height,
    nc: Date.now(),
    ref: referrer,
    t: title,
    url,
    w: hidden ? "" : screen.width,
    ...Object.fromEntries(tags),
  });
};

export const sessionQuery = (options: PirschOptions, target: Target) => {
  const url = pageUrl(target).href;
  // Session requests keep the fragment unless the query is removed.
  const address =
    options.disableQuery && url.includes("?") ? url.split("?", 1)[0] : url;
  return query({
    code: target.code,
    nc: Date.now(),
    url: address?.slice(0, addressLimit),
  });
};

export const eventBody = (
  options: PirschOptions,
  target: Target,
  name: string,
  { duration, meta = {}, non_interactive: passive = false }: EventOptions
) => {
  const { referrer, title, url } = describePage(options, target);
  const hidden = options.disableResolution;
  const tags = Object.entries(options.tags ?? {}).map(([tag, value]) => [
    tag,
    value || "1",
  ]);
  return JSON.stringify({
    event_duration: Number.isFinite(duration) ? duration : 0,
    event_meta: meta,
    event_name: name,
    identification_code: target.code,
    non_interactive: passive,
    // Pirsch encodes this field once more than the others.
    referrer: encodeURIComponent(referrer),
    screen_height: hidden ? 0 : screen.height,
    screen_width: hidden ? 0 : screen.width,
    tags: Object.fromEntries(tags),
    title,
    url,
  });
};
