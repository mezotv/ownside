import { isFields, isNumber, isText, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { campaignNames, clickName, parseUrl } from "./protocol.js";
import { readLasting, writeLasting } from "./store.js";

const key = "_dflt_attr";
const lifetime = 180 * 86_400_000;

interface Campaign {
  gclid?: string;
  utmParams: Record<string, string>;
}
interface Visit extends Campaign {
  capturedAt: number;
  landingUrl: string;
  referrer: string;
}
interface Attribution {
  externalReferrer: { capturedAt: number; value: string } | null;
  first: Visit | null;
  latest: Visit | null;
}

const campaignOf = (read: (name: string) => Value): Campaign => {
  const text = (name: string) => {
    const value = read(name);
    return isText(value) ? value.trim() : "";
  };
  const utmParams = Object.fromEntries(
    campaignNames
      .map((name) => [name, text(name)] as const)
      .filter(([, value]) => value)
  );
  const gclid = text(clickName);
  return gclid ? { gclid, utmParams } : { utmParams };
};
const hasCampaign = ({ gclid, utmParams }: Campaign) =>
  Boolean(gclid) || Object.keys(utmParams).length > 0;
/** The campaign in the address of the page. */
export const currentCampaign = () => {
  const query = new URLSearchParams(location.search);
  return campaignOf((name) => query.get(name));
};

const site = (hostname: string) =>
  hostname.toLowerCase().replace(/^www\./u, "");
const isExternal = (referrer: string) => {
  const url = parseUrl(referrer);
  return url !== null && site(url.hostname) !== site(location.hostname);
};
const isFresh = (value: Value): value is number =>
  isNumber(value) && Date.now() - value <= lifetime;

const parseVisit = (value: Value): Visit | null => {
  if (
    !isFields(value) ||
    !isFresh(value.capturedAt) ||
    !isText(value.landingUrl) ||
    !isText(value.referrer) ||
    !isFields(value.utmParams)
  ) {
    return null;
  }
  const { capturedAt, landingUrl, referrer } = value;
  const stored: Fields = { ...value.utmParams, [clickName]: value.gclid };
  return {
    ...campaignOf((name) => stored[name]),
    capturedAt,
    landingUrl,
    referrer,
  };
};
const readAttribution = (): Attribution => {
  const saved = parseFields(readLasting(key));
  const isKnown = saved?.version === 1;
  const external = isKnown ? saved.externalReferrer : null;
  return {
    externalReferrer:
      isFields(external) &&
      isFresh(external.capturedAt) &&
      isText(external.value) &&
      external.value
        ? { capturedAt: external.capturedAt, value: external.value }
        : null,
    first: isKnown ? parseVisit(saved.first) : null,
    latest: isKnown ? parseVisit(saved.latest) : null,
  };
};

export interface Origin extends Campaign {
  referrer: string;
}
export const forgetAttribution = () => {
  writeLasting(key, null);
};
/** Remember the first and latest campaign and the first site that led here. */
export const attributionKeeper = (isAllowed: () => boolean) => {
  const remember = () => {
    if (!isAllowed()) {
      return;
    }
    const saved = readAttribution();
    const campaign = currentCampaign();
    const { referrer } = document;
    const capturedAt = Date.now();
    if (hasCampaign(campaign)) {
      const landingUrl = location.href;
      saved.latest = { ...campaign, capturedAt, landingUrl, referrer };
      saved.first ??= saved.latest;
    }
    if (!saved.externalReferrer && isExternal(referrer)) {
      saved.externalReferrer = { capturedAt, value: referrer };
    }
    const isEmpty = !saved.first && !saved.latest && !saved.externalReferrer;
    writeLasting(
      key,
      isEmpty ? null : JSON.stringify({ ...saved, version: 1 })
    );
  };
  /** Combine the page's own campaign and referrer with the remembered ones. */
  const resolve = (campaign: Campaign, referrer: string): Origin => {
    const { externalReferrer, latest } = isAllowed()
      ? readAttribution()
      : { externalReferrer: null, latest: null };
    const chosen = hasCampaign(campaign)
      ? campaign
      : campaignOf((name) =>
          name === clickName ? latest?.gclid : latest?.utmParams[name]
        );
    if (isExternal(referrer)) {
      return { ...chosen, referrer };
    }
    return {
      ...chosen,
      referrer:
        latest && isExternal(latest.referrer)
          ? latest.referrer
          : (externalReferrer?.value ?? referrer),
    };
  };
  return {
    current() {
      remember();
      return resolve(currentCampaign(), document.referrer);
    },
    /** Add what is remembered to the address of a scheduler, unless it names a campaign. */
    decorate({ searchParams }: URL) {
      remember();
      const origin = resolve({ utmParams: {} }, "");
      if (!hasCampaign(campaignOf((name) => searchParams.get(name)))) {
        for (const [name, value] of Object.entries(origin.utmParams)) {
          searchParams.set(name, value);
        }
        if (origin.gclid) {
          searchParams.set(clickName, origin.gclid);
        }
      }
      if (isExternal(origin.referrer) && !searchParams.has("referrer")) {
        searchParams.set("referrer", origin.referrer);
      }
    },
    forget: forgetAttribution,
    remember,
  };
};
export type AttributionKeeper = ReturnType<typeof attributionKeeper>;
