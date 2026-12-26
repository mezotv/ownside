/** HubSpot keeps accounts in regions, and names the region in its hosts. */
export const hostsOf = (region = "na1") => {
  const place = region === "na1" ? "" : `-${region}`;
  return {
    api: `https://api${place}.hubapi.com`,
    app: `https://app${place}.hubspot.com`,
    banner: `https://js${place}.hs-banner.com/v2`,
    calls: `https://cta${place || "-service-cms2"}.hubspot.com`,
    chat: `https://api${place}.hubspot.com`,
    collected: `https://forms${place}.hscollectedforms.net`,
    formScripts: `https://js${place}.hsforms.net`,
    forms: `https://forms${place}.hsforms.com`,
    sites: (portalId: string) => `https://${portalId}.hs-sites${place}.com`,
    tracking: `track${place}.hubspot.com`,
  };
};
export type Hosts = ReturnType<typeof hostsOf>;

/**
 * Whether a message comes from this page or from a page of HubSpot. Sites of other
 * accounts do not count, because anyone can publish there.
 */
export const isFromHubSpot = (
  { origin, source }: Pick<MessageEvent, "origin" | "source">,
  { app, calls, forms, sites }: Hosts,
  portalId: string
) => source === window || [app, calls, forms, sites(portalId)].includes(origin);
