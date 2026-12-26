import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { reportMetrics } from "../api.js";
import type { Metric } from "../api.js";
import { isMobile } from "../forms/device.js";
import type { Tracker } from "../tracker.js";
import { readShop } from "./page.js";
import { isPreview, readToken, refusesReports } from "./visitor.js";

const group = "kservice-customer-hub";
const searchGroup = "kservice-concierge";
const service = { service: "klaviyo" };
const pause = 2000;
const most = 20;

/** Events that the Customer Hub does not count as something the visitor did in it. */
const uncounted = new Set([
  "Customer Agent Clicked Checkout",
  "Customer Hub Identified On Site",
  "Customer Hub Interaction",
  "Customer Hub Login",
  "Received Web Chat Message",
  "Sent Web Chat Message",
  "Started Web Chat Conversation",
  "Web Chat Conversation Escalated",
]);
/** Besides clicks, these count as use of the hub. */
const uses = new Set([
  "CSAT Submitted",
  "Customer Hub Add to Favorites",
  "Customer Hub Coupon Applied",
  "Customer Hub Coupon Copied",
  "Customer Hub Remove from Favorites",
  "Sent Web Chat Message",
  "Started Web Chat Conversation",
  "Web Chat Conversation Escalated",
]);
/** Parts of the hub that the visitor uses outside of it. */
const outside = new Set([
  "Add to Cart Popover",
  "Embedded product recommendations",
  "Hub Launcher",
  "Product details page",
  "Product listing pages",
]);
const countsAsUse = (name: string, properties: Fields) =>
  (uses.has(name) ||
    (name.startsWith("Customer Hub Clicked ") &&
      name !== "Customer Hub Clicked Embedded Integration")) &&
  !outside.has(textOf(properties["View Source"]) ?? "") &&
  !outside.has(textOf(properties["Add to Favorites Source"]) ?? "");
const views = new Set([
  "Customer Hub Viewed Add To Cart Popover",
  "Customer Hub Viewed Content Block",
  "Customer Hub Viewed Embedded Integration",
]);

const searchViews = new Set([
  "Adaptive Search Viewed Hub Search",
  "Adaptive Search Viewed Results Page",
  "Adaptive Search Viewed Search Panel",
]);

/** What the visitor does with parts of the Customer Hub, as Klaviyo's reports expect it. */
export class HubReporter {
  readonly signal: AbortSignal;
  private readonly tracker: Tracker;
  /** Counts by the group that they belong to. They leave together after a pause. */
  private readonly waiting = new Map<
    string,
    { cancel: () => void; metrics: Metric[] }
  >();

  constructor(tracker: Tracker, signal: AbortSignal) {
    this.tracker = tracker;
    this.signal = signal;
    const flush = () => {
      // oxlint-disable-next-line unicorn/no-useless-spread -- The list can change in the loop.
      for (const name of [...this.waiting.keys()]) {
        this.flush(name);
      }
    };
    window.addEventListener("pagehide", flush, { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          flush();
        }
      },
      { signal }
    );
  }

  get loginStatus() {
    if (readToken()) {
      return "Logged In";
    }
    return this.tracker.identity.exchangeId ? "Recognized" : "Logged Out";
  }

  /**
   * Report an event of the visitor. One that is not known gets anonymous counts too, and
   * some events belong to no profile.
   */
  track(
    name: string,
    properties: Fields,
    {
      isOfProfile = true,
      isUse = countsAsUse(name, properties),
    }: { isOfProfile?: boolean; isUse?: boolean } = {}
  ) {
    if (isPreview()) {
      return;
    }
    const { loginStatus, tracker } = this;
    const page = this.describePage(location.href);
    if (isOfProfile) {
      tracker.track(name, { ...page, ...properties }, service);
    }
    if (isUse) {
      tracker.track("Customer Hub Interaction", page, service);
    }
    if (
      loginStatus === "Logged Out" &&
      !uncounted.has(name) &&
      !refusesReports()
    ) {
      this.count(name, properties);
    }
  }

  private describePage(page: string) {
    return {
      "Login Status": this.loginStatus,
      device: isMobile() ? "Mobile" : "Desktop",
      integration: readShop().isShopify ? "Shopify" : "Other",
      page,
    };
  }

  /** Report what the visitor does with Adaptive Search. It is counted for everybody. */
  trackSearch(name: string, properties: Fields) {
    if (isPreview()) {
      return;
    }
    const { loginStatus, tracker } = this;
    tracker.track(
      name,
      {
        ...this.describePage(location.origin + location.pathname),
        ...properties,
      },
      service
    );
    if (!refusesReports()) {
      this.wait(searchGroup, "concierge", searchViews.has(name), {
        concierge_event_name: name,
        concierge_login_status: loginStatus,
      });
    }
  }

  private count(name: string, properties: Fields) {
    const block =
      textOf(properties["Content Block"]) ||
      textOf(properties["Embedded Integration"]);
    this.wait(group, "customerHub", views.has(name), {
      customer_hub_event_name: name,
      ...(block && { customer_hub_block_name: block }),
    });
  }

  private wait(
    name: string,
    subject: "concierge" | "customerHub",
    isView: boolean,
    details: Fields
  ) {
    const { clientId } = this.tracker.identity;
    const kind = isView ? "impression" : "engagement";
    const metric: Metric = {
      event_details: {
        ...details,
        device_type: isMobile() ? "Mobile" : "Desktop",
        page_url: location.origin + location.pathname,
        ...(clientId && { cid: clientId }),
      },
      log_to_metrics_service: true,
      log_to_s3: false,
      log_to_statsd: true,
      metric: `${subject}${isView ? "Impression" : "Engagement"}`,
      metric_service_event_name: `${subject === "concierge" ? subject : "customer_hub"}_${kind}`,
    };
    const waiting = this.waiting.get(name) ?? {
      cancel: later(this.signal, pause, () => this.flush(name)),
      metrics: [],
    };
    waiting.metrics.push(metric);
    this.waiting.set(name, waiting);
    if (waiting.metrics.length >= most) {
      this.flush(name);
    }
  }

  private flush(name: string) {
    const waiting = this.waiting.get(name);
    if (waiting) {
      waiting.cancel();
      this.waiting.delete(name);
      this.send(name, waiting.metrics);
    }
  }

  /** Klaviyo counts how often pages use the methods of the hub. */
  countCall(metric: string) {
    if (!isPreview()) {
      this.send("customer-hub-window-api", [
        {
          log_to_metrics_service: false,
          log_to_s3: false,
          log_to_statsd: true,
          metric,
        },
      ]);
    }
  }

  /** Count something for Klaviyo's own statistics. */
  measure(name: string, metric: string, details: Fields) {
    if (!isPreview()) {
      this.send(name, [
        {
          event_details: {
            device_type: isMobile() ? "Mobile" : "Desktop",
            page_url: location.href,
            ...details,
          },
          log_to_metrics_service: true,
          log_to_s3: true,
          log_to_statsd: true,
          metric,
          metric_service_event_name: metric,
        },
      ]);
    }
  }

  send(name: string, events: Metric[]) {
    const { account } = this.tracker;
    if (account) {
      void reportMetrics(this.signal, account, name, events);
    }
  }
}
