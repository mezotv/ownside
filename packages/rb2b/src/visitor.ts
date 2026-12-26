import type { Store } from "./store.js";
import { day } from "./store.js";

/** The part of the browser that automated visitors reveal. */
interface AutomationHost {
  _phantom?: unknown;
  callPhantom?: unknown;
  phantom?: unknown;
}
// The general pattern below finds names that end with "bot", so they are not listed.
const agents =
  "ahrefssiteaudit apis-google beautifulsoup bingpreview chromedriver cypress deepscan discord facebookexternal geckodriver hubspot ia_archiver insomnia instagram mediapartners-google pinterest postman prerender python-requests scrapy sitebulb slurp telegram turnitin whatsapp".split(
    " "
  );
const automated =
  /bot\b|spider|crawler|scraper|fetcher|monitor|checker|validator|analyzer|automated|headless|phantom|selenium|webdriver|puppeteer|playwright/u;
export const isAutomated = () => {
  const host: AutomationHost & Window = window;
  const agent = navigator.userAgent.toLowerCase();
  return (
    !agent ||
    agents.some((name) => agent.includes(name)) ||
    automated.test(agent) ||
    navigator.webdriver ||
    screen.width === 0 ||
    screen.height === 0 ||
    Boolean(host.callPhantom || host._phantom || host.phantom)
  );
};

interface PrivacyNavigator extends Navigator {
  globalPrivacyControl?: boolean | string;
}
/** Whether the browser asks sites not to sell or share data. */
export const refusesSale = () => {
  const { globalPrivacyControl }: PrivacyNavigator = navigator;
  return globalPrivacyControl === true || globalPrivacyControl === "1";
};

const bare = (hostname: string) => hostname.replace(/^www\./u, "");
/** Remember the first external page that led here. */
export const saveReferrer = (store: Store) => {
  const { referrer } = document;
  if (!referrer || store.read("_reb2bref")) {
    return;
  }
  let external = !referrer.includes(location.hostname);
  try {
    external = bare(new URL(referrer).hostname) !== bare(location.hostname);
  } catch {
    // Compare the text of an address that the browser cannot parse.
  }
  if (external) {
    store.save("_reb2bref", referrer, { age: 30 * day, copy: true });
  }
};

const emailLink = /[?&#]ec_b2b=(?<digest>[\da-f]{32})(?:$|[&#])/iu;
/** RB2B adds the digest of the recipient's address to links in its emails. */
export const saveEmailDigest = (store: Store) => {
  const digest = emailLink.exec(location.href)?.groups?.digest;
  if (digest) {
    store.save("_reb2bec", digest, { age: 360 * day, copy: true, split: 4 });
  }
};

const characters =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export const identifiers = (store: Store) => {
  let visitor = store.read("_reb2buid");
  if (!visitor) {
    visitor = crypto.randomUUID();
    store.save("_reb2buid", visitor, { age: 360 * day, copy: true });
  }
  let session = store.read("_reb2bsessionID");
  if (!session) {
    session = Array.from({ length: 24 }, () =>
      characters.charAt(Math.floor(Math.random() * characters.length))
    ).join("");
    store.save("_reb2bsessionID", session, { age: 1800 });
  }
  return { session, visitor };
};

/** Copy HubSpot's visitor ID, so RB2B can connect the visit with a contact. */
export const saveHubSpotId = (store: Store) => {
  const known = store.read("hubspotutk");
  if (known && !store.readEncoded("_reb2butk")) {
    store.save("_reb2butk", known, { age: 365 * day, copy: true, split: 7 });
  }
};
