import {
  fillHiddenFields,
  observeFormButtons,
  observeLinks,
} from "./clicks.js";
import {
  cookieDomain,
  optOutCookie,
  readPair,
  storePair,
  visitorCookie,
  visitorToken,
} from "./cookies.js";
import type { Visitor } from "./cookies.js";
import { experienceId } from "./experience.js";
import type { VisitorService } from "./experience.js";
import { needsRenewal, renewCookie } from "./landing.js";
import { defaults, mergeOptions } from "./options.js";
import type { LinkClick, MunchkinOptions, PageVisit } from "./options.js";
import { decode, encodeFields, queryPairs } from "./text.js";
import type { Fields } from "./text.js";

export interface MunchkinHost extends Window {
  /** Set by Marketo Forms while it owns form submission. */
  Mkto?: { formSubmit?: unknown };
  Visitor?: VisitorService;
  mktoLinkTarget?: string;
}

type EventType = "clickLink" | "visitWebPage";
const version = "165";
const trackingHost = /\w{3}-\w{3}-\w{3}\.mktoresp\.com/iu;
const crawlers = ["AdsBot", "Wget", "msnbot"];

const isCrawler = () => {
  const agent = navigator.userAgent;
  return (
    crawlers.some((name) => agent.includes(name)) ||
    (agent.includes("Mozilla") &&
      (agent.includes("slurp") || agent.includes("bot")))
  );
};

/** Find the personalized link token in this URL, the referrer, or a redirect wrapped by it. */
const linkToken = (page: Map<string, string>) => {
  const direct = page.get("mkt_tok");
  if (direct !== undefined || !document.referrer) {
    return direct;
  }
  const referrer = queryPairs(document.referrer);
  const referred = referrer.get("mkt_tok");
  if (
    referred !== undefined ||
    !referrer.has("enid") ||
    !referrer.has("type")
  ) {
    return referred;
  }
  let token: string | undefined;
  for (const [name, value] of referrer) {
    if (name !== "enid" && name !== "type" && value.includes("mkt_tok")) {
      token = queryPairs(value).get("mkt_tok") ?? token;
    }
  }
  return token;
};

