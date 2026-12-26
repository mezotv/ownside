import { isFlag, parseFields } from "@ownside/core/values";

/** Switches that the Rybbit dashboard controls. An option with the same name wins. */
export interface SiteSettings {
  /** Report the first page. Defaults to true. */
  autoTrackPageview: boolean;
  /** Evaluate feature flags. Defaults to false. */
  featureFlags: boolean;
  /** Report clicks on buttons with their label. Defaults to false. */
  trackButtonClicks: boolean;
  /** Report copied text. Needs `captureScope`. Defaults to false. */
  trackCopy: boolean;
  /** Report uncaught errors from the site's own scripts. Defaults to false. */
  trackErrors: boolean;
  /** Report changed fields and submitted forms, without values. Needs `captureScope`. Defaults to false. */
  trackFormInteractions: boolean;
  /** Report clicks on links to other hosts. Defaults to true. */
  trackOutbound: boolean;
  /** Include the query in page addresses. Defaults to true. */
  trackQuery: boolean;
  /** Report client-side navigation. Defaults to true. */
  trackSpa: boolean;
  /** Include the fragment in paths. Defaults to false. */
  trackUrlFragments: boolean;
  /** Report Web Vitals once for each page load. Defaults to false. */
  webVitals: boolean;
}

type Name = keyof SiteSettings;
const defaults: SiteSettings = {
  autoTrackPageview: true,
  featureFlags: false,
  trackButtonClicks: false,
  trackCopy: false,
  trackErrors: false,
  trackFormInteractions: false,
  trackOutbound: true,
  trackQuery: true,
  trackSpa: true,
  trackUrlFragments: false,
  webVitals: false,
};
/** The names that Rybbit's API uses for settings that are called differently here. */
const remoteNames: Partial<Record<Name, string>> = {
  autoTrackPageview: "trackInitialPageView",
  featureFlags: "featureFlagsEnabled",
  trackQuery: "trackUrlParams",
  trackSpa: "trackSpaNavigation",
};

const fetchFields = async (address: string, signal: AbortSignal) => {
  try {
    const response = await fetch(address, {
      credentials: "omit",
      method: "GET",
      signal,
    });
    return response.ok ? parseFields(await response.text()) : undefined;
  } catch {
    // Rybbit falls back to its defaults when the settings are unavailable.
  }
};

/** Combine the defaults, the dashboard's settings and the options, in that order. */
export const loadSettings = async (
  address: string | undefined,
  options: Partial<SiteSettings>,
  signal: AbortSignal
) => {
  const remote = address ? await fetchFields(address, signal) : undefined;
  const settings = { ...defaults };
  // SAFETY: The defaults list every setting and nothing else.
  for (const name of Object.keys(defaults) as Name[]) {
    const value = options[name] ?? remote?.[remoteNames[name] ?? name];
    if (isFlag(value)) {
      settings[name] = value;
    }
  }
  return settings;
};
