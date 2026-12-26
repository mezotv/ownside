import { later } from "@ownside/core/client";
import { readCookie } from "@ownside/core/cookies";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { attentiveCookies, inSeconds } from "./cookies.js";
import type { Cookies } from "./cookies.js";
import type { AttentiveCreative, CreativeCategory } from "./creative-api.js";
import type { CreativeMessage } from "./creative-message.js";
import {
  debounce,
  scrollState,
  throttle,
  watchPointer,
  watchTouch,
} from "./exit-intent.js";
import { createPageLock, createPageShield, initialOrder } from "./page-lock.js";
import { asText, leadingNumber, lookup } from "./page-values.js";
import type { AttentiveSettings, AttentiveSiteRules } from "./settings.js";

/** Marks on the performance timeline, by the names that Attentive uses. */
export const marks = {
  core: "attn.tag-core.loaded",
  creatives: "attn.tag-creatives.loaded",
  fetched: "attn.fetch-creatives.end",
  fetching: "attn.fetch-creatives.start",
} as const;
const exitName = "__attn_exit_intent_triggered";

const names = {
  "live-sms": {
    frame: "attentive_live_sms_creative",
    overlay: "attentive_live_sms_overlay",
    title: "Get real-time support via SMS",
  },
  marketing: {
    frame: "attentive_creative",
    overlay: "attentive_overlay",
    title: "Sign Up via Text for Offers",
  },
};

interface MailPage extends Window {
  triggermail?: { persist?: { read_prop?: (name: string) => string } };
}
/** IDs that other vendors gave this visitor. */
export const vendorIds = () => {
  // SAFETY: Every member is optional and is checked before use.
  const mail = (window as MailPage).triggermail?.persist;
  const ids: Fields[] = [
    { id: lookup("ShopifyAnalytics.meta.page.customerId"), vendor: 0 },
    {
      id: new URLSearchParams(location.search).get("utm_klaviyo_id"),
      vendor: 1,
    },
    { id: readCookie("__attentive_client_user_id"), vendor: 2 },
    {
      id:
        mail?.read_prop?.("distinct_id") ??
        readCookie("__attentive_bluecore_id"),
      vendor: 7,
    },
    ...listOf(parseValue(readCookie("__attentive_custom_ids")))
      .filter((entry) => isFields(entry))
      .map(({ name, value }) => ({ id: value, name, vendor: 6 })),
  ];
  const known = ids.filter(({ id }) => id);
  return known.length > 0 ? known : null;
};

const first = (name: string) =>
  performance.getEntriesByName(name, "mark")[0]?.startTime;
const timings = (settings: AttentiveSettings) => {
  const fetches = [marks.fetching, marks.fetched].map(
    (name) => performance.getEntriesByName(name, "mark").length
  );
  if (!settings.lt && !settings.esms && fetches.some((total) => total > 1)) {
    return {};
  }
  return {
    ...(!settings.lt &&
      !settings.esms && {
        fetchCreativesEnd: first(marks.fetched),
        fetchCreativesStart: first(marks.fetching),
      }),
    tagCreativesLoaded: first(marks.creatives),
    tagLoaded: first(marks.core),
  };
};

/** What the page tells a creative about itself. */
export const overlayData = (settings: AttentiveSettings) => ({
  attentiveCookies: attentiveCookies(),
  clientWidth: document.documentElement.clientWidth,
  performanceMetrics: timings(settings),
  vendorIDs: vendorIds(),
});

const isSafariOnIos = () =>
  /iPhone|iPad|iPod/u.test(navigator.userAgent) &&
  /Safari/u.test(navigator.userAgent);
const isSmallPhone = () =>
  /mobi|iphone|ipod|android/iu.test(navigator.userAgent) &&
  !/tablet|ipad/iu.test(navigator.userAgent) &&
  window.screen.width <= 480;

const setStyles = (node: HTMLElement, styles: Value) => {
  const plain = Object.entries(fieldsOf(styles)).filter(
    ([, value]) => isText(value) || isNumber(value)
  );
  Object.assign(node.style, Object.fromEntries(plain));
};

const buildFrame = (
  category: CreativeCategory,
  rules: AttentiveSiteRules,
  settings: AttentiveSettings
) => {
  const known = names[category];
  const overlay = document.createElement("div");
  overlay.id = known.overlay;
  setStyles(overlay, {
    bottom: "0",
    height: "0",
    left: "0",
    position: "fixed",
    width: "100vw",
  });
  overlay.style.setProperty("z-index", initialOrder(rules, settings));
  overlay.style.setProperty("color-scheme", "none");
  const frame = document.createElement("iframe");
  frame.id = known.frame;
  frame.title = settings.iframeTitle || known.title;
  frame.referrerPolicy = "origin";
  setStyles(frame, {
    border: "0",
    bottom: "0",
    height: "0",
    opacity: "0",
    overflow: "hidden",
    position: "absolute",
    transition: "opacity 500ms",
    visibility: "hidden",
    width: "100%",
  });
  rules.IFRAME_CLASS?.(frame);
  overlay.append(frame);
  return { frame, overlay };
};

