import type { Fields } from "@ownside/core/values";
import { compact, isText } from "@ownside/core/values";

import type { Config } from "./config.js";
import type { ConsentTiers } from "./consent-tiers.js";
import type { createHub } from "./hub.js";
import type { Store } from "./store.js";
import { readRecord } from "./store.js";
import type { Topics } from "./topics.js";

const searchSites =
  "google bing yahoo duckduckgo baidu yandex aol ask excite lycos webcrawler infoseek dogpile altavista netscape hotbot looksmart gigablast teoma alltheweb search.com mamma metacrawler ixquick searchy searchalot searchengine searchenginez searchengineland searchenginewatch searchengineworld searchenginejournal searchengineguide searchengineforums".split(
    " "
  );
const socialSites =
  "facebook twitter linkedin instagram pinterest tiktok snapchat twitch reddit quora tumblr flickr discord whatsapp telegram weibo qq line".split(
    " "
  );
const shortSocialSites = new Set(["t.co", "x.com"]);
const videoSites =
  "youtube vimeo dailymotion bilibili youku tencent iqiyi peertube rutube metacafe veoh break vidyard wistia brightcove jwplayer kaltura sproutvideo".split(
    " "
  );
const shoppingSites =
  "amazon ebay walmart etsy shopify shop target bestbuy costco temu alibaba aliexpress".split(
    " "
  );
const crossNetworks = [
  "google performance max",
  "microsoft audience network",
  "facebook audience network",
];
const displayMedia =
  "display cpm banner interstitial expandable programmatic".split(" ");
const paid = /^(?:.*cp.*|ppc|retargeting|paid)$/u;
const email = /e[-_ ]?mail/iu;

interface Visit {
  facebookClick: boolean;
  googleClick: boolean;
  medium: string;
  /** The host of the referrer, or `self` or `direct`. */
  referrer: string;
  source: string;
}
const lettersOf = (text: string) => text.replaceAll(/[^a-z]/giu, "");
const camesFrom = (sites: readonly string[], { referrer }: Visit) =>
  referrer !== "self" &&
  referrer !== "direct" &&
  // The original joins the names into a pattern, so a dot stands for any character.
  sites.some((site) => new RegExp(site, "iu").test(referrer));
const camesFromSocial = (visit: Visit) =>
  camesFrom(socialSites, visit) || shortSocialSites.has(visit.referrer);