export class Tracker {
  readonly host: MunchkinHost;
  readonly pending = new Set<Promise<void>>();
  options: MunchkinOptions = defaults;
  controller = new AbortController();
  queue: (() => void)[] = [];
  account = "";
  prefix = "";
  visitor: Visitor | undefined;
  ecid: string | undefined;
  linkTarget = "";
  started = false;
  constructor(host: MunchkinHost) {
    this.host = host;
  }
  get domain() {
    return cookieDomain(
      location.hostname,
      this.options.domainLevel,
      this.options.domainSelectorV2 === true
    );
  }
  get scope() {
    return { domain: this.domain, secure: this.options.httpsOnly === true };
  }
  /** Attach page listeners. A later init reuses them. */
  watch() {
    const { signal } = this.controller;
    const stop = observeLinks(
      () => this.options.replayDetectLimit ?? 0,
      (href) => {
        this.post("clickLink", [["_mchHr", decode(href)]]);
        this.linkTarget = href;
        this.host.mktoLinkTarget = href;
      }
    );
    signal.addEventListener("abort", stop, { once: true });
    // Mail and phone links fire beforeunload without leaving the page.
    this.host.addEventListener(
      "beforeunload",
      () => {
        const target = this.linkTarget.toLowerCase();
        if (target.startsWith("mailto:") || target.startsWith("tel:")) {
          this.linkTarget = "";
          delete this.host.mktoLinkTarget;
        } else {
          stop();
        }
      },
      { signal }
    );
    if (document.readyState === "complete") {
      this.fillForms();
    } else {
      document.addEventListener("DOMContentLoaded", () => this.fillForms(), {
        once: true,
        signal,
      });
    }
  }
  fillForms() {
    fillHiddenFields(
      this.visitor ? `id:${this.visitor.id}&token:${this.visitor.token}` : ""
    );
  }
  init(munchkinId: string, options: MunchkinOptions = {}) {
    if (!munchkinId || !navigator.cookieEnabled) {
      return;
    }
    this.account = String(munchkinId).toUpperCase();
    this.prefix = `${location.protocol}//${this.account}.mktoresp.com/`;
    this.options = mergeOptions(this.options, options);
    const page = queryPairs(location.href);
    const token =
      page.get("mkt_tok") ?? this.options.mkt_tok ?? linkToken(page);
    if (token !== undefined) {
      this.options = { ...this.options, mkt_tok: token };
    }
    if (
      page.get("lpview") === "preview" &&
      location.pathname.endsWith("/lpeditor/preview")
    ) {
      return;
    }
    const choice = page.get("marketo_opt_out");
    if (
      choice === "true" ||
      (choice === undefined && readPair(optOutCookie).id !== undefined)
    ) {
      this.optOut(true);
      return;
    }
    if (choice === "false") {
      this.optOut(false);
    }
    const forced = this.options._itpMitigationForAll === true;
    if (needsRenewal(forced)) {
      this.renew(forced);
    } else {
      this.start();
    }
  }
  async renew(forced: boolean) {
    const { signal } = this.controller;
    await renewCookie(this.account, this.domain, forced, signal);
    if (!signal.aborted) {
      this.start();
    }
  }
  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    const { options } = this;
    this.createCookie(Boolean(options.mkt_tok));
    for (const run of this.queue.splice(0)) {
      run();
    }
    this.ecid =
      options._ecid ??
      experienceId(options.orgId ?? undefined, this.host.Visitor);
    if (this.visitor) {
      if (!options.apiOnly) {
        this.post(
          "visitWebPage",
          [["_mchCn", options.customName ?? ""]],
          [
            ["_mchHa", decode(location.hash)],
            ["_mchRe", decode(document.referrer)],
            [
              "_mchQp",
              decode(location.search.slice(1).replaceAll("&", "__-__")),
            ],
          ]
        );
      }
    } else if (!options.cookieAnon && !this.host.Mkto?.formSubmit) {
      const stop = observeFormButtons(() => this.createCookie(true));
      this.controller.signal.addEventListener("abort", stop, { once: true });
    }
  }
  /** Create or reuse the visitor cookie. Without force, honor cookieAnon. */
  createCookie(force = false) {
    if (!this.started) {
      this.queue.push(() => this.createCookie(force));
      return;
    }
    if (this.visitor) {
      return;
    }
    const { domain, options, scope } = this;
    const stored = readPair(visitorCookie);
    if (stored.id === undefined && !options.cookieAnon && !force) {
      return;
    }
    const supplied =
      options.visitorToken === "VISITOR_MKTTOK_REPLACE"
        ? undefined
        : options.visitorToken;
    const visitor = {
      id: this.account,
      token: stored.token ?? supplied ?? visitorToken(domain),
    };
    storePair(visitorCookie, visitor, options.cookieLifeDays ?? 730, scope);
    if (scope.secure && readPair(visitorCookie).id === undefined) {
      return;
    }
    this.visitor = visitor;
    this.fillForms();
  }
  optOut(denied: boolean) {
    const { scope } = this;
    if (!denied) {
      storePair(optOutCookie, {}, 0, scope);
      return;
    }
    storePair(optOutCookie, { id: "true" }, 730, scope);
    this.clearVisitor();
  }
  clearVisitor() {
    if (readPair(visitorCookie).id !== undefined) {
      storePair(visitorCookie, {}, 0, this.scope);
    }
    this.releaseVisitor();
  }
  /** Forget the visitor on this page, also in the hidden form fields. */
  releaseVisitor() {
    if (this.visitor) {
      this.visitor = undefined;
      this.fillForms();
    }
  }
  /** Keep the options without starting. They name the domain of the cookie. */
  configure(options: MunchkinOptions) {
    this.options = mergeOptions(this.options, options);
  }
  visit(page: PageVisit = {}) {
    this.post(
      "visitWebPage",
      [
        ["_mchRu", page.url],
        ["_mchQp", page.params],
        ["_mchCn", page.name],
      ],
      [["_mchRe", decode(document.referrer)]]
    );
  }
  click({ href }: LinkClick) {
    if (href) {
      this.post("clickLink", [
        ["_mchHr", href],
        ["_mchLr", href],
      ]);
    }
  }
  post(type: EventType, fields: Fields, extra: Fields = []) {
    if (!this.started) {
      this.queue.push(() => this.post(type, fields, extra));
      return;
    }
    const { options, visitor } = this;
    if (
      !visitor ||
      isCrawler() ||
      !location.hostname ||
      location.protocol === "file:"
    ) {
      return;
    }
    const reported = fields.some(
      ([name, value]) => name === "_mchRu" && value !== undefined
    );
    const send = (prefix: string, id: string) => {
      const query = encodeFields([
        ...fields,
        ["_mchId", id],
        ["_mchTk", visitor.token],
        ["mkt_tok", options.mkt_tok ?? undefined],
        ["_mchWs", options.wsInfo ?? undefined],
        [
          "_mchCn",
          type === "clickLink" ? (options.customName ?? "") : undefined,
        ],
        ["_mchHo", location.hostname],
        ["_mchPo", location.port],
        ["_mchRu", reported ? undefined : decode(location.pathname)],
        ["_mchPc", location.protocol],
        ["_mchVr", version],
        ["aip", options.anonymizeIP ? 1 : undefined],
        ["_mchEs", options.externalSource ?? undefined],
        ["_mchEcid", this.ecid],
      ]);
      this.deliver(
        `${prefix}webevents/${type}?_mchNc=${Date.now()}&${query}&${encodeFields(extra)}`
      );
    };
    const prefix = options.notifyPrefix ?? this.prefix;
    send(prefix, visitor.id);
    for (const id of options.altIds ?? []) {
      send(prefix.replace(trackingHost, `${id}.mktoresp.com`), id);
    }
  }
  deliver(url: string) {
    if (this.options.useBeaconAPI && "sendBeacon" in navigator) {
      navigator.sendBeacon(url);
      return;
    }
    const request = this.request(url);
    this.pending.add(request);
  }
  async request(url: string) {
    try {
      await fetch(url, { keepalive: true, signal: this.controller.signal });
    } catch {
      // Munchkin never retries. Marketo does not acknowledge an activity.
    }
  }
  async flush() {
    const requests = [...this.pending];
    await Promise.all(requests);
    for (const request of requests) {
      this.pending.delete(request);
    }
  }
  /** Stop listening and forget queued work. A later init starts again. */
  stop() {
    this.controller.abort();
    this.controller = new AbortController();
    this.queue = [];
    this.pending.clear();
    this.started = false;
    this.releaseVisitor();
    this.ecid = undefined;
    this.linkTarget = "";
    delete this.host.mktoLinkTarget;
  }
}
