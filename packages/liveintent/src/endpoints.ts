import type { LiveConnectSetup } from "./types.js";

export const hubVersion = "v3.21.0";
export const pixelBase = "https://rp.liadm.com";
export const sideChannelUrl = "https://rpr.liadm.com";
export const syncUrl = "https://i.liadm.com/sync-container";
const idexBase = "https://idx.liadm.com/idex";
const nonIdBase = "https://idx.liadm.com/nonId";

const proxyAddress = (setup: LiveConnectSetup | undefined) => {
  if (setup?.type !== "first_party") {
    return;
  }
  const address = setup.baseUrl.trim();
  if (!/^https?:/u.test(address) || /[?#]/u.test(address)) {
    throw new TypeError("baseUrl needs an http(s) address without a query");
  }
  if (!URL.canParse(address)) {
    throw new TypeError("baseUrl is not a valid address");
  }
  return address.replace(/\/+$/u, "");
};

/** LiveIntent's addresses, or the site's own proxy for them. */
export const endpointsOf = (setup: LiveConnectSetup | undefined) => {
  const proxy = proxyAddress(setup);
  return {
    idex: proxy ? `${proxy}/idex` : idexBase,
    /** A proxy adds the visitor ID itself and does not relay partner pixels. */
    isProxy: proxy !== undefined,
    nonId: proxy ? `${proxy}/nonId` : nonIdBase,
    pixel: proxy ?? pixelBase,
  };
};
export type Endpoints = ReturnType<typeof endpointsOf>;