/** The first rule that a visit meets names its channel. */
const channels: [string | undefined, (visit: Visit) => boolean][] = [
  [
    undefined,
    ({ facebookClick, googleClick, medium, referrer, source }) =>
      !(medium || source || googleClick || facebookClick) &&
      referrer === "self",
  ],
  [
    "Direct",
    ({ medium, referrer, source }) =>
      !medium && (!source || source === "direct") && referrer === "direct",
  ],
  [
    "Cross-network",
    ({ medium, source }) =>
      lettersOf(medium).includes("crossnetwork") ||
      crossNetworks.some((network) => source.includes(network)),
  ],
  [
    "Paid Search",
    (visit) =>
      visit.googleClick ||
      lettersOf(visit.medium).includes("paidsearch") ||
      (paid.test(visit.medium) &&
        (searchSites.includes(visit.source) || camesFrom(searchSites, visit))),
  ],
  [
    "Paid Social",
    (visit) =>
      visit.facebookClick ||
      lettersOf(visit.medium).includes("paidsocial") ||
      (paid.test(visit.medium) &&
        (socialSites.includes(visit.source) || camesFromSocial(visit))),
  ],
  [
    "Paid Video",
    (visit) =>
      lettersOf(visit.medium).includes("paidvideo") ||
      (paid.test(visit.medium) &&
        (videoSites.includes(visit.source) || camesFrom(videoSites, visit))),
  ],
  [
    "Paid Shopping",
    (visit) =>
      lettersOf(visit.medium).includes("paidshopping") ||
      visit.medium === "shopping" ||
      (paid.test(visit.medium) &&
        (shoppingSites.includes(visit.source) ||
          camesFrom(shoppingSites, visit))),
  ],
  [
    "Display",
    ({ medium }) =>
      displayMedia.includes(medium) || lettersOf(medium).includes("display"),
  ],
  [
    "Paid Other",
    ({ medium }) =>
      lettersOf(medium).includes("paidother") || paid.test(medium),
  ],
  [
    "Organic Search",
    (visit) =>
      (lettersOf(visit.medium).includes("organic") &&
        searchSites.includes(visit.source)) ||
      (!visit.medium && camesFrom(searchSites, visit)),
  ],
  [
    "Organic Social",
    (visit) =>
      (!visit.medium && camesFromSocial(visit)) ||
      lettersOf(visit.medium).includes("social") ||
      (socialSites.includes(visit.source) && !paid.test(visit.medium)),
  ],
  [
    "Organic Video",
    (visit) =>
      lettersOf(visit.medium).includes("video") ||
      (!visit.medium && camesFrom(videoSites, visit)),
  ],
  [
    "Organic Shopping",
    (visit) =>
      lettersOf(visit.medium).includes("organicshopping") ||
      (!visit.medium && camesFrom(shoppingSites, visit)),
  ],
  [
    "Email",
    ({ medium, source }) =>
      email.test(medium) ||
      email.test(source) ||
      lettersOf(medium).includes("newsletter"),
  ],
  [
    "Affiliates",
    ({ medium }) =>
      lettersOf(medium).includes("affiliate") ||
      lettersOf(medium).includes("partner"),
  ],
  [
    "SMS",
    ({ medium, source }) =>
      lettersOf(source).includes("sms") || lettersOf(medium).includes("sms"),
  ],
  [
    "Push Notifications",
    ({ medium, source }) =>
      medium.endsWith("push") ||
      lettersOf(medium).includes("mobile") ||
      lettersOf(medium).includes("notification") ||
      lettersOf(source).includes("firebase"),
  ],
  [
    "Audio",
    ({ medium }) =>
      lettersOf(medium).includes("podcast") ||
      lettersOf(medium).includes("audio"),
  ],
  [
    "Referral",
    ({ medium, referrer }) =>
      lettersOf(medium).includes("referral") ||
      (referrer !== "" && referrer !== "self" && referrer !== "direct"),
  ],
  ["Other", ({ medium, source }) => Boolean(medium || source)],
];
const referrerOf = (referrer: string, host: string) => {
  if (!referrer) {
    return "direct";
  }
  const from = URL.parse(referrer)?.hostname ?? "";
  return from === host ? "self" : from.toLowerCase();
};
/** The parameters of an address, also those behind a question mark in its fragment. */
const parametersOf = ({ hash, search }: URL) => {
  const mark = hash.indexOf("?");
  const parameters = new URLSearchParams(
    mark === -1 ? "" : hash.slice(mark + 1)
  );
  for (const [key, value] of new URLSearchParams(search)) {
    parameters.set(key, value);
  }
  return parameters;
};
interface CampaignSettings {
  fullReferrer: boolean;
  noReferrer: boolean;
}
export const campaignOf = (
  address: URL,
  referrer: string,
  { fullReferrer, noReferrer }: CampaignSettings
): Fields => {
  const parameters = parametersOf(address);
  const utm = (key: string) => parameters.get(`utm_${key}`) ?? undefined;
  const from = referrerOf(referrer, address.hostname);
  const visit: Visit = {
    facebookClick: Boolean(parameters.get("fbclid")),
    googleClick: Boolean(parameters.get("gclid")),
    medium: utm("medium")?.toLowerCase() ?? "",
    referrer: from,
    source: utm("source")?.toLowerCase() ?? "",
  };
  const [channel] = channels.find(([, meets]) => meets(visit)) ?? [];
  const named = () => {
    if (noReferrer) {
      return;
    }
    if (referrer && fullReferrer) {
      return referrer;
    }
    if (from === "self") {
      return address.hostname;
    }
    return from === "direct" ? undefined : from;
  };
  const values: [string, string | undefined][] = [
    ["source", utm("source")],
    ["medium", utm("medium")],
    ["campaign", utm("campaign")],
    ["term", utm("term")],
    ["content", utm("content")],
    ["channel", channel],
    ["referrer", named()],
  ];
  return compact(Object.fromEntries(values));
};

interface CampaignOptions {
  config: Config;
  consent: ConsentTiers;
  hub: Pick<ReturnType<typeof createHub<Topics>>, "on">;
  store: Store;
}
/** Remember how a visit started and add it to every event of that visit. */
export const watchCampaign = ({
  config,
  consent,
  hub,
  store,
}: CampaignOptions) => {
  const place = { suffix: config.text("identityStorageSuffix") };
  const read = () => readRecord(store.read("utm", place));
  const capture = () => {
    if (!consent.allowsUtm()) {
      return;
    }
    const known = read();
    const found =
      Object.keys(known).length > 0
        ? known
        : campaignOf(new URL(location.href), document.referrer, {
            fullReferrer: config.flag("enableFullUtmReferrer"),
            noReferrer: config.flag("disableUtmReferrer"),
          });
    if (Object.keys(found).length > 0) {
      store.write("utm", JSON.stringify(found), place);
    }
  };
  const start = () => {
    if (consent.allowsUtm()) {
      capture();
    } else {
      store.clear("utm", place);
    }
  };
  start();
  const stops = [
    hub.on("eventCaptured", ({ tracked }) => {
      const stored = consent.allowsUtm() ? store.read("utm", place) : undefined;
      if (isText(stored)) {
        tracked.utm = readRecord(stored);
      }
    }),
    hub.on("sessionChanged", () => {
      store.clear("utm", place);
      capture();
    }),
    hub.on("consentChanged", ({ state }) => {
      if (state) {
        start();
      }
    }),
  ];
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
};
