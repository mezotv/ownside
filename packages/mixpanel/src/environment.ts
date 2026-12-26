import type { Fields } from "@ownside/core/values";

import { merge, present, shortId } from "./encoding.js";
import { libraryVersion } from "./options.js";

const previewParameter = "mp_preview_token";
const isPreviewPair = (pair: string) => {
  const [key = ""] = pair.split("=");
  return (
    new URLSearchParams(`${key}=`).keys().next().value === previewParameter
  );
};

/** Hide the token of a shared flag preview wherever an address is reported. */
export const redact = (address: string) => {
  try {
    return address.replaceAll(
      /\?[^#]*/gu,
      (query) =>
        `?${query
          .slice(1)
          .split("&")
          .map((pair) =>
            isPreviewPair(pair) ? `${pair.split("=")[0]}=REDACTED` : pair
          )
          .join("&")}`
    );
  } catch {
    return address;
  }
};
export const currentUrl = () => redact(location.href);
export const previewToken = () =>
  new URLSearchParams(location.search).get(previewParameter) ?? "";

/** Read a parameter from anywhere in an address, including its fragment. */
export const queryValue = (address: string, name: string) => {
  const raw = new RegExp(`[?&]${name}=(?<value>[^&#]*)`, "u").exec(
    address
  )?.[1];
  if (!raw) {
    return "";
  }
  try {
    return decodeURIComponent(raw).replaceAll("+", " ");
  } catch {
    return raw.replaceAll("+", " ");
  }
};

const campaignParameters = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
  "utm_source_platform",
  "utm_campaign_id",
  "utm_creative_format",
  "utm_marketing_tactic",
];
const clickParameters = [
  "dclid",
  "fbclid",
  "gclid",
  "ko_click_id",
  "li_fat_id",
  "msclkid",
  "sccid",
  "ttclid",
  "twclid",
  "wbraid",
];
const read = (names: string[]) =>
  present(
    Object.fromEntries(
      names.map((name) => [name, queryValue(document.URL, name)])
    )
  );
export const campaign = () => read(campaignParameters);
export const clickIds = () => read(clickParameters);
/** Every campaign parameter. Missing ones are null. */
export const completeCampaign = (): Fields => ({
  ...Object.fromEntries(campaignParameters.map((name) => [name, null])),
  ...campaign(),
});

const engines = [
  ["google", /^https?:\/\/.*google.[^/?]*/u],
  ["bing", /^https?:\/\/.*bing.com/u],
  ["yahoo", /^https?:\/\/.*yahoo.com/u],
  ["duckduckgo", /^https?:\/\/.*duckduckgo.com/u],
] as const;
export const searchDetails = (referrer: string): Fields => {
  const engine = engines.find(([, pattern]) => pattern.test(referrer))?.[0];
  if (!engine) {
    return {};
  }
  const keyword = queryValue(referrer, engine === "yahoo" ? "p" : "q");
  return keyword
    ? { $search_engine: engine, mp_keyword: keyword }
    : { $search_engine: engine };
};
export const referringDomain = (referrer: string) =>
  referrer.split("/")[2] ?? "";

