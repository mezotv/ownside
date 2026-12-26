import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { version } from "./transport.js";

export interface ClaySettings {
  /** Hosts that may report visits, such as `example.com` or `*.example.com`. */
  allowedDomains?: string[];
  /** False stops all events. Clay sets this from the visitor's location. */
  countryAllowed?: boolean;
  features?: {
    clickTracking?: boolean;
    downloadTracking?: boolean;
    formTracking?: boolean;
  };
  integrations?: { ga?: { connections: AnalyticsConnection[] } };
  /**
   * Pages to leave out or to select. `*` matches any text. Rules that you pass apply
   * from the start, those of the account once they have loaded.
   */
  urlFilters?: { blacklist?: string[]; whitelist?: string[] };
}
export interface AnalyticsConnection {
  mappings: { attribute: string; dimension: string; fallback_value?: string }[];
  measurementId: string;
}
interface Outcome {
  failure?: string;
  settings?: Fields;
}

const isUsable = (settings: Fields) =>
  ["profileId", "apiEndpoint", "cdn", "namespace"].every(
    (name) => !settings[name] || isText(settings[name])
  ) &&
  (!settings.allowedDomains || Array.isArray(settings.allowedDomains));

/** Fetch the account's settings from Clay as JSON. */
export const fetchSettings = async (
  signal: AbortSignal,
  endpoint: string,
  siteId: string,
  failed: (error: Error, context: string) => void
): Promise<Outcome> => {
  let response: Response;
  try {
    response = await fetch(`${endpoint}/bp/${siteId}/settings`, {
      headers: {
        "Content-Type": "application/json",
        "x-tracking-script-version": version,
      },
      method: "GET",
      signal,
    });
  } catch {
    return { failure: "settings_blocked" };
  }
  if (!response.ok) {
    if (response.status >= 500) {
      failed(
        new Error(`settings endpoint returned HTTP ${response.status}`),
        "settings.contract"
      );
    }
    return { failure: "settings_http" };
  }
  try {
    const body: Value = await response.json();
    const data = isFields(body) ? body.data : undefined;
    const settings = isFields(data) ? data.settings : undefined;
    if (!isPresent(settings)) {
      return {};
    }
    if (isFields(settings) && isUsable(settings)) {
      return { settings };
    }
    failed(
      new Error(
        `[Radar] Invalid Runtime config received for ${siteId}: ${JSON.stringify(data)}`
      ),
      "settings.contract"
    );
  } catch {
    // The answer is not JSON.
  }
  return { failure: "settings_invalid" };
};

/** The page's own settings take precedence over the account's. */
export const mergeSettings = (account: Fields, own: Fields): Fields => ({
  ...account,
  ...own,
  features: { ...fieldsOf(account.features), ...fieldsOf(own.features) },
  integrations: {
    ...fieldsOf(account.integrations),
    ...fieldsOf(own.integrations),
  },
});

const texts = (value: Value) => listOf(value).filter(isText);
export const isDomainAllowed = ({ allowedDomains }: Fields) => {
  const domains = texts(allowedDomains);
  const { hostname } = location;
  return (
    domains.length === 0 ||
    domains.some((domain) =>
      domain.startsWith("*.")
        ? hostname === domain.slice(2) || hostname.endsWith(domain.slice(1))
        : hostname === domain
    )
  );
};
const matches = (address: string, patterns: string[]) =>
  patterns.some((pattern) => {
    if (!pattern.includes("*")) {
      return address.includes(pattern);
    }
    const source = pattern
      .split("*")
      .map((part) => part.replaceAll(/[$()+.?[\\\]^{|}]/gu, String.raw`\$&`))
      .join(".*");
    return new RegExp(`^${source}$`, "u").test(address);
  });
/** Whether the rules in these settings let a page be reported. */
export const isPageAllowed = (settings: Fields, url: string) => {
  const filters = fieldsOf(settings.urlFilters);
  const refused = texts(filters.blacklist);
  const selected = texts(filters.whitelist);
  const address = url
    .replace(/^https?:\/\//u, "")
    .replace(/^www\./u, "")
    .replace(/\/$/u, "");
  return (
    settings.countryAllowed !== false &&
    isDomainAllowed(settings) &&
    !matches(address, refused) &&
    (selected.length === 0 || matches(address, selected))
  );
};
