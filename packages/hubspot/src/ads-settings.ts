import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export const adNetworks = [
  "FACEBOOK",
  "ADWORDS",
  "LINKEDIN",
  "TIKTOK",
  "BING",
  "CHATGPT",
  "REDDIT",
] as const;
export type AdNetwork = (typeof adNetworks)[number];
export interface AdPixel {
  /** Ask Meta, TikTok or Reddit for limited use of the data. */
  limitedDataUseEnabled: boolean;
  pixelId: string;
  /** The ID that Microsoft, OpenAI and TikTok expect. */
  pixelInitializer: string;
}
/** A form whose submission counts as a conversion. */
export interface AdConversion {
  conversionLabel?: string | null;
  eventCategory?: string;
  hubSpotFormId?: string;
  pixelId?: number | string;
  pixelInitializer?: string;
}
export type AdPixels = Partial<Record<AdNetwork, AdPixel[]>>;
export type AdConversions = Partial<Record<AdNetwork, AdConversion[]>>;

const isNetwork = (name: string): name is AdNetwork =>
  adNetworks.some((network) => network === name);
const hostOf = (value: string) =>
  value
    .toLowerCase()
    .replace(/\.$/u, "")
    .replace(/^www\./u, "");

/** The brand of a site. The most specific domain wins. */
const brandOf = (site: string, domains: Value) => {
  const host = hostOf(site);
  const matches = Object.entries(fieldsOf(domains))
    .map(([domain, brand]) => ({ brand, domain: hostOf(domain) }))
    .filter(
      ({ domain }) =>
        domain !== "" && (host === domain || host.endsWith(`.${domain}`))
    )
    .toSorted((left, right) => right.domain.length - left.domain.length);
  return matches[0]?.brand;
};
const belongsTo = (entry: Fields, brand: Value) => {
  const brands = listOf(entry.businessUnitIds);
  return (
    brands.length === 0 ||
    (isPresent(brand) && brands.some((id) => String(id) === String(brand)))
  );
};
const readPixel = (entry: Fields): AdPixel => ({
  limitedDataUseEnabled: Boolean(entry.limitedDataUseEnabled),
  pixelId: String(entry.pixelId),
  pixelInitializer: String(entry.pixelInitializer),
});
const readConversion = (entry: Fields): AdConversion => {
  const { conversionLabel, eventCategory, hubSpotFormId, pixelInitializer } =
    entry;
  return {
    conversionLabel: textOf(conversionLabel) ?? null,
    eventCategory: textOf(eventCategory) ?? "",
    hubSpotFormId: textOf(hubSpotFormId) ?? "",
    pixelId: String(entry.pixelId),
    pixelInitializer: String(pixelInitializer),
  };
};
const recordsIn = (value: Value) =>
  listOf(value).filter((entry) => isFields(entry));

/** Read the pixels of an account, and keep those of the brand of this site. */
export const readAds = (answer: Fields, site: string) => {
  const scoping = answer.brandScoping;
  const brand = isFields(scoping) ? brandOf(site, scoping.domains) : undefined;
  const isOurs = (entry: Fields) =>
    !isFields(scoping) || belongsTo(entry, brand);
  const pixels: AdPixels = {};
  const conversions: AdConversions = {};
  for (const [network, entries] of Object.entries(fieldsOf(answer.pixels))) {
    if (isNetwork(network)) {
      pixels[network] = recordsIn(entries).filter(isOurs).map(readPixel);
    }
  }
  for (const [network, entries] of Object.entries(
    fieldsOf(answer.enhancedConversionEventSettings)
  )) {
    if (isNetwork(network)) {
      const known = new Set(pixels[network]?.map(({ pixelId }) => pixelId));
      const dropped = new Set(
        recordsIn(fieldsOf(answer.pixels)[network])
          .map((entry) => String(entry.pixelId))
          .filter((id) => !known.has(id))
      );
      conversions[network] = recordsIn(entries)
        .filter((entry) => isOurs(entry) && !dropped.has(String(entry.pixelId)))
        .map(readConversion);
    }
  }
  return { conversions, pixels };
};
