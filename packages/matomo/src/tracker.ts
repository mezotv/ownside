import { every } from "@ownside/core/client";
import { isText } from "@ownside/core/values";

import {
  findContent,
  findContentWithin,
  impressionParameters,
  interactionParameters,
  parentContent,
  readBlock,
} from "./content-blocks.js";
import type { Amount } from "./ecommerce.js";
import { hasContent } from "./ecommerce.js";
import { Heartbeat } from "./heartbeat.js";
import { Impressions } from "./impressions.js";
import { Links } from "./links.js";
import type { LinkType } from "./links.js";
import type { TrackerMedia } from "./media/limits.js";
import { isOverlay } from "./overlay.js";
import { reportError } from "./page.js";
import type { Page } from "./page.js";
import type { TrackerRecording } from "./recordings/tracker-recording.js";
import { TrackerConsent } from "./tracker-consent.js";
import type { TrackerSwitch } from "./tracker-switch.js";
import type {
  CustomData,
  Done,
  Label,
  Plugin,
  Scalar,
  Title,
  Value,
} from "./types.js";
import { encode } from "./url.js";

const scrollInterval = 100;
const visibleInterval = 750;
const clean = (value: Scalar) => (isText(value) ? value.trim() : value);
const optional = (name: string, value: Scalar) =>
  value === undefined ? "" : `&${name}=${encode(value)}`;

/** One Matomo tracker with the methods that the _paq queue can call. */
export class Tracker extends TrackerConsent {
  /** Plugins set these. */
  CrashAnalytics?: TrackerSwitch;
  FormAnalytics?: TrackerSwitch;
  HeatmapSessionRecording?: TrackerRecording;
  MediaAnalytics?: TrackerMedia;
  readonly #errors = new Set<string>();
  readonly #heartbeat: Heartbeat;
  readonly #impressions: Impressions;
  readonly #links: Links;
  #onlyVisible = false;
  #views = 0;
  #watchesErrors = false;

