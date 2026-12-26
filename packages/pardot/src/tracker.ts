import { readCookie } from "@ownside/core/cookies";
import { request } from "@ownside/core/request";

import { findBanner, renderBanner } from "./banner.js";
import type { BannerChoice } from "./banner.js";
import { watchOlark } from "./chat.js";
import type { Identity } from "./chat.js";
import {
  buildAddress,
  cookieNames,
  deleteCookies,
  readParameter,
  storeCookie,
} from "./page.js";
import type { Fields } from "./page.js";
import { parseReply } from "./reply.js";
import { watchWistia } from "./video.js";

const defaultDays = 7;
const protocolVersion = 5;
export const defaultDomain = "pi.pardot.com";

export interface Host extends Window {
  pdt_form_view?: boolean;
  piAId?: string | number;
  piCId?: string | number;
  piHostname?: string;
  piPoints?: string | number;
}

export interface BannerRequest {
  choose: (choice: BannerChoice) => void;
  /** Banner HTML from the account. Treat it as untrusted. */
  html: string;
}

export interface TrackerHooks {
  /** Show the account's consent banner yourself. */
  onConsentBanner?: ((banner: BannerRequest) => void) | undefined;
}

export interface TrackerSettings {
  accountId: number;
  campaignId: number;
  domain: string;
  /** IDs for the Olark and Wistia reports, read when a reply enables them. */
  identity: () => Identity | undefined;
}

const editable = {
  piEmail: "pi_email",
  piPoints: "pi_points",
  piProfileId: "pi_profile_id",
  referrer: "referrer",
  title: "title",
  url: "url",
  utmCampaign: "utm_campaign",
  utmContent: "utm_content",
  utmMedium: "utm_medium",
  utmSource: "utm_source",
  utmTerm: "utm_term",
} as const;
export type TrackerField = keyof typeof editable;
type Value = string | number | boolean | null | undefined;

const isField = (name: string): name is TrackerField =>
  Object.hasOwn(editable, name);

const pageFields = (host: Host): Record<TrackerField, Value> => ({
  piEmail: readParameter("pi_email"),
  piPoints: host.piPoints ?? null,
  piProfileId: readParameter("pi_profile_id"),
  referrer: document.referrer || readParameter("referrer"),
  title: document.title,
  url: location.href,
  utmCampaign: readParameter("utm_campaign"),
  utmContent: readParameter("utm_content"),
  utmMedium: readParameter("utm_medium"),
  utmSource: readParameter("utm_source"),
  utmTerm: readParameter("utm_term") || readParameter("_kk"),
});

const adFields = () => ({
  creative: readParameter("creative"),
  device: readParameter("device"),
  gclid: readParameter("gclid"),
  keyword: readParameter("keyword"),
  matchtype: readParameter("matchtype"),
  network: readParameter("network"),
  pi_ad_id: readParameter("pi_ad_id"),
  pi_list_email: readParameter("pi_list_email"),
});