const browsers: [
  name: string,
  matches: (agent: string, vendor: string) => boolean,
  version: RegExp,
][] = [
  [
    "Opera Mini",
    (agent) => agent.includes(" OPR/") && agent.includes("Mini"),
    /(?!)/u,
  ],
  [
    "Opera",
    (agent) => agent.includes(" OPR/"),
    /(?:Opera|OPR)\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "BlackBerry",
    (agent) => /BlackBerry|PlayBook|BB10/iu.test(agent),
    /BlackBerry (?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Internet Explorer Mobile",
    (agent) => /IEMobile|WPDesktop/u.test(agent),
    /rv:(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Samsung Internet",
    (agent) => agent.includes("SamsungBrowser/"),
    /SamsungBrowser\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Microsoft Edge",
    (agent) => /Edge|Edg\//u.test(agent),
    /Edge?\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  ["Facebook Mobile", (agent) => agent.includes("FBIOS"), /(?!)/u],
  [
    "Whale Browser",
    (agent) => agent.includes("Whale/"),
    /Whale\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Chrome",
    (agent) => agent.includes("Chrome"),
    /Chrome\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Chrome iOS",
    (agent) => agent.includes("CriOS"),
    /CriOS\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "UC Browser",
    (agent) => /UCWEB|UCBrowser/u.test(agent),
    /(?:UCBrowser|UCWEB)\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Firefox iOS",
    (agent) => agent.includes("FxiOS"),
    /FxiOS\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Mobile Safari",
    (agent, vendor) => vendor.includes("Apple") && agent.includes("Mobile"),
    /Version\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Safari",
    (_agent, vendor) => vendor.includes("Apple"),
    /Version\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Android Mobile",
    (agent) => agent.includes("Android"),
    /Android\s(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Konqueror",
    (agent) => agent.includes("Konqueror"),
    /Konqueror:(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Firefox",
    (agent) => agent.includes("Firefox"),
    /Firefox\/(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Internet Explorer",
    (agent) => /MSIE|Trident\//u.test(agent),
    /(?:rv:|MSIE )(?<version>\d+(?:\.\d+)?)/u,
  ],
  [
    "Mozilla",
    (agent) => agent.includes("Gecko"),
    /rv:(?<version>\d+(?:\.\d+)?)/u,
  ],
];
const browserEntry = (agent: string, vendor = "") =>
  browsers.find(([, matches]) => matches(agent, vendor));
export const browserName = (agent: string, vendor?: string | null) =>
  browserEntry(agent, vendor ?? "")?.[0] ?? "";
export const browserVersion = (agent: string, vendor?: string | null) => {
  const version = browserEntry(agent, vendor ?? "")?.[2].exec(agent)?.[1];
  return version === undefined ? null : Number(version);
};

const systems = [
  ["Windows Phone", /Windows.*Phone|Phone.*Windows|WPDesktop/iu],
  ["Windows", /Windows/iu],
  ["iOS", /iPhone|iPad|iPod/u],
  ["Android", /Android/u],
  ["BlackBerry", /BlackBerry|PlayBook|BB10/iu],
  ["Mac OS X", /Mac/iu],
  ["Linux", /Linux/u],
  ["Chrome OS", /CrOS/u],
] as const;
const devices = [
  ["Windows Phone", /Windows Phone|WPDesktop/iu],
  ["iPad", /iPad/u],
  ["iPod Touch", /iPod/u],
  ["iPhone", /iPhone/u],
  ["BlackBerry", /BlackBerry|PlayBook|BB10/iu],
  ["Android", /Android/u],
] as const;
const systemName = (agent: string) =>
  systems.find(([, pattern]) => pattern.test(agent))?.[0] ?? "";
export const deviceName = (agent: string) =>
  devices.find(([, pattern]) => pattern.test(agent))?.[0] ?? "";

/** What Mixpanel adds to every event. Empty texts are left out. */
export const eventProperties = (extra: Fields = {}): Fields => {
  const { userAgent, vendor } = navigator;
  const { referrer } = document;
  return merge(
    present({
      $browser: browserName(userAgent, vendor),
      $device: deviceName(userAgent),
      $os: systemName(userAgent),
      $referrer: redact(referrer),
      $referring_domain: referringDomain(referrer),
    }),
    {
      $browser_version: browserVersion(userAgent, vendor),
      $current_url: currentUrl(),
      $insert_id: shortId(),
      $lib_version: libraryVersion,
      $screen_height: screen.height,
      $screen_width: screen.width,
      mp_lib: "web",
      time: Date.now() / 1000,
    },
    present(extra)
  );
};
/** What Mixpanel adds to a profile. */
export const profileProperties = (): Fields => {
  const { userAgent, vendor } = navigator;
  return {
    ...present({
      $browser: browserName(userAgent, vendor),
      $os: systemName(userAgent),
    }),
    $browser_version: browserVersion(userAgent, vendor),
  };
};
export const pageProperties = () =>
  present({
    current_domain: location.hostname,
    current_page_title: document.title,
    current_url_path: location.pathname,
    current_url_protocol: location.protocol,
    current_url_search: redact(location.search),
  });

const crawlers = [
  "ahrefsbot",
  "ahrefssiteaudit",
  "amazonbot",
  "baiduspider",
  "bingbot",
  "bingpreview",
  "chrome-lighthouse",
  "facebookexternal",
  "petalbot",
  "pinterestbot",
  "pinterest.com/bot.html",
  "screaming frog",
  "yahoo! slurp",
  "yandex",
  "adsbot-google",
  "apis-google",
  "duplexweb-google",
  "feedfetcher-google",
  "google favicon",
  "google web preview",
  "google-read-aloud",
  "googlebot",
  "googleweblight",
  "mediapartners-google",
  "storebot-google",
];
export const isCrawler = (agent: string) => {
  const text = agent.toLowerCase();
  return crawlers.some((name) => text.includes(name));
};

interface TrackedNavigator extends Navigator {
  msDoNotTrack?: string;
}
interface TrackedWindow extends Window {
  doNotTrack?: string;
}
const refuses = (value: string | null | undefined) =>
  value === "1" || value === "yes";
export const doNotTrack = (
  nav: TrackedNavigator = navigator,
  host: TrackedWindow = window
) =>
  [nav.doNotTrack, nav.msDoNotTrack, host.doNotTrack].some((value) =>
    refuses(value)
  );