const covers = ({ layout, pageType }: CreativeMessage) =>
  pageType !== "bubble" && layout !== "partial";

export interface FrameOptions {
  category: CreativeCategory;
  cookies: Cookies;
  rules: AttentiveSiteRules;
  settings: AttentiveSettings;
  signal: AbortSignal;
}

/**
 * Show a creative in a frame. Attentive's page draws it in its own origin and talks
 * to this one with messages. No code of that page runs here.
 */
export class CreativeFrame {
  creative: AttentiveCreative | undefined;
  readonly frame: HTMLIFrameElement;
  private readonly options: FrameOptions;
  private readonly overlay: HTMLElement;
  private readonly lock: ReturnType<typeof createPageLock>;
  private readonly shield: ReturnType<typeof createPageShield>;
  /** Ends with the creative that is on screen. */
  private view: AbortController | undefined;
  private container: Element | undefined;
  private modal = false;
  private opened = false;
  private repaint = false;
  private resting = 0;
  private lastFocus: HTMLElement | undefined;

  constructor(options: FrameOptions) {
    this.options = options;
    const { category, rules, settings, signal } = options;
    const { frame, overlay } = buildFrame(category, rules, settings);
    this.frame = frame;
    this.overlay = overlay;
    this.lock = createPageLock(overlay, rules, settings);
    this.shield = createPageShield(overlay);
    if (rules.ADA_COMPLIANT) {
      window.addEventListener(
        "keydown",
        ({ key }) => {
          if (key === "Escape") {
            this.hide();
          }
        },
        { signal }
      );
      this.rememberFocus();
    }
    signal.addEventListener("abort", () => this.hide(), { once: true });
  }

  /** Whether the frame was loaded without being shown. */
  hidden = false;
  /** The site of Attentive from which the creative last sent a message. */
  site: string | undefined;

  show(creative: AttentiveCreative, hidden: boolean) {
    const { rules, signal } = this.options;
    if (this.hidden) {
      this.hidden = false;
      this.send("OVERLAY_DATA", { overlayData: this.data() });
      this.followPage();
      return;
    }
    if (this.creative) {
      this.hide();
    }
    this.creative = creative;
    this.view = new AbortController();
    this.container = rules.TOP_BAR_CONTAINER_TARGET?.(creative.creativeId);
    if (this.container) {
      this.container.append(this.frame);
    } else {
      this.overlay.append(this.frame);
      document.body.append(this.overlay);
      if (getComputedStyle(this.overlay).textAlign === "center") {
        this.overlay.style.textAlign = "left";
      }
    }
    this.frame.addEventListener("load", () => this.greet(hidden), {
      signal: AbortSignal.any([signal, this.view.signal]),
    });
    this.frame.src = creative.contentUrl;
    if (rules.ANNOUNCE_ADA_POPUP && document.cookie.includes("attn_ada_test")) {
      document.querySelector<HTMLElement>(".attentiveButton")?.click();
    }
    this.hidden = hidden;
    if (!hidden) {
      this.followPage();
    }
  }

  hide(creativeId?: string) {
    if (
      !this.creative ||
      (creativeId && creativeId !== this.creative.creativeId)
    ) {
      return;
    }
    this.creative = undefined;
    this.site = undefined;
    this.view?.abort();
    this.opened = false;
    this.modal = false;
    this.hidden = false;
    this.frame.removeAttribute("src");
    this.frame.style.visibility = "hidden";
    this.frame.remove();
    this.overlay.remove();
    this.shield.lower();
    if (this.options.rules.ENABLE_SCROLL_BLACKLIST_SITE) {
      this.lock.free();
    } else {
      this.lock.release();
    }
  }

  open(message: CreativeMessage) {
    const { rules } = this.options;
    const { signal } = this;
    if (rules.ada !== false && covers(message)) {
      this.shield.raise();
    }
    if (rules.CUSTOM_DISABLE_OPEN_CREATIVE?.()) {
      return;
    }
    this.modal = covers(message);
    if (!this.opened) {
      this.opened = true;
      this.closeOnRotation(signal);
      window.addEventListener("focus", () => this.refocus(), { signal });
    }
    this.applyStyles(message.style);
    this.frame.style.opacity = "1";
    this.frame.style.visibility = "visible";
    if (this.modal) {
      this.lock.lock();
    } else {
      this.lock.release();
    }
    if (this.repaint) {
      later(signal, 100, () => {
        if (this.overlay.style.position === "fixed") {
          this.overlay.style.position = "relative";
          // Measuring makes Safari lay the page out again.
          this.overlay.getBoundingClientRect();
          this.overlay.style.position = "fixed";
        }
      });
    }
    this.keepAboveBanner(message.style);
    if (message.pageType !== "bubble") {
      this.focus();
    }
    this.stopScrollReports?.abort();
  }

  /** Fade out, and remove the frame when the fade is over. */
  close() {
    const { creative } = this;
    this.frame.style.opacity = "0";
    later(this.signal, 500, () => this.hide(creative?.creativeId));
    this.lastFocus?.focus();
    this.shrink();
  }