/** Tracks one account and campaign through the consent API. */
export class Tracker {
  readonly settings: TrackerSettings;
  readonly hooks: TrackerHooks;
  readonly signal: AbortSignal;
  readonly names: ReturnType<typeof cookieNames>;
  private readonly track: (work: Promise<void>) => void;
  private readonly host: Host = window;
  private readonly fields = pageFields(window);
  private readonly ads = adFields();
  // Pardot uses these codes until its first reply.
  private emailCodes: Fields = {
    pi_content: readParameter("pi_content"),
    pi_em: readParameter("pi_em"),
  };
  private readonly domains: string[] = [];
  private readonly started = new Set<"olark" | "wistia">();
  private bannerHtml: string | null | undefined = null;
  private cookieDays = defaultDays;
  constructor(
    settings: TrackerSettings,
    hooks: TrackerHooks,
    signal: AbortSignal,
    track: (work: Promise<void>) => void
  ) {
    this.settings = settings;
    this.hooks = hooks;
    this.signal = signal;
    this.track = track;
    this.names = cookieNames(settings.accountId);
  }
  get(name: string) {
    return isField(name) ? this.fields[name] : undefined;
  }
  set(name: string, value: Value) {
    if (isField(name)) {
      this.fields[name] = value;
    }
  }
  getCookieExpirationDays() {
    return this.cookieDays;
  }
  getDomain() {
    return this.settings.domain;
  }
  getOptInCookieName() {
    return this.names.optIn;
  }
  getVisitorId() {
    return readCookie(this.names.visitor) ?? null;
  }
  getConsentStatus() {
    const choice = readCookie(this.names.optIn);
    return choice ? choice === "true" : null;
  }
  setOptIn(choice: boolean) {
    if (!this.signal.aborted) {
      storeCookie(this.names.optIn, String(choice), this.cookieDays);
      if (!choice) {
        deleteCookies([this.names.visitor, this.names.hash]);
      }
    }
  }
  /** Send the page view, or repeat it to another tracking domain. */
  sendPageView(domain?: string | null, cookieOnly = false) {
    if (this.getConsentStatus() === false) {
      return;
    }
    const fields = {
      ...this.identityFields(),
      ...this.ads,
      ...this.emailCodes,
      conly: cookieOnly ? "true" : null,
      pi_form: this.host.pdt_form_view === true ? true : null,
      pi_opt_in: readCookie(this.names.optIn),
      ...this.editedFields(),
    };
    this.send(domain ?? this.settings.domain, fields, !cookieOnly);
  }
  revokeConsent() {
    if (this.signal.aborted) {
      return;
    }
    this.setOptIn(false);
    this.clearDomains(true);
  }
  clearTrackingCookies() {
    if (this.signal.aborted) {
      return;
    }
    this.forget();
    this.clearDomains(false);
  }
  /** Delete the cookies on this page without telling Pardot. */
  forget() {
    const { hash, optIn, visitor } = this.names;
    deleteCookies([optIn, visitor, hash]);
  }
  showConsentBanner() {
    if (this.signal.aborted) {
      return;
    }
    const banner = findBanner();
    if (banner) {
      banner.style.display = "block";
      return;
    }
    if (this.bannerHtml === null) {
      this.send(
        this.settings.domain,
        {
          account_id: this.settings.accountId,
          fetch_banner: "true",
          ver: protocolVersion,
          ...this.editedFields(),
        },
        true
      );
    } else if (this.bannerHtml) {
      this.openBanner(this.bannerHtml);
    }
  }
  hideConsentBanner(choice: BannerChoice) {
    const banner = findBanner();
    if (banner) {
      banner.style.display = "none";
    }
    if (choice === true) {
      this.setOptIn(true);
      this.sendPageView();
    } else if (choice === false) {
      this.revokeConsent();
    }
  }
  private openBanner(html: string) {
    const choose = (choice: BannerChoice) => this.hideConsentBanner(choice);
    if (this.hooks.onConsentBanner) {
      this.hooks.onConsentBanner({ choose, html });
      return;
    }
    const nodes = renderBanner(html, this.signal, choose);
    this.signal.addEventListener(
      "abort",
      () => {
        for (const node of nodes) {
          node.remove();
        }
      },
      { once: true }
    );
  }
  private identityFields() {
    return {
      account_id: this.settings.accountId,
      campaign_id: this.settings.campaignId,
      ver: protocolVersion,
      visitor_id: readCookie(this.names.visitor),
      visitor_id_sign: readCookie(this.names.hash),
    };
  }
  private editedFields() {
    return Object.fromEntries(
      Object.entries(this.fields).map(([name, value]) => [
        isField(name) ? editable[name] : name,
        value,
      ])
    );
  }
  private clearDomains(revoked: boolean) {
    const { domain } = this.settings;
    if (
      !this.domains.includes(domain.toLowerCase()) &&
      location.hostname !== domain
    ) {
      this.domains.push(domain);
    }
    for (const target of this.domains) {
      this.send(
        target,
        {
          ...this.identityFields(),
          clear: "true",
          conly: "true",
          pi_opt_in: "false",
          revoke_consent: revoked ? true : null,
        },
        false
      );
    }
  }
  private send(domain: string, fields: Fields, readsReply: boolean) {
    this.track(this.exchange(domain, fields, readsReply));
  }
  private async exchange(domain: string, fields: Fields, readsReply: boolean) {
    const { signal } = this;
    if (signal.aborted) {
      return;
    }
    const { status, text } = await request({
      credentials: true,
      method: "GET",
      signal,
      url: buildAddress(`https://${domain}/analytics`, fields),
    });
    if (readsReply && status === 200 && !signal.aborted) {
      this.receive(text);
    }
  }
  private receive(text: string) {
    const reply = parseReply(text);
    if (!reply) {
      return;
    }
    this.bannerHtml = reply.banner;
    this.cookieDays = reply.cookieDays;
    if (reply.showBanner) {
      this.showConsentBanner();
      return;
    }
    this.emailCodes = {};
    // The visitor opted out while this reply was on its way.
    if (this.getConsentStatus() === false) {
      return;
    }
    if (reply.optedIn === false) {
      this.setOptIn(false);
      return;
    }
    if (reply.optedIn === true) {
      this.setOptIn(true);
    }
    if (reply.visitor) {
      const { hash, id } = reply.visitor;
      storeCookie(this.names.visitor, id, this.cookieDays);
      storeCookie(this.names.hash, hash, this.cookieDays);
    }
    if (reply.domains.length) {
      this.domains.splice(0, Infinity, ...reply.domains);
    }
    for (const domain of this.domains) {
      this.sendPageView(domain, true);
    }
    this.startIntegrations(reply.olark, reply.wistia);
  }
  private startIntegrations(olark: boolean, wistia: boolean) {
    const identity = this.settings.identity();
    if (!identity) {
      return;
    }
    const isRefused = () => this.getConsentStatus() === false;
    const reporter = { ...identity, isRefused };
    if (olark && !this.started.has("olark")) {
      this.started.add("olark");
      watchOlark(
        reporter,
        this.host.piHostname ?? "go.pardot.com",
        this.signal
      );
    }
    if (wistia && !this.started.has("wistia")) {
      this.started.add("wistia");
      watchWistia(
        reporter,
        this.host.piHostname ?? defaultDomain,
        () => this.getVisitorId() ?? undefined,
        this.signal
      );
    }
  }
}
