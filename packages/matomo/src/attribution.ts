import { isText, listOf, parseValue } from "@ownside/core/values";

import type { ConsentState } from "./consent-state.js";
import type { CookieJar } from "./cookie-jar.js";
import type { Settings } from "./settings.js";
import {
  encode,
  hostOf,
  matchesReferrer,
  readParameter,
  removeParameter,
  sameHost,
  cleanDomain,
} from "./url.js";
import { visitorParameter } from "./visitor.js";

export type AttributionInfo = [
  campaign: string,
  keyword: string,
  time: number,
  referrer: string,
];

const known = [
  "mtm_campaign",
  "matomo_campaign",
  "mtm_cpn",
  "pk_campaign",
  "piwik_campaign",
  "pk_cpn",
  "utm_campaign",
  "mtm_keyword",
  "matomo_kwd",
  "mtm_kwd",
  "pk_keyword",
  "piwik_kwd",
  "pk_kwd",
  "utm_term",
  "mtm_source",
  "pk_source",
  "utm_source",
  "mtm_medium",
  "pk_medium",
  "utm_medium",
  "mtm_content",
  "pk_content",
  "utm_content",
  "mtm_cid",
  "pk_cid",
  "utm_id",
  "mtm_clid",
  "mtm_group",
  "pk_group",
  "mtm_placement",
  "pk_placement",
];

/** Tell if an address asks Matomo to ignore where the visitor came from. */
export const ignoresReferrer = (url: string) =>
  readParameter(url, "ignore_referrer") === "1" ||
  readParameter(url, "ignore_referer") === "1";

const firstValue = (url: string, names: readonly string[]) => {
  for (const name of names) {
    const value = readParameter(url, name);
    if (value) {
      return value;
    }
  }
  return "";
};

/** Which campaign or website a visit belongs to. */
export class Attribution {
  readonly #consent: ConsentState;
  readonly #jar: CookieJar;
  readonly #settings: Settings;
  /** A campaign address that could not be stored yet. */
  #waiting = "";
  #lastCheck = 0;

  constructor(settings: Settings, jar: CookieJar, consent: ConsentState) {
    this.#settings = settings;
    this.#jar = jar;
    this.#consent = consent;
  }

