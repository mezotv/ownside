import { fieldsOf } from "./values.js";
import type { Fields } from "./values.js";

const hostOf = (address: string) =>
  URL.canParse(address) ? new URL(address).host : "";

export const readReferrer = () => document.referrer || "$direct";
export const referringDomain = hostOf;

export const pageDetails = () => {
  const { href, pathname, search } = location;
  const canonical =
    document.querySelector("link[rel='canonical']")?.getAttribute("href") ?? "";
  let path = pathname;
  let address = href;
  if (URL.canParse(canonical)) {
    const target = new URL(canonical);
    address = target.search ? canonical : canonical + search;
    path = target.pathname;
  }
  const plain = URL.canParse(address) ? new URL(address) : undefined;
  const referrer = readReferrer();
  return {
    path,
    referrer,
    referring_domain: hostOf(referrer),
    search,
    tab_url: href,
    title: document.title,
    url: plain ? plain.origin + plain.pathname + plain.search : address,
  };
};

export interface InitialReferrer {
  domain: string;
  referrer: string;
}
const initialFields = ({ domain, referrer }: InitialReferrer) => ({
  initial_referrer: referrer,
  initial_referring_domain: domain,
});

/** Page details for the event context. A page call can replace each of them. */
export const contextPage = (given: Fields, initial: InitialReferrer): Fields =>
  Object.fromEntries(
    Object.entries({ ...pageDetails(), ...initialFields(initial) }).map(
      ([key, value]) => [key, given[key] || value]
    )
  );

/** Fill in the page details that a page call leaves out. */
export const pageProperties = (
  properties: Fields,
  options: Fields,
  initial: InitialReferrer
): Fields => {
  const chosen = contextPage(fieldsOf(options.page), initial);
  const filled = { ...properties };
  for (const [key, value] of Object.entries(chosen)) {
    if (filled[key] === undefined) {
      filled[key] = value;
    }
  }
  return filled;
};

export const readCampaign = (): Fields => {
  const campaign: Fields = {};
  for (const [key, value] of new URL(location.href).searchParams) {
    if (key.startsWith("utm_")) {
      const name = key.slice(4);
      campaign[name === "campaign" ? "name" : name] = value;
    }
  }
  return campaign;
};

export const readScreen = () => ({
  density: window.devicePixelRatio,
  height: screen.height,
  innerHeight: window.innerHeight,
  innerWidth: window.innerWidth,
  width: screen.width,
});
export const readTimezone = () =>
  /[A-Z]+[+-]\d+/u.exec(String(new Date()))?.[0] ?? "NA";

interface BraveNavigator extends Navigator {
  brave?: object;
}
export const readUserAgent = () => {
  const { userAgent } = navigator;
  const host: BraveNavigator = navigator;
  const chrome = /chrome\/(?<release>[\w.]+)/iu.exec(userAgent)?.groups;
  return host.brave && "isBrave" in host.brave && chrome
    ? `${userAgent} Brave/${chrome.release}`
    : userAgent;
};
