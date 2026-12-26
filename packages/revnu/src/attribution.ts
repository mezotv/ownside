import { cookieEntries } from "@ownside/core/cookies";
import { compact, isNumber, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { cleanClickId, cleanLabel, cleanUrl } from "./privacy.js";
import { day, forget, recall, remember } from "./state.js";
import { classifyTraffic } from "./traffic.js";

export const attributionKey = "revnu_attr";

export interface AttributionPolicy {
  days: number;
  /** Whether a later campaign replaces the first one. */
  lastTouch: boolean;
}

/** Cookies written by other tags are passed on as they are. */
const foreignCookie = (name: string) =>
  cleanClickId(cookieEntries().find(([key]) => key === name)?.[1]);

const readPage = (): Fields => {
  const params = new URLSearchParams(location.search);
  const first = (
    clean: typeof cleanLabel,
    ...names: string[]
  ): string | undefined => {
    for (const name of names) {
      const value = clean(params.get(name));
      if (value) {
        return value;
      }
    }
  };
  const traffic = classifyTraffic(params);
  return compact({
    adCampaignKey: first(
      cleanLabel,
      "revnu_campaign_id",
      "rv_campaign_id",
      "utm_id"
    ),
    adCreativeKey: first(cleanLabel, "revnu_ad_id", "rv_ad_id"),
    adGroupKey: first(cleanLabel, "revnu_ad_group_id", "rv_ad_group_id"),
    fbclid: first(cleanClickId, "fbclid", "rv_fbclid"),
    gbraid: first(cleanClickId, "gbraid"),
    gclid: first(cleanClickId, "gclid"),
    liFatId: first(cleanClickId, "li_fat_id", "li_fatid"),
    msclkid: first(cleanClickId, "msclkid"),
    rdtCid: first(cleanClickId, "rdt_cid"),
    ttclid: first(cleanClickId, "ttclid"),
    twclid: first(cleanClickId, "twclid"),
    utmCampaign: first(cleanLabel, "utm_campaign"),
    utmContent: first(cleanLabel, "utm_content"),
    utmMedium: first(cleanLabel, "utm_medium"),
    utmSource: first(cleanLabel, "utm_source"),
    utmTerm: first(cleanLabel, "utm_term"),
    wbraid: first(cleanClickId, "wbraid"),
    ...(traffic.trafficClass !== "direct" && traffic),
  });
};

export const isCurrent = ({ expiresAt }: Fields) =>
  isNumber(expiresAt) && expiresAt > Date.now();

const readStored = (): Fields => {
  const text = recall(attributionKey, "storage");
  if (!text) {
    return {};
  }
  const stored = parseFields(text);
  if (stored && isCurrent(stored)) {
    return stored;
  }
  forget(attributionKey);
  return {};
};

/** Read the campaign from the address and store it if the policy allows. */
export const captureAttribution = ({ days, lastTouch }: AttributionPolicy) => {
  const stored = readStored();
  const found = readPage();
  if (!Object.keys(found).length) {
    return { kept: stored, touch: {} };
  }
  const capturedAt = Date.now();
  const touch: Fields = compact({
    ...found,
    capturedAt,
    expiresAt: capturedAt + days * day * 1000,
    landingUrl: cleanUrl(location.href),
    rdtUuid: foreignCookie("_rdt_uuid"),
    ttp: foreignCookie("_ttp"),
  });
  if (stored.expiresAt && !lastTouch) {
    return { kept: stored, touch };
  }
  remember(attributionKey, JSON.stringify(touch), days * day);
  return { kept: touch, touch };
};

/** The form of an attribution that is sent and shown to the page. */
export const describeAttribution = ({
  capturedAt,
  expiresAt: _expiresAt,
  ...details
}: Fields): Fields =>
  compact({
    ...details,
    attributionCapturedAt: isNumber(capturedAt) ? capturedAt : undefined,
  });
