import { pause, quietly } from "@ownside/core/async";
import { readCookie, writeCookie } from "@ownside/core/cookies";
import type { Value } from "@ownside/core/values";

import { CommerceTracker } from "./commerce.js";
import type { ProductTracking } from "./commerce.js";
import { createCookies } from "./cookies.js";
import { marks } from "./creative-frame.js";
import type { CreativeOptions } from "./creative-slot.js";
import { CreativeController } from "./creatives.js";
import type { TriggerOptions } from "./creatives.js";
import { sendManualEvent } from "./manual-events.js";
import { createNetwork } from "./network.js";
import type { Network } from "./network.js";
import type { ProductEvent } from "./product-events.js";
import { checkVisitor } from "./rotation.js";
import { codes, Sender, versions } from "./sender.js";
import type { AttentiveSettings, AttentiveSiteRules } from "./settings.js";
import { Visitor } from "./visitor.js";

export interface AttentiveOptions {
  /** Defaults to true. Pass false until the visitor agrees. */
  consent?: boolean;
  /**
   * Show the creatives of the account. They are off by default, because Attentive
   * draws them with code that only exists on its servers.
   */
  creatives?: CreativeOptions;
  /** Pass false to leave product events to `track()`. */
  products?: ProductTracking | false;
  /** Account rules that Attentive keeps as code. */
  rules?: AttentiveSiteRules;
  /** The JSON object that `dtag.js` assigns to `__attentive_cfg`. */
  settings?: AttentiveSettings;
  /** The part of the tag address before `/dtag.js`. */
  siteSlug: string;
}

interface Running {
  controller: CreativeController | undefined;
  network: Network;
  /** Reports manual events and joins. */
  sender: Sender;
  visitor: Visitor;
}

const sharedName = "attntv_store___domain_visitor_id";

/** Move the visitor ID to the root domain, once. */
const shareVisitor = (visitor: Visitor, root: string) => {
  const attributes = `domain=${root}; path=/; max-age=2147483647`;
  if (readCookie(sharedName) === "true") {
    visitor.adopt(readCookie("__attentive_id") ?? "");
    return;
  }
  const id = visitor.getId();
  writeCookie(
    "__attentive_id",
    "",
    "expires=Thu, 01 Jan 1970 00:00:01 GMT; path=/"
  );
  writeCookie("__attentive_id", id, attributes);
  writeCookie(sharedName, "true", attributes);
};

/** Everything that both the typed client and the page API do. */
export class Tag {
  readonly domain: string;
  /** Product events that wait for the next check. */
  readonly queue: ProductEvent[] = [];
  private readonly options: AttentiveOptions;
  private running: Running | undefined;
  /** Whether the page was open without consent before the next start. */
  private waited: boolean;

  constructor(options: AttentiveOptions) {
    if (!/^[\w-]+$/u.test(options.siteSlug)) {
      throw new TypeError("Expected the site slug of an Attentive account");
    }
    this.options = options;
    this.waited = options.consent === false;
    this.domain = `${options.siteSlug}.attn.tv`;
  }

  get settings() {
    return this.options.settings ?? {};
  }

  start(signal: AbortSignal) {
    const { creatives, rules = {} } = this.options;
    const { domain, settings } = this;
    const network = createNetwork(signal);
    this.startTracker(network);

    // The creative tag is a second script with its own copy of the visitor.
    const cookies = createCookies(settings.cxd);
    const gdpr = Boolean(settings.gdpr);
    const visitor = new Visitor({ cookies, domain, gdpr, network });
    performance.mark(marks.creatives);
    const checked = checkVisitor(domain, visitor, cookies, network);
    visitor.getId();
    const controller =
      creatives &&
      new CreativeController({
        cookies,
        display: creatives,
        domain,
        network,
        rules,
        settings,
        visitor,
      });
    const sender = new Sender({
      company: settings.ceid,
      domain,
      network,
      version: versions.creatives,
      visitor,
    });
    this.running = { controller, network, sender, visitor };
    signal.addEventListener(
      "abort",
      () => {
        this.running = undefined;
        this.queue.length = 0;
      },
      { once: true }
    );
    const show = async () => {
      // A new ID can replace this one. Give the answer as long as a script would take.
      await Promise.race([checked, quietly(pause(signal, 250))]);
      if (!signal.aborted) {
        controller?.show();
      }
    };
    if (checked) {
      void show();
    } else {
      controller?.show();
    }
  }

  track(name: string, data: Value) {
    if (this.running) {
      sendManualEvent(this.running.sender, name, data);
    }
  }

  join(phone: string, transactional: boolean, recharge: boolean) {
    this.running?.sender.join(
      transactional ? "transactional-join" : "checkout-join",
      phone,
      recharge
    );
  }

  show() {
    this.running?.controller?.show();
  }

  hide() {
    this.running?.controller?.hide();
  }

  trigger(options?: TriggerOptions) {
    this.running?.controller?.trigger(options);
  }

  visitorId() {
    return this.running?.visitor.getId();
  }

  async flush() {
    await this.running?.network.settled();
  }

  private startTracker(network: Network) {
    const { products = {} } = this.options;
    const { domain, settings } = this;
    const visitor = new Visitor({
      domain,
      gdpr: Boolean(settings.gdpr),
      network,
    });
    const sender = new Sender({
      company: settings.ceid,
      domain,
      network,
      version: versions.tracker,
      visitor,
    });
    if (settings.cxd) {
      shareVisitor(visitor, settings.cxd);
    }
    sender.send(codes.pageView);
    const { waited } = this;
    this.waited = true;
    if (waited) {
      this.queue.length = 0;
    }
    if (products && settings.mef !== "ACTIVE") {
      new CommerceTracker({
        network,
        queue: this.queue,
        // A renewed consent must not cover what happened without it.
        restarted: waited,
        sender,
        settings,
        tracking: products,
        visitor,
      }).start();
    }
  }
}
