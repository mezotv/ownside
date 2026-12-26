import { consentGate, pendingWork } from "@ownside/core/client";
import { readCookie } from "@ownside/core/cookies";

import {
  cookieNames,
  forgetAccount,
  readParameter,
  report,
  storeCookie,
} from "./page.js";
import { defaultDomain } from "./tracker.js";

export type TrackerValues = Record<
  string,
  string | number | boolean | null | undefined
>;
type Value = TrackerValues[string];

export interface ClassicSettings {
  accountId: number | string;
  campaignId?: number | string | null | undefined;
  hostname?: string | undefined;
  /** Sent as pi_include_in_activies, which is how Pardot spells it. */
  includeInActivities?: Value;
  points?: number | string | undefined;
  profileId?: number | string | undefined;
}

const cookieCall =
  /piSetCookie\(\s*["'](?<name>[\w-]+)["']\s*,\s*["'](?<value>[^"']*)["']\s*(?:,\s*(?<days>\d+)\s*)?\)/gu;
const followUp =
  /["'](?<url>(?:https?:)?\/\/[^"'\s]+\/analytics\?[^"'\s]*)["']/gu;
const optional = [
  "pi_ad_id",
  "creative",
  "matchtype",
  "keyword",
  "network",
  "device",
  "pi_profile_id",
  "pi_email",
  "pi_list_email",
  "utm_campaign",
  "utm_medium",
  "utm_source",
  "utm_content",
  "gclid",
  "pi_content",
  "pi_em",
] as const;

/** Reads the current settings for every request, because pages can change the globals. */
export class ClassicTracker {
  readonly gate: ReturnType<typeof consentGate>;
  private readonly settings: () => ClassicSettings;
  private readonly values: () => TrackerValues;
  private readonly work = pendingWork();
  private readonly accounts = new Set<number>();
  private refused = false;
  private signal = AbortSignal.abort();
  constructor(
    settings: () => ClassicSettings,
    values: () => TrackerValues,
    onStart: () => void
  ) {
    this.settings = settings;
    this.values = values;
    this.gate = consentGate((signal) => {
      this.signal = signal;
      onStart();
      this.watchLinks();
    });
  }
  private get account() {
    return Number(this.settings().accountId);
  }
  private get names() {
    return cookieNames(this.account);
  }
  private get endpoint() {
    const protocol = location.protocol === "https:" ? "https:" : "http:";
    const hostname = this.settings().hostname ?? defaultDomain;
    return `${protocol}//${hostname}/analytics`;
  }
  pageView(url = location.href) {
    if (!this.gate.active) {
      if (this.refused) {
        this.forget();
      }
      return;
    }
    this.accounts.add(this.account);
    const values = this.values();
    const { hash, optIn, visitor } = this.names;
    values.visitor_id = readCookie(visitor) ?? "";
    values.visitor_id_sign = readCookie(hash) ?? "";
    values.pi_opt_in = readCookie(optIn) ?? "";
    // Pardot still reports the choice itself when a banner sets notify_pi.
    const notifies = values.title !== undefined && values.notify_pi;
    if (values.pi_opt_in === "false" && !notifies) {
      return;
    }
    this.describePage(values, url);
    this.work.track(this.exchange({ ver: 3, ...values }));
  }
  consent(granted: boolean) {
    // The page can name its account after a denial, so a grant deletes once more.
    if (!granted || this.refused) {
      this.forget();
    }
    this.refused = !granted;
    this.gate.consent(granted);
  }
  /** Delete the cookies and the visitor values that the page can read. */
  private forget() {
    this.accounts.add(this.account);
    for (const accountId of this.accounts) {
      forgetAccount(accountId);
    }
    const values = this.values();
    for (const name of ["visitor_id", "visitor_id_sign", "pi_opt_in"]) {
      Reflect.deleteProperty(values, name);
    }
  }
  flush() {
    return this.work.settled();
  }
  private describePage(values: TrackerValues, url: string) {
    const { campaignId, includeInActivities, points, profileId, accountId } =
      this.settings();
    values.campaign_id =
      readParameter("pi_campaign_id") ?? (campaignId || null);
    values.account_id = accountId;
    values.title = document.title;
    values.url = url;
    values.referrer = document.referrer;
    if (points !== undefined) {
      values.pi_points = points;
    }
    if (includeInActivities !== undefined) {
      values.pi_include_in_activies = includeInActivities;
    }
    if (profileId !== undefined) {
      values.pi_profile_id = profileId;
    }
    for (const name of optional) {
      const value = readParameter(name);
      if (value !== null) {
        values[name] = value;
      }
    }
    const term = readParameter("utm_term") ?? readParameter("_kk");
    if (term !== null) {
      values.utm_term = term;
    }
  }
  private async exchange(values: TrackerValues) {
    const parameters = new URLSearchParams();
    for (const [name, value] of Object.entries(values)) {
      // Pardot sends missing values as the words null and undefined.
      parameters.set(name, String(value));
    }
    const text = await report(`${this.endpoint}?${parameters}`, this.signal);
    if (text && !this.signal.aborted) {
      this.receive(text);
    }
  }
  /** Apply the cookie changes that the reply script would make. Never run it. */
  private receive(text: string) {
    for (const { groups } of text.matchAll(cookieCall)) {
      const { days, name = "", value = "" } = groups ?? {};
      if (Object.values(this.names).includes(name)) {
        storeCookie(name, value, days === undefined ? days : Number(days));
      }
    }
    for (const { groups } of text.matchAll(followUp)) {
      const url = new URL(groups?.url ?? "", location.href);
      if (url.searchParams.get("conly") === "true") {
        report(url.href, this.signal);
      }
    }
  }
  private watchLinks() {
    const { signal } = this;
    for (const link of document.querySelectorAll(".pardotTrackClick")) {
      link.addEventListener(
        "click",
        (event) => {
          const href = link.getAttribute("href");
          if (href) {
            event.preventDefault();
            this.follow(href);
          }
        },
        { signal }
      );
    }
  }
  private async follow(href: string) {
    const { optIn, visitor } = this.names;
    const choice = readCookie(optIn);
    if (choice !== "false" && (choice || readCookie(visitor))) {
      const values = this.values();
      await this.exchange({
        ...values,
        piClickCallback: `analyticsCB${Date.now()}`,
        referrer: values.url,
        title: "",
        url: href,
      });
    }
    location.assign(href);
  }
}
