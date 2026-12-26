import { consentGate, later, pendingWork } from "@ownside/core/client";

import {
  buildQuery,
  cleanAddress,
  forgetVisitor,
  readEmailToken,
  readVisitorCookie,
  removeEmailToken,
  savedEmailToken,
  storeVisitorCookie,
} from "./address.js";
import { forgetChat } from "./chat-session.js";
import { startConversations } from "./conversations.js";
import type { ChatOptions } from "./conversations.js";
import { startPersonalization } from "./personalization.js";
import { parseReply } from "./reply.js";
import { Visitor } from "./visitor.js";
import type { Service, ServiceName } from "./visitor.js";

export interface SiteMessageContext {
  account: string;
  email: string;
  url: string;
  visitorId: string;
}

export interface TrackerOptions {
  conversations?: ChatOptions;
  /**
   * Addresses on your own domain that forward to ActiveCampaign. Browsers hide the
   * replies of its own hosts, and a new visitor's ID with them.
   */
  endpoints?: {
    /** Forwards to https://trackcmp.net/t_prism_sitemessages.php. */
    tracking?: string;
    /** Forwards to https://prism.app-us1.com. */
    visitor?: string;
  };
  /**
   * Receives the script that ActiveCampaign returns for site messages. It is
   * account code, so this package reports it and never runs it.
   */
  onSiteMessages?: (script: string, context: SiteMessageContext) => void;
}

interface ServiceSettings {
  conversations?: { delay?: number | string };
}

const withQuery = (address: string, query: string) =>
  `${address}${address.includes("?") ? "&" : "?"}${query}`;

export const fail = (reason: string): never => {
  throw new Error(reason);
};

/** Identify the visitor of each account, then run the services it allows. */
export class Tracker {
  account = "";
  settings: ServiceSettings = {};
  readonly #gate = consentGate((signal) => this.#start(signal));
  readonly #options: TrackerOptions;
  readonly #visitors = new Map<string, Visitor>();
  readonly #work = pendingWork();
  #chatStarted = false;
  #denied = false;
  #early: string[] = [];
  #initialized = false;
  #signal: AbortSignal | undefined;

  constructor(options: TrackerOptions) {
    this.#options = options;
  }