  shrink() {
    this.shield.lower();
  }

  resize({ style }: CreativeMessage) {
    this.applyStyles(style);
    this.keepAboveBanner(style);
  }

  detectExit({ creativeType, isBubbleCreative }: CreativeMessage) {
    if (isSafariOnIos()) {
      this.repaint = true;
    }
    if (isBubbleCreative && document.cookie.includes(exitName)) {
      return;
    }
    const leave = () => {
      if (!document.cookie.includes(exitName)) {
        this.options.cookies.set(exitName, "true", inSeconds(3600));
        this.send("EXIT_INTENT", { hasTriggeredExitIntent: true });
      }
    };
    if (creativeType === "DESKTOP") {
      watchPointer(this.signal, leave);
    } else if (creativeType === "ON_SITE") {
      watchTouch(
        this.signal,
        this.options.rules.CUSTOM_EXIT_INTENT_SCROLL_ELEMENT_SELECTOR,
        leave
      );
    }
  }

  private stopScrollReports: AbortController | undefined;

  private get signal() {
    return this.view?.signal ?? AbortSignal.abort();
  }

  private rememberFocus() {
    if (document.activeElement instanceof HTMLElement) {
      this.lastFocus = document.activeElement;
    }
  }

  private data() {
    return overlayData(this.options.settings);
  }

  /**
   * The only sites that may receive the visitor's data. The browser drops a message
   * when the frame shows another one, for example after a link in it was followed.
   */
  private get targets() {
    const { creative, site } = this;
    if (!creative) {
      return [];
    }
    const { origin } = new URL(creative.contentUrl, location.href);
    return [...new Set([origin, site ?? origin])];
  }
  private send(type: string, data: Fields) {
    const message = { __attentive: { data, type } };
    for (const target of this.targets) {
      this.frame.contentWindow?.postMessage(message, target);
    }
  }

  private greet(hidden: boolean) {
    const { creative } = this;
    if (!creative) {
      return;
    }
    for (const target of this.targets) {
      const { port1, port2 } = new MessageChannel();
      this.frame.contentWindow?.postMessage("__attentiveInit", target, [port2]);
      port1.postMessage({
        __attentiveConfig: {
          ...creative.config,
          overlayData: hidden ? undefined : this.data(),
        },
      });
    }
  }

  private get scroller() {
    const { CUSTOM_WINDOW_EVENTS: selector } = this.options.rules;
    return selector ? document.querySelector(selector) : null;
  }

  /** Keep the creative informed about the size and position of the page. */
  private followPage() {
    const { scroller, signal } = this;
    const target: EventTarget = scroller ?? window;
    const update = debounce(signal, 250, () =>
      this.send("OVERLAY_DATA", { overlayData: this.data() })
    );
    window.addEventListener("resize", update, { signal });
    target.addEventListener("scroll", update, { signal });
    this.stopScrollReports = new AbortController();
    const reporting = AbortSignal.any([signal, this.stopScrollReports.signal]);
    target.addEventListener(
      "scroll",
      throttle(reporting, 120, () =>
        this.send("SCROLL_DATA", { scrollData: scrollState(scroller) })
      ),
      { signal: reporting }
    );
  }

  private applyStyles(styles: Value) {
    if (!this.options.rules.IFRAME_CLASS?.(this.frame)) {
      setStyles(this.frame, styles);
    }
  }

  private focus() {
    if (!this.options.rules.CUSTOM_SKIP_FOCUS) {
      this.frame.focus();
    }
  }

  private refocus() {
    const type = this.creative?.config.creativeConfig.type;
    if (this.modal && type === "DESKTOP") {
      later(this.signal, 0, () => this.focus());
    }
  }

  private closeOnRotation(signal: AbortSignal) {
    if (isSmallPhone()) {
      window.matchMedia("(max-width: 480px)").addEventListener(
        "change",
        ({ matches }) => {
          if (!matches) {
            this.hide();
          }
        },
        { signal }
      );
    }
  }

  /** Safari's app banner pushes the bottom of the page out of view. */
  private keepAboveBanner(styles: Value) {
    const { frame, scroller, signal } = this;
    if (
      !isSafariOnIos() ||
      !document.querySelector("meta[name=apple-itunes-app]")
    ) {
      return;
    }
    const bottom = asText(fieldsOf(styles).bottom) ?? "0";
    this.resting = Math.trunc(leadingNumber(bottom));
    const settle = debounce(signal, 250, () => {
      const excess =
        Math.floor(frame.getBoundingClientRect().bottom) - window.innerHeight;
      if (frame.clientHeight >= document.body.clientHeight) {
        frame.style.bottom = "0";
      } else if (excess > 0) {
        frame.style.bottom = `${excess + this.resting}px`;
      }
    });
    const place = () => {
      frame.style.bottom = `${this.resting}px`;
      settle();
    };
    window.addEventListener("resize", place, { signal });
    (scroller ?? window).addEventListener("scroll", place, { signal });
    place();
  }
}