  get #campaignsAllowed() {
    return (
      this.#settings.campaigns ||
      this.#consent.required ||
      this.#consent.confirmed
    );
  }

  get #campaignsVisible() {
    return !this.#consent.restricted || this.#campaignsAllowed;
  }

  get #referrerHidesCampaigns() {
    return matchesReferrer(
      this.#settings.referrer,
      this.#settings.ignoreCampaignReferrers
    );
  }

  /** Remove parameters that must not reach the server. */
  clean(url: string) {
    const removed = [
      visitorParameter,
      "ignore_referrer",
      "ignore_referer",
      ...this.#settings.excludedParameters,
    ];
    if (this.#referrerHidesCampaigns || !this.#campaignsAllowed) {
      removed.unshift(
        ...this.#settings.campaignNames,
        ...this.#settings.campaignKeywords,
        ...known
      );
    }
    let result = url;
    for (const name of removed) {
      result = removeParameter(result, name);
    }
    return this.#settings.discardHash ? result.replace(/#.*/u, "") : result;
  }

  #stored(): AttributionInfo {
    const [campaign, keyword, time, referrer] = listOf(
      parseValue(this.#jar.readOwn("ref"))
    );
    return [
      isText(campaign) ? campaign : "",
      isText(keyword) ? keyword : "",
      Number(time) || 0,
      isText(referrer) ? referrer : "",
    ];
  }

  /** What pages can read. Campaigns stay hidden until they are allowed. */
  info(): AttributionInfo {
    this.#consent.refresh();
    const stored = this.#stored();
    return this.#campaignsVisible ? stored : ["", "", stored[2], stored[3]];
  }

  #campaign(url: string) {
    const name = firstValue(url, this.#settings.campaignNames);
    const keyword = firstValue(url, this.#settings.campaignKeywords);
    return {
      found: Boolean(name || keyword || firstValue(url, known)),
      keyword,
      name,
    };
  }

  #ignoresSource(url: string) {
    return this.#settings.ignoreCampaignSources.includes(
      readParameter(url, "utm_source")
    );
  }

  #startsCampaign(url: string, hasCampaign: boolean) {
    return (
      !ignoresReferrer(url) &&
      !(this.#settings.firstReferrer && hasCampaign) &&
      !this.#referrerHidesCampaigns &&
      !this.#ignoresSource(url) &&
      this.#campaign(url).found
    );
  }

  #isOwnHost(host: string) {
    return this.#settings.domains.some((entry) =>
      sameHost(host, cleanDomain(entry.toLowerCase()))
    );
  }

  #isOutside(url: string) {
    const host = url && hostOf(url);
    return (
      host !== "" &&
      !this.#isOwnHost(host) &&
      !matchesReferrer(url, this.#settings.excludedReferrers)
    );
  }

  #shorten(url: string) {
    return this.clean(url.slice(0, this.#settings.referrerLength));
  }

  /** Read the campaign and referrer from the current address. */
  #update(url: string, stored: AttributionInfo): [AttributionInfo, boolean] {
    const { firstReferrer, referrer } = this.#settings;
    let [campaign, keyword, time, source] = stored;
    const current =
      !(firstReferrer && campaign) &&
      this.#campaignsAllowed &&
      !this.#referrerHidesCampaigns &&
      !this.#ignoresSource(url)
        ? this.#campaign(url)
        : { found: false, keyword: "", name: "" };
    const outside = this.#isOutside(referrer);
    if (outside && !(firstReferrer && this.#isOutside(source))) {
      source = referrer;
    }
    if (current.found) {
      ({ keyword, name: campaign } = current);
    } else if (outside && !firstReferrer) {
      campaign = "";
      keyword = "";
    }
    if (source || campaign) {
      time = Math.round(Date.now() / 1000);
      this.#jar.writeOwn(
        "ref",
        JSON.stringify([campaign, keyword, time, this.#shorten(source)]),
        this.#settings.referrerTimeout
      );
    }
    return [[campaign, keyword, time, source], current.found];
  }

  /** Update the attribution cookie and return the request parameters. */
  detect() {
    const inSession = Boolean(this.#jar.readOwn("ses"));
    const url = this.#settings.customUrl || this.#settings.href;
    const allowed = this.#campaignsAllowed;
    const { sessionTimeout } = this.#settings;
    if (sessionTimeout > 0 && Date.now() - this.#lastCheck > sessionTimeout) {
      this.#waiting = "";
    }
    this.#lastCheck = Date.now();
    const replays = this.#waiting !== "" && allowed;
    if (replays && this.#jar.disabled && this.#startsCampaign(url, true)) {
      this.#waiting = url;
    }
    const address = replays ? this.#waiting : url;
    let info = this.#stored();
    let found = false;
    if (!ignoresReferrer(address) && (!inSession || replays)) {
      [info, found] = this.#update(address, info);
    }
    this.#keepWaiting({ campaign: info[0], found, inSession, replays, url });
    return this.#parameters(info);
  }

  #keepWaiting(state: {
    campaign: string;
    found: boolean;
    inSession: boolean;
    replays: boolean;
    url: string;
  }) {
    const { disabled } = this.#jar;
    const { restricted } = this.#consent;
    if (state.replays) {
      if (!disabled) {
        this.#waiting = "";
      }
      return;
    }
    const blocked =
      !state.inSession &&
      !this.#campaignsAllowed &&
      restricted &&
      this.#startsCampaign(
        state.url,
        state.campaign !== "" || this.#waiting !== ""
      );
    const unstored =
      disabled && restricted && !this.#settings.campaigns && state.found;
    if (blocked || unstored) {
      this.#waiting = state.url;
    }
  }

  #parameters([campaign, keyword, time, source]: AttributionInfo) {
    let result = "";
    if (this.#campaignsVisible && campaign) {
      result += `&_rcn=${encode(campaign)}`;
    }
    if (this.#campaignsVisible && keyword) {
      result += `&_rck=${encode(keyword)}`;
    }
    result += `&_refts=${time}`;
    return source ? `${result}&_ref=${encode(this.#shorten(source))}` : result;
  }
}
