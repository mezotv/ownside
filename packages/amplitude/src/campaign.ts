import { queryParameters } from "./environment.js";

const parameters = [
  "utm_campaign",
  "utm_content",
  "utm_id",
  "utm_medium",
  "utm_source",
  "utm_term",
  "dclid",
  "gbraid",
  "gclid",
  "fbclid",
  "ko_click_id",
  "li_fat_id",
  "msclkid",
  "rdt_cid",
  "ttclid",
  "twclid",
  "wbraid",
];
export const campaignNames = [...parameters, "referrer", "referring_domain"];
// Amplitude compares cookies member by member, so keep the order of its own.
const storedOrder = [
  ...parameters.filter((name) => name.startsWith("utm_")),
  "referrer",
  "referring_domain",
  ...parameters.filter((name) => !name.startsWith("utm_")),
];
export type Campaign = Record<string, string | undefined>;

/** Where this visit came from. Only parameters that are present. */
export const readCampaign = (): Campaign => {
  const query = queryParameters();
  const { referrer } = document;
  const found = new Map([
    ...query,
    ["referrer", referrer],
    ["referring_domain", referrer.split("/")[2] ?? ""],
  ]);
  return Object.fromEntries(
    storedOrder.flatMap((name) => {
      const value = found.get(name);
      return value ? [[name, value]] : [];
    })
  );
};
