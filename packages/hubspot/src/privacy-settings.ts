import {
  fieldsOf,
  isFields,
  isNumber,
  isPresent,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { plainMarkup } from "./privacy-markup.js";

/** How a banner treats visitors. The numbers are HubSpot's. */
export const policies = {
  byCategory: 4,
  noBanner: 0,
  noCookies: 1,
  notify: 2,
  optIn: 3,
  optOut: 5,
  optOutByCategory: 6,
} as const;
const policyNames = [
  "COOKIES_WITHOUT_BANNER",
  "NO_COOKIES",
  "NOTIFY",
  "OPT_IN",
  "COOKIES_BY_CATEGORY",
  "OPT_OUT",
  "OPT_OUT_BY_CATEGORY",
];

export interface BannerSection {
  description: string;
  label: string;
  toggleLabel: string;
}
export interface BannerModal {
  acceptAll: string;
  advertisement: BannerSection;
  analytics: BannerSection;
  declineAll: string;
  functionality: BannerSection;
  introduction: BannerSection;
  necessary: BannerSection;
  open: string;
  save: string;
}
export interface BannerSetting {
  accentColor: string | undefined;
  countries: string[];
  enabled: boolean;
  gpc: { enabled: boolean; text: string };
  id: Value;
  isWildcard: boolean;
  label: Value;
  path: string;
  policy: number;
  portalId: Value;
  position: number;
  regions: string[];
  showClose: boolean;
  text: {
    accept: string;
    decline: string;
    disclaimer: string;
    modal: BannerModal | undefined;
    notification: string;
  };
}

const markup = (value: Value) => {
  const text = textOf(value);
  return text ? plainMarkup(text) : "";
};
const section = (value: Value): BannerSection => {
  const { description, label, toggleLabel } = fieldsOf(value);
  return {
    description: markup(description),
    label: markup(label),
    toggleLabel: markup(toggleLabel),
  };
};
const modal = (value: Fields): BannerModal => {
  const categories = fieldsOf(value.categories);
  return {
    acceptAll: markup(value.acceptAllLabel),
    advertisement: section(categories.advertisement),
    analytics: section(categories.analytics),
    declineAll: markup(value.declineAllLabel),
    functionality: section(categories.functionality),
    introduction: section(value.introduction),
    necessary: section(categories.necessary),
    open: markup(value.cookieSettingsLabel),
    save: markup(value.saveSettingsLabel),
  };
};
export const positionOf = (value: Value) =>
  isNumber(value) && [0, 1, 2, 3, 4].includes(value) ? value : 0;

/** Read one banner of the settings that HubSpot publishes for an account. */
export const readSetting = (
  value: Value,
  isWildcard = false
): BannerSetting => {
  const raw = fieldsOf(value);
  const where = fieldsOf(raw.configuration);
  const policy = fieldsOf(raw.policy);
  const text = fieldsOf(policy.text);
  const look = fieldsOf(raw.legacyCustomization);
  const gpc = fieldsOf(raw.gpcSettings);
  const isEverywhere = Boolean(where.allUrlsAndLocations);
  return {
    accentColor: textOf(look.accentColor),
    countries: isEverywhere
      ? []
      : listOf(where.targetedCountries).filter(isText),
    enabled: Boolean(raw.enabled),
    gpc: { enabled: Boolean(gpc.enabled), text: markup(gpc.notificationText) },
    id: raw.id,
    isWildcard,
    label: raw.label,
    path: isEverywhere ? "" : (textOf(where.path) ?? ""),
    policy:
      isNumber(policy.type) && policyNames[policy.type]
        ? policy.type
        : policies.byCategory,
    portalId: raw.portalId,
    position: positionOf(look.position),
    regions: isEverywhere ? [] : listOf(where.targetedRegions).filter(isText),
    showClose: Boolean(look.showCloseButton),
    text: {
      accept: markup(text.acceptLabel),
      decline: markup(text.declineLabel),
      disclaimer: markup(text.disclaimer),
      modal: isFields(text.modalText) ? modal(text.modalText) : undefined,
      notification: markup(text.notification),
    },
  };
};

export interface VisitorPlace {
  country: string | undefined;
  region: string | undefined;
}
/** Read a location such as `US-MA`. */
export const readPlace = (value: string | undefined): VisitorPlace => {
  const [country, ...region] = (value ?? "").split("-");
  return {
    country: country || undefined,
    region: region.join("-") || undefined,
  };
};

/** More exact matches come first: host, then region, country and path. */
const rank = (
  setting: BannerSetting,
  path: string,
  { country, region }: VisitorPlace
) => {
  if (!path.startsWith(setting.path)) {
    return;
  }
  const inCountry = isPresent(country) && setting.countries.includes(country);
  const inRegion =
    isPresent(country) &&
    isPresent(region) &&
    setting.regions.includes(`${country}-${region}`);
  const isTargeted = setting.countries.length + setting.regions.length > 0;
  if (isTargeted && !inCountry && !inRegion) {
    return;
  }
  return [
    Number(!setting.isWildcard),
    Number(inRegion),
    Number(inCountry),
    setting.path.length + 1,
  ];
};
const isHigher = (left: number[], right: number[]) => {
  const difference = left
    .map((value, index) => value - (right[index] ?? 0))
    .find((value) => value !== 0);
  return (difference ?? 0) > 0;
};

/** Find the banner for this page and visitor. */
export const matchSetting = (
  settings: BannerSetting[],
  path: string,
  place: VisitorPlace
) => {
  let best: { ranking: number[]; setting: BannerSetting } | undefined;
  for (const setting of settings) {
    const ranking = setting.enabled ? rank(setting, path, place) : undefined;
    if (ranking && (!best || isHigher(ranking, best.ranking))) {
      best = { ranking, setting };
    }
  }
  return best?.setting;
};

const unused = "not used";
/** The older description that `addPrivacySettingsListener` hands out. */
export const describeSetting = (setting: BannerSetting) => ({
  accentColor: setting.accentColor,
  acceptWording: unused,
  active: setting.enabled,
  bannerType: unused,
  cancelWording: unused,
  cookiesByCategory: {},
  disclaimerWording: unused,
  hideDecline:
    setting.policy === policies.noBanner || setting.policy === policies.notify,
  id: setting.id,
  label: setting.label,
  mode: setting.policy === policies.noCookies ? "NO_COOKIES" : "OPT_IN",
  policyWording: unused,
  portalId: setting.portalId,
  privacyDefault: false,
  testing: false,
});
export type PrivacySettings = ReturnType<typeof describeSetting>;
export const policyName = (setting: BannerSetting) =>
  policyNames[setting.policy] ?? "";