  #start(signal: AbortSignal) {
    this.#signal = signal;
    signal.addEventListener(
      "abort",
      () => {
        this.#signal = undefined;
        this.#chatStarted = false;
        this.#initialized = false;
        this.#early = [];
        for (const visitor of this.#visitors.values()) {
          visitor.running.clear();
        }
      },
      { once: true }
    );
  }

  get granted() {
    return this.#gate.active;
  }

  consent(granted: boolean) {
    this.#denied = !granted;
    this.#gate.consent(granted);
    if (!granted) {
      forgetChat();
      for (const visitor of this.#visitors.values()) {
        visitor.forget();
        forgetVisitor(visitor.account);
      }
    }
  }

  dispose() {
    this.#gate.dispose();
  }

  flush() {
    return this.#work.settled();
  }

  visitor(account = "") {
    const name = account || this.account;
    return (
      (name ? this.#visitors.get(name) : undefined) ??
      fail("Account id is not set")
    );
  }

  setAccount(account: string) {
    const current = this.#visitors.get(account);
    if (current?.url !== location.href) {
      const visitor = new Visitor(account);
      if (current) {
        visitor.referrer ||= current.url;
      }
      this.#visitors.set(account, visitor);
    }
    this.account = account;
    if (this.#denied) {
      forgetVisitor(account);
    }
  }

  /** Report the page. Without default tracking, only an explicit permission does. */
  process(permitted = false) {
    const visitor = this.visitor();
    const signal = this.#signal;
    if (signal && (visitor.trackByDefault || permitted)) {
      later(signal, 1, () => {
        this.#work.track(this.#open(visitor, signal));
      });
    }
  }

  async #open(visitor: Visitor, signal: AbortSignal) {
    if (await this.#identify(visitor, signal)) {
      if (visitor.id) {
        this.#connect(visitor, signal);
      }
      this.#initialized = true;
      for (const address of this.#early.splice(0)) {
        this.update(address);
      }
    }
  }

  /** Report a new address, then start, refresh or stop services to match the reply. */
  update(address = "") {
    const signal = this.#signal;
    if (!signal) {
      return;
    }
    if (!address && !this.#initialized) {
      this.#early.push(cleanAddress(location.href));
      return;
    }
    for (const visitor of this.#visitors.values()) {
      visitor.allowed &&= new Set();
      visitor.url = address || cleanAddress(location.href);
      this.#work.track(this.#refresh(visitor, signal));
    }
  }

  async #refresh(visitor: Visitor, signal: AbortSignal) {
    if (!(await this.#identify(visitor, signal))) {
      return;
    }
    this.#initialized = true;
    if (visitor.id) {
      const running = [...visitor.running];
      this.#connect(visitor, signal);
      const active = new Set(visitor.services);
      for (const [name, service] of running) {
        service.update(active.has(name));
      }
    }
  }

  /** Ask for the visitor ID. The result is false when consent ended meanwhile. */
  async #identify(visitor: Visitor, signal: AbortSignal) {
    const { account, email, referrer, siteAllowsParameter, url } = visitor;
    const { visitor: visitorAddress = "https://prism.app-us1.com" } =
      this.#options.endpoints ?? {};
    const token = readEmailToken();
    const known = readVisitorCookie(account);
    this.#work.track(removeEmailToken(siteAllowsParameter, signal));
    const query = buildQuery([
      ["a", account],
      ["e", email],
      ["ee", token || (known ? "" : savedEmailToken())],
      ["u", url],
      ["r", referrer],
      ["t", known],
    ]);
    try {
      const response = await fetch(withQuery(visitorAddress, query), {
        credentials: "include",
        signal,
      });
      const reply = parseReply(response.ok ? await response.text() : "");
      if (signal.aborted) {
        return false;
      }
      if (reply.visitorId) {
        this.setVisitorId(reply.visitorId, account);
      }
      if (reply.email !== undefined) {
        visitor.email = reply.email;
      }
      if (reply.services) {
        visitor.allow(reply.services);
      }
    } catch {
      // CORS can hide the reply. The visit was still reported, and an ID from
      // an earlier reply remains valid.
      visitor.id ||= known;
    }
    return !signal.aborted;
  }

  setVisitorId(id: string, account = "") {
    const visitor = this.visitor(account);
    visitor.id = id;
    if (this.granted) {
      storeVisitorCookie(visitor.account, id);
    }
  }

  #connect(visitor: Visitor, signal: AbortSignal) {
    for (const name of visitor.services) {
      if (!visitor.running.has(name)) {
        const service = this.#launch(name, visitor, signal);
        if (service) {
          visitor.running.set(name, service);
        }
      }
    }
  }

  #launch(
    name: ServiceName,
    visitor: Visitor,
    signal: AbortSignal
  ): Service | undefined {
    if (name === "tracking") {
      this.#work.track(this.#reportPage(visitor, signal));
      return {
        update() {
          // Site messages load once for each page view.
        },
      };
    }
    if (name === "wp") {
      const { load } = startPersonalization(visitor, signal);
      this.#work.track(load());
      return { update: () => this.#work.track(load()) };
    }
    // The original shows one chat for each page, whatever the account.
    if (this.#chatStarted) {
      return;
    }
    this.#chatStarted = true;
    const delay = Number(this.settings.conversations?.delay) || undefined;
    return startConversations({
      account: visitor.account,
      email: () => visitor.email,
      onEmail: (email) => {
        this.visitor().email = email;
        this.update();
      },
      options: { ...this.#options.conversations, ...(delay && { delay }) },
      signal,
      visitorId: visitor.id,
    });
  }

  async #reportPage(visitor: Visitor, signal: AbortSignal) {
    const { account, email, id, url } = visitor;
    const { tracking = "https://trackcmp.net/t_prism_sitemessages.php" } =
      this.#options.endpoints ?? {};
    const query = buildQuery([
      ["trackid", account],
      ["prismid", id],
      ["url", url],
      ["email", email],
    ]);
    try {
      const response = await fetch(withQuery(tracking, query), {
        credentials: "include",
        signal,
      });
      const script = await response.text();
      if (response.ok && script && !signal.aborted) {
        this.#options.onSiteMessages?.(script, {
          account,
          email,
          url,
          visitorId: id,
        });
      }
    } catch {
      // The page view still reaches ActiveCampaign when CORS hides its reply.
    }
  }
}
