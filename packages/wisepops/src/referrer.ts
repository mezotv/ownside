import { cookieDomain } from "./providers.js";

const isReload = () => {
  const [entry] = performance.getEntriesByType("navigation");
  return (
    entry instanceof PerformanceNavigationTiming && entry.type === "reload"
  );
};
const hostOfAddress = (address: string) =>
  URL.canParse(address, location.href)
    ? new URL(address, location.href).hostname
    : "";

/**
 * Tell whether the visitor arrived from another site. A host that accepts no
 * domain cookie, such as localhost, never counts as an arrival.
 */
export const cameFromOutside = (referrer = document.referrer) => {
  if (isReload()) {
    return false;
  }
  if (!referrer) {
    return true;
  }
  const domain = cookieDomain();
  return domain !== undefined && !hostOfAddress(referrer).includes(domain);
};
/** Keep only the origin of an address. */
export const originOf = (address: string) =>
  URL.canParse(address) ? new URL(address).origin : "";
export const referrerHost = (address: string | null) =>
  address ? hostOfAddress(address) : null;
