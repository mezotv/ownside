import {
  clearCookies,
  firstVisit,
  loadPixel,
  readGuid,
  readValue,
  requestText,
} from "./browser.js";
import {
  parseFields,
  parseGuid,
  parseStatus,
  requestsBanner,
} from "./replies.js";
import type { LookupFields } from "./replies.js";

const path = "/visitor/v200/svrGP";
const encodedText = (text: string) => {
  try {
    return decodeURI(text) !== text;
  } catch {
    return false;
  }
};
const startMilliseconds = new Date().getMilliseconds();
// Eloqua reports the visitor's standard offset from a fixed date, not today's.
const timezone = () => new Date(20_020_101).getTimezoneOffset();

export type OptInMode = "all" | "country" | "disabled";

export interface PageView {
  /** Address to report. Eloqua falls back to the HTTP referrer header. */
  url?: string | undefined;
  referrer?: string | undefined;
  /** Whose permission Eloqua should require. Defaults to disabled. */
  optIn?: OptInMode | undefined;
  /** Ask Eloqua whether to show an opt-in banner on a first visit. */
  banner?: boolean | undefined;
}

export interface LinkOptions {
  /** Email recipient code for the elq parameter. */
  elq?: string | undefined;
  referrer?: string | undefined;
}

export interface Hooks {
  /** Show your own opt-in banner. Call optIn or optOut from it. */
  onOptInBanner?: (() => void) | undefined;
  /** Replace the parser for web data lookup replies. */
  parseLookup?: ((text: string) => LookupFields | undefined) | undefined;
}

const actions = {
  globalOptIn: 43,
  globalOptOut: 44,
  optIn: 41,
  optOut: 42,
} as const;
export type OptAction = keyof typeof actions;

type Parameter = [name: string, value: string | number];

const viewParameters = ({ referrer, url }: PageView) => {
  const parameters: Parameter[] = [
    ["ref2", referrer || document.referrer || "elqNone"],
    ["tzo", timezone()],
    ["ms", startMilliseconds],
  ];
  if (url) {
    parameters.unshift(["ref", url]);
  }
  return parameters;
};

