import { compact, fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { anonymizeTokens } from "./anonymize.js";
import type { Engine } from "./engine.js";
import { longestName, shorten } from "./limits.js";

/** Match a name also when some of its letters are percent-encoded, once or more. */
const spelled = (name: string) =>
  [...name]
    .map((letter) => {
      const codes = [letter.toLowerCase(), letter.toUpperCase()].map(
        (form) => `%(?:25)*${(form.codePointAt(0) ?? 0).toString(16)}`
      );
      return `(?:${letter}|${codes.join("|")})`;
    })
    .join("");

const secrets = ["id_token", "access_token", "refresh_token", "auth_token"].map(
  (name) =>
    new RegExp(`(?<name>${spelled(name)})(?<sign>=|%3D).*?(?=%26|&|$)`, "giu")
);
const redacted = "heap_redacted";

/** Remove sign-in tokens from a query or a fragment. */
export const scrub = (text: string, isStrict: boolean) => {
  let result = text;
  for (const secret of secrets) {
    result = result.replaceAll(secret, `$<name>$<sign>${redacted}`);
  }
  return isStrict ? anonymizeTokens(result) : result;
};

type Address = Pick<URL, "hash" | "hostname" | "pathname" | "search">;
const describe = (address: Address, isStrict: boolean): Fields => ({
  domain: address.hostname,
  hash: scrub(address.hash, isStrict),
  path: address.pathname,
  query: scrub(address.search, isStrict),
});
export const pageAddress = ({ contentsquare }: Engine) =>
  describe(location, contentsquare.isHost);
/** Describe an address that the page passed. */
export const addressOf = (url: string, { contentsquare, logger }: Engine) => {
  if (!URL.canParse(url, location.origin)) {
    logger.warn(`Error parsing URL ${url}`);
    return;
  }
  return describe(new URL(url, location.origin), contentsquare.isHost);
};

const parameter = (name: string, query: string) => {
  const found = new RegExp(`[?&]${name}=(?<value>[^&#]*)`, "u").exec(query);
  try {
    return decodeURIComponent(
      (found?.groups?.value ?? "").replaceAll("+", " ")
    );
  } catch {
    return "";
  }
};
/** The campaign in a query. The query of the page is the default. */
export const campaign = (query: Value): Fields => {
  const source = String(query || location.search);
  return {
    campaign: parameter("utm_campaign", source),
    content: parameter("utm_content", source),
    medium: parameter("utm_medium", source),
    source: parameter("utm_source", source),
    term: parameter("utm_term", source),
  };
};

export const hostOf = (url: string) =>
  /^(?:(?:https?|ftp):)\/*(?:[^@]+@)?(?<host>[^:/#]+)/u.exec(url)?.groups
    ?.host ?? url;
export const referrer = (replacement: string | undefined) =>
  (replacement || document.referrer).replace(/#.*/u, "");
/** The words that a visitor searched for, when the search engine reveals them. */
export const searchKeyword = (url: string) => {
  const host = hostOf(url);
  const query = url.slice(url.indexOf("?"));
  if (/google.[^/?]*$|bing.com$/u.test(host)) {
    return parameter("q", query);
  }
  return /yahoo.com$/u.test(host) ? parameter("p", query) : "";
};

export const pathOf = (url: string) =>
  URL.canParse(url, location.href)
    ? new URL(url, location.href).pathname
    : undefined;
/** The path of the page before this one, when it belongs to the same host. */
export const previousPage = () => {
  const { referrer: url } = document;
  return url && hostOf(url) === location.hostname ? pathOf(url) : undefined;
};

const hiddenTitles = ["data-heap-redact-text", "data-cs-mask"]
  .map((name) => `head title[${name}]`)
  .join(", ");
export const isTitleHidden = () =>
  Boolean(document.querySelector(hiddenTitles));
export const pageTitle = () =>
  isTitleHidden() ? "****" : shorten(document.title, longestName);
export const windowSize = (extra?: Value): Fields => ({
  screen_height: window.innerHeight || 0,
  screen_width: window.innerWidth || 0,
  ...fieldsOf(extra),
});

export const device = ({ hints }: Engine): Fields =>
  compact({ uach: hints, user_agent: navigator.userAgent });
export const sdkVersion = ({ settings }: Engine) => {
  const { isExperimentalVersion, version } = settings.sdk ?? {};
  if (version === undefined) {
    return "Unknown version (v5)";
  }
  return isExperimentalVersion ? `${version} (v5 experiment)` : version;
};
export const libraryDomain = ({ settings }: Engine) => {
  const { domain } = settings.sdk ?? {};
  return domain === undefined ? "Unknown" : hostOf(domain);
};
export const library = (engine: Engine): Fields => ({
  name: "web",
  platform: "web",
  properties: { library_domain: libraryDomain(engine) },
  version: sdkVersion(engine),
});
