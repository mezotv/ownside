import { isAutomated, isLocalPage } from "@ownside/core/page";

import type {
  AhrefsOptions,
  EventOptions,
  PageSnapshot,
  PropertyValue,
} from "./types.js";

export const version = "1.2.0";

interface Host extends Window {
  /** The vendor's own switch for tracking automated browsers. */
  __web_analytics?: boolean;
}

const campaignFields = new Set([
  "utm_source",
  "source",
  "ref",
  "utm_medium",
  "medium",
  "utm_campaign",
  "campaign",
  "utm_content",
  "content",
  "utm_term",
  "term",
  "gclid",
  "msclkid",
]);

const fieldName = (pair: string) => {
  const [name = ""] = pair.split("=", 1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/** Drop query parameters that do not describe a campaign. The fragment stays. */
export const campaignUrl = (address: string) => {
  const [beforeHash = "", ...fragments] = address.split("#");
  const [path = "", ...queries] = beforeHash.split("?");
  const query = queries
    .join("?")
    .split("&")
    .filter((pair) => campaignFields.has(fieldName(pair)))
    .join("&");
  const hash = fragments.length ? `#${fragments.join("#")}` : "";
  return `${path}${query && `?${query}`}${hash}`;
};

const textValues = (values: Record<string, PropertyValue | undefined>) =>
  Object.fromEntries(
    Object.entries(values)
      .filter(
        ([, value]) =>
          value === String(value) ||
          value === true ||
          value === false ||
          Number.isFinite(value)
      )
      .map(([name, value]) => [name, String(value)])
  );

/** The page address after applying the configured override. */
export const pageAddress = ({ pageLocation }: AhrefsOptions) => {
  const override = pageLocation?.();
  if (override) {
    const base = override.startsWith("/") ? location.origin : undefined;
    if (URL.canParse(override, base)) {
      return new URL(override, base);
    }
  }
  return location;
};

export const currentPage = (options: AhrefsOptions): PageSnapshot => {
  const { hostname, href, protocol } = pageAddress(options);
  return { hostname, href, protocol, title: document.title };
};

/** Build an event body, or return nothing when Ahrefs would ignore the page. */
export const buildEvent = (
  name: string,
  options: AhrefsOptions,
  { meta, props }: EventOptions = {},
  page = currentPage(options)
) => {
  const host: Host = window;
  if (isLocalPage(page)) {
    console.warn("Ignoring Event: localhost");
    return;
  }
  if (isAutomated(host) && !host.__web_analytics) {
    return;
  }
  if (options.key === undefined && options.domain === undefined) {
    console.warn("Ignoring Event: missing data-key");
    return;
  }
  const defaults = Object.entries(options.properties ?? {}).filter(
    ([key, value]) => key && value
  );
  const hasProperties = props !== undefined || defaults.length > 0;
  return JSON.stringify({
    d: options.domain,
    k: options.key,
    l: navigator.languages ?? navigator.language,
    m: meta && JSON.stringify(textValues(meta)),
    n: name,
    p: hasProperties
      ? JSON.stringify(
          textValues({ ...Object.fromEntries(defaults), ...props })
        )
      : undefined,
    r: document.referrer || null,
    sh: screen.height,
    sr: devicePixelRatio,
    sw: screen.width,
    t: page.title,
    tv: version,
    u: campaignUrl(page.href),
  });
};