export class Client {
  readonly hooks: Hooks;
  readonly pending = new Set<Promise<void>>();
  readonly held = new Map<number, () => void>();
  controller = new AbortController();
  allowed: boolean;
  disposed = false;
  siteId = "";
  root = "eloqua.com";
  endpoint = "";
  firstParty = "";
  guid = "";
  usesCookie = false;
  constructor(hooks: Hooks, allowed: boolean) {
    this.hooks = hooks;
    this.allowed = allowed;
  }
  get ready() {
    return (
      this.allowed &&
      !this.disposed &&
      this.endpoint !== "" &&
      this.siteId !== ""
    );
  }
  updateEndpoint() {
    this.endpoint = this.firstParty
      ? `${location.protocol}//${this.firstParty}${path}`
      : `https://s${this.siteId}.t.${this.root}${path}`;
  }
  setSiteId(siteId: string) {
    this.siteId = encodeURIComponent(siteId);
    this.updateEndpoint();
  }
  setRootDomain(domain: string, port?: string | number) {
    const suffix =
      port !== undefined && Number.isInteger(Number(port)) && port !== ""
        ? `:${port}`
        : "";
    this.root = encodeURIComponent(domain) + suffix;
    this.updateEndpoint();
  }
  setGuid(guid: string) {
    this.guid = encodeURIComponent(guid);
  }
  useFirstPartyCookie(domain?: string) {
    if (domain) {
      this.firstParty = encodeURIComponent(domain);
    }
    this.usesCookie = true;
    this.loadGuid();
    if (this.firstParty) {
      this.updateEndpoint();
    }
  }
  loadGuid() {
    const guid = this.allowed && this.usesCookie ? readGuid() : undefined;
    if (guid !== undefined) {
      this.setGuid(guid);
    }
  }
  address(code: number, parameters: Parameter[], firstParty = true) {
    const fields = [
      `pps=${code}`,
      `siteid=${this.siteId}`,
      ...parameters.map(
        ([name, value]) => `${name}=${encodeURIComponent(value)}`
      ),
    ];
    if (firstParty && this.firstParty) {
      fields.push(`firstPartyCookieDomain=${this.firstParty}`);
    }
    if (this.guid) {
      fields.push(`elqGUID=${this.guid}`);
    }
    return `${this.endpoint}?${fields.join("&")}`;
  }
  track(work: Promise<void>) {
    this.pending.add(work);
  }
  async query(code: number, parameters: Parameter[]) {
    if (!this.ready) {
      return;
    }
    const { signal } = this.controller;
    const text = await requestText(this.address(code, parameters), signal);
    return signal.aborted ? undefined : text;
  }
  pageView({ banner, optIn = "disabled", referrer, url }: PageView = {}) {
    if (!this.ready) {
      return;
    }
    const view = { optIn, referrer, url };
    if (!banner || optIn === "disabled") {
      this.sendView(view);
      return;
    }
    const choice = this.firstParty ? readValue("OPTIN") : undefined;
    if (choice !== undefined) {
      if (choice === "1") {
        this.sendView(view);
      }
      return;
    }
    if (firstVisit()) {
      if (this.firstParty && optIn === "all") {
        this.hooks.onOptInBanner?.();
      } else {
        this.track(this.askForBanner(view));
      }
    } else if (!this.firstParty || optIn === "country") {
      this.sendView(view);
    }
  }
  sendView(view: PageView) {
    const parameters = viewParameters(view);
    if (this.firstParty) {
      const choice = readValue("OPTIN");
      if (choice === "0") {
        return;
      }
      if (choice === "1") {
        parameters.push(["isOptedIn", 1]);
      }
    }
    parameters.push(["optin", view.optIn ?? "disabled"]);
    this.track(loadPixel(this.address(3, parameters)));
  }
  async askForBanner(view: PageView) {
    const text = await this.query(45, [
      ...viewParameters(view),
      ["optin", view.optIn ?? "all"],
    ]);
    if (text !== undefined && requestsBanner(text)) {
      this.hooks.onOptInBanner?.();
    }
  }
  async lookup(key: string, criteria: string) {
    const { signal } = this.controller;
    const text = await this.query(50, [
      ["DLKey", key],
      ["DLLookup", criteria],
      ["ms", startMilliseconds],
    ]);
    if (text === undefined) {
      return;
    }
    const fields = (this.hooks.parseLookup ?? parseFields)(text);
    return signal.aborted ? undefined : fields;
  }
  async customerGuid() {
    const text = await this.query(70, [["ms", startMilliseconds]]);
    return text === undefined ? undefined : parseGuid(text);
  }
  async optStatus() {
    if (this.ready && this.firstParty) {
      const choice = readValue("OPTIN");
      if (choice === "0" || choice === "1") {
        return Number(choice);
      }
    }
    const text = await this.query(40, [
      ["ref", location.href],
      ["ms", startMilliseconds],
    ]);
    return text === undefined ? undefined : parseStatus(text);
  }
  async choose(action: OptAction) {
    // Global choices only exist for Eloqua's shared third-party cookie.
    if (this.firstParty && action.startsWith("global")) {
      return;
    }
    await this.query(actions[action], [
      ["ref", location.href],
      ["ms", startMilliseconds],
    ]);
  }
  trackEvent(url: string, { elq = "", referrer }: LinkOptions = {}) {
    if (!this.ready || !url) {
      return;
    }
    const parameters: Parameter[] = [
      ["elq", elq],
      ["ref", url],
      ["ref2", referrer || document.referrer || "elqNone"],
      ["ms", startMilliseconds],
    ];
    this.track(loadPixel(this.address(17, parameters, false)));
  }
  trackOutboundLink(link: HTMLAnchorElement, options?: LinkOptions) {
    this.trackEvent(link.href, options);
    if (this.disposed) {
      return;
    }
    const href = encodedText(link.href) ? link.href : encodeURI(link.href);
    const target = link.getAttribute("target");
    // Leave time for the pixel. Navigate even without consent, because the page cancels the click.
    const follow = () => {
      if (target) {
        window.open(href, encodeURIComponent(target));
      } else {
        location.assign(href);
      }
    };
    const timer = window.setTimeout(() => {
      this.held.delete(timer);
      follow();
    }, 1000);
    this.held.set(timer, follow);
  }
  consent(granted: boolean) {
    if (granted && (this.disposed || this.allowed)) {
      return;
    }
    this.allowed = granted;
    if (granted) {
      this.controller = new AbortController();
      if (!this.guid) {
        this.loadGuid();
      }
      return;
    }
    this.controller.abort();
    this.pending.clear();
    this.guid = "";
    clearCookies();
  }
  async flush() {
    const work = [...this.pending];
    await Promise.all(work);
    for (const item of work) {
      this.pending.delete(item);
    }
  }
  dispose() {
    this.disposed = true;
    this.controller.abort();
    this.pending.clear();
    const held = [...this.held];
    this.held.clear();
    for (const [timer, follow] of held) {
      window.clearTimeout(timer);
      follow();
    }
  }
}