  constructor(page: Page, trackerUrl = "", siteId: Label = "") {
    super(page, trackerUrl, siteId);
    this.#heartbeat = new Heartbeat(page, this.sender, () => this.ping());
    this.#links = new Links(page, this.settings, {
      linkValue: () => {
        const id = this.getVisitorId();
        return id && this.visitor.linkValue(id);
      },
      track: (url, type, source) => {
        this.#trackLink(url, type, { source });
      },
    });
    this.#impressions = new Impressions(page, {
      build: (parameters, plugin) => this.build(parameters, undefined, plugin),
      isTrackedLink: (target) =>
        this.settings.linkTracking &&
        this.#links.classify(target) !== undefined,
      trackClick: (clicked) => {
        this.trackContentInteractionNode(clicked, "click");
      },
    });
    page.created.push(this);
    if (page.requiresConsent) {
      this.requireConsent();
    }
    page.trigger("TrackerSetup", [this]);
  }

  protected override get self() {
    return this;
  }

  protected override onSent() {
    this.#heartbeat.start();
  }

  /** Add a tracker that receives the same queued calls. */
  addTracker(trackerUrl?: string | null, siteId?: Label) {
    const tracker = new Tracker(
      this.page,
      trackerUrl ?? this.getTrackerUrl(),
      siteId
    );
    this.page.trackers.push(tracker);
    this.page.trigger("TrackerAdded", [this]);
    return tracker;
  }

  addPlugin(name: string, plugin: Plugin) {
    this.page.plugins.set(name, plugin);
  }

  /** Complete the parameters of a request without sending it. */
  getRequest(parameters: string) {
    return this.build(parameters);
  }

  trackRequest(
    parameters: string,
    data?: CustomData,
    done?: Done,
    plugin?: string
  ) {
    this.track(parameters, data, plugin ?? "", done);
  }

  queueRequest(parameters: string, isComplete = false) {
    this.queue.push(isComplete ? parameters : this.build(parameters));
  }

  disableQueueRequest() {
    this.queue.enabled = false;
  }

  setRequestQueueInterval(milliseconds: number) {
    this.queue.setInterval(milliseconds);
  }

  /** Send queued requests now. */
  sendQueuedRequests() {
    this.queue.flush();
  }

  ping() {
    this.trackRequest("ping=1", null, null, "ping");
  }

  getNumTrackedPageViews() {
    return this.#views;
  }

  trackPageView(title?: Title, data?: CustomData, done?: Done) {
    this.#impressions.reset();
    this.sender.forgetHeld();
    this.#errors.clear();
    if (isOverlay(this.settings.siteId)) {
      return;
    }
    this.#views += 1;
    if (!this.settings.pageViewIdFixed) {
      this.settings.pageViewId = Math.random()
        .toString(36)
        .slice(2, 8)
        .padEnd(6, "0");
    }
    const request = this.build(
      `action_name=${encode(this.titleText(title))}`,
      data,
      "log"
    );
    this.sender.send(`${request}${this.timing.takeForView()}`, done);
  }

  trackEvent(
    category: Label,
    action: Label,
    name?: Scalar,
    value?: Scalar,
    data?: CustomData,
    done?: Done
  ) {
    if (!hasContent(category) || !hasContent(action)) {
      reportError("Matomo events need a category and an action.");
      return;
    }
    this.track(
      `e_c=${encode(category)}&e_a=${encode(action)}${optional("e_n", name)}${optional("e_v", value)}&ca=1`,
      data,
      "event",
      done
    );
  }

  trackSiteSearch(
    keyword: Scalar,
    category?: Scalar,
    results?: Scalar,
    data?: CustomData
  ) {
    this.#impressions.reset();
    const count = results === undefined ? "" : `&search_count=${results}`;
    this.track(
      `search=${encode(keyword)}${category ? `&search_cat=${encode(category)}` : ""}${count}`,
      data,
      "sitesearch"
    );
  }

  trackGoal(id: Label, revenue?: Scalar, data?: CustomData, done?: Done) {
    this.track(
      `idgoal=${id}${revenue ? `&revenue=${revenue}` : ""}`,
      data,
      "goal",
      done
    );
  }

  #trackLink(
    url: string,
    type: string,
    options: { data?: CustomData; done?: Done; source?: Element }
  ) {
    const { data, done, source } = options;
    const interaction = source ? Impressions.forLink(source, url) : "";
    this.track(
      `${type}=${encode(this.attribution.clean(url))}${interaction}`,
      data,
      "link",
      done
    );
  }

  trackLink(url: string, type: LinkType, data?: CustomData, done?: Done) {
    this.#trackLink(url, type, {
      ...(data !== undefined && { data }),
      ...(done !== undefined && { done }),
    });
  }

  /** Track downloads and links to other sites in an element. */
  addListener(element: EventTarget, everyButton?: boolean) {
    this.#links.watch(element, everyButton);
  }

  /** Track downloads and links to other sites on the page. */
  enableLinkTracking(everyButton?: boolean) {
    if (this.settings.linkTracking) {
      return;
    }
    this.settings.linkTracking = true;
    this.page.whenReady(() => {
      this.#links.watch(document.body, everyButton, true);
    });
  }

  setEcommerceView(
    sku?: Value,
    name?: Value,
    category?: Value,
    price?: Scalar
  ) {
    this.shop.setView(sku, name, category, price);
  }

  addEcommerceItem(
    sku: Value,
    name?: Value,
    category?: Value,
    price?: Value,
    quantity?: Value
  ) {
    this.shop.add(sku, name, category, price, quantity);
  }

  removeEcommerceItem(sku: Label) {
    this.shop.remove(sku);
  }

  clearEcommerceCart() {
    this.shop.clear();
  }

  getEcommerceItems() {
    return this.shop.items();
  }

  #trackShop(parameters: string) {
    this.track(parameters, this.settings.customData, "ecommerce");
  }

  trackEcommerceOrder(
    orderId: Label,
    total: Amount,
    subtotal?: Amount,
    tax?: Amount,
    shipping?: Amount,
    discount?: Amount
  ) {
    if (String(orderId) && total !== undefined) {
      const amounts = [subtotal, tax, shipping, discount];
      this.#trackShop(this.shop.parameters(orderId, total, amounts));
      this.shop.clear();
    }
  }

  trackEcommerceCartUpdate(total: Amount) {
    if (total !== undefined) {
      this.#trackShop(this.shop.parameters("", total, ["", "", "", ""]));
    }
  }

  get #countsContent() {
    return !isOverlay(this.settings.siteId);
  }

  trackAllContentImpressions() {
    if (this.#countsContent) {
      this.page.whenReady(() => {
        this.queue.pushAll(this.#impressions.requests(findContent()));
      });
    }
  }

  #trackVisible(find: () => Element[]) {
    this.page.whenLoaded(() => {
      this.queue.pushAll(this.#impressions.requests(find(), true));
    });
  }

  #watchVisible(onScroll: boolean, interval: number) {
    if (this.#onlyVisible) {
      return;
    }
    this.#onlyVisible = true;
    this.page.whenLoaded(() => {
      const { signal } = this.page;
      const check = () => this.#trackVisible(findContent);
      if (onScroll) {
        let scrolled = false;
        this.page.listen(document, "scroll", () => {
          scrolled = true;
        });
        every(signal, scrollInterval, () => {
          if (scrolled) {
            scrolled = false;
            check();
          }
        });
      }
      if (interval > 0) {
        every(signal, Math.trunc(interval), check);
      }
    });
  }

  /** Track content once the visitor can see it. */
  trackVisibleContentImpressions(onScroll = true, interval = visibleInterval) {
    if (this.#countsContent) {
      this.#watchVisible(onScroll, Number(interval));
      this.#trackVisible(findContent);
    }
  }

  trackContentImpressionsWithinNode(node?: Document | Element | null) {
    if (!node || !this.#countsContent) {
      return;
    }
    const find = () => findContentWithin(node);
    if (this.#onlyVisible) {
      this.#trackVisible(find);
    } else {
      this.page.whenReady(() => {
        this.queue.pushAll(this.#impressions.requests(find()));
      });
    }
  }

  trackContentImpression(name: Scalar, piece?: Scalar, target?: Scalar) {
    const text = clean(name);
    if (text && this.#countsContent) {
      const parameters = impressionParameters({
        name: String(text),
        piece: String(clean(piece) || "Unknown"),
        target: String(clean(target) || ""),
      });
      this.queue.push(this.build(parameters, null, "contentImpression"));
    }
  }

  trackContentInteraction(
    interaction: Scalar,
    name: Scalar,
    piece?: Scalar,
    target?: Scalar
  ) {
    const kind = clean(interaction);
    const text = clean(name);
    if (kind && text && this.#countsContent) {
      const parameters = interactionParameters(kind, {
        name: String(text),
        piece: String(clean(piece) || "Unknown"),
        target: String(clean(target) || ""),
      });
      this.queue.push(this.build(parameters, null, "contentInteraction"));
    }
  }

  trackContentInteractionNode(node?: Element | null, interaction?: string) {
    const block = node && this.#countsContent && parentContent(node);
    if (!block) {
      return;
    }
    const request = this.build(
      interactionParameters(interaction || "Unknown", readBlock(block)),
      null,
      "contentInteraction"
    );
    this.queue.push(request);
    return request;
  }

  /** Show the content blocks that Matomo finds, to help with the setup. */
  // oxlint-disable-next-line class-methods-use-this -- The queue calls it on a tracker.
  logAllContentBlocksOnPage() {
    console.log(findContent().map((node) => readBlock(node)));
  }

  enableHeartBeatTimer(seconds = 15) {
    this.#heartbeat.enable(seconds);
  }

  disableHeartBeatTimer() {
    this.#heartbeat.disable();
  }

  /** Track uncaught errors as events. */
  enableJSErrorTracking() {
    if (this.#watchesErrors) {
      return;
    }
    this.#watchesErrors = true;
    const previous = window.onerror;
    const handler: OnErrorEventHandlerNonNull = (
      message,
      url,
      line,
      column,
      error
    ) => {
      if (!this.page.signal.aborted) {
        const place = `${url}:${line}${column ? `:${column}` : ""}`;
        const key = `${place}${String(message)}`;
        if (!this.#errors.has(key)) {
          this.#errors.add(key);
          this.trackEvent("JavaScript Errors", place, String(message));
        }
      }
      return previous
        ? previous.call(window, message, url, line, column, error)
        : false;
    };
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- Other scripts chain this property.
    window.onerror = handler;
    this.page.signal.addEventListener("abort", () => {
      if (window.onerror === handler) {
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- This restores the page property.
        window.onerror = previous;
      }
    });
  }

  /** Leave a frame that shows this page. */
  // oxlint-disable-next-line class-methods-use-this -- The queue calls it on a tracker.
  killFrame() {
    if (window.top && window.location !== window.top.location) {
      window.top.location.href = window.location.href;
    }
  }

  /** Go to an address if the page was opened as a local file. */
  // oxlint-disable-next-line class-methods-use-this -- The queue calls it on a tracker.
  redirectFile(url: string) {
    if (window.location.protocol === "file:") {
      window.location.assign(url);
    }
  }
}
