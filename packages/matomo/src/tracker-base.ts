import { isFields, isText } from "@ownside/core/values";

import { Attribution, ignoresReferrer } from "./attribution.js";
import { BrowserFeatures } from "./browser-features.js";
import { ConsentState } from "./consent-state.js";
import { CookieJar } from "./cookie-jar.js";
import { CustomValues } from "./custom-values.js";
import { Ecommerce, hasContent } from "./ecommerce.js";
import { PageTiming } from "./page-timing.js";
import type { Page } from "./page.js";
import { RequestQueue } from "./request-queue.js";
import { Sender } from "./sender.js";
import { createSettings } from "./settings.js";
import type { Tracker } from "./tracker.js";
import type { CustomData, Done, Label, Title } from "./types.js";
import { encode, matchesReferrer } from "./url.js";
import { Visitor } from "./visitor.js";

const isTitleElement = (title: Title): title is { text: string } =>
  Object(title) === title;
const isDimension = /^dimension(?<id>\d+)$/u;

/** Move custom dimensions out of the data of one request. */
const splitDimensions = (data: CustomData | undefined) => {
  const handled = new Set<string>();
  if (!data) {
    return { handled, parameters: "", rest: undefined };
  }
  let parameters = "";
  const rest = Object.entries(data).filter(([name, value]) => {
    const id = isDimension.exec(name)?.groups?.id;
    if (id === undefined) {
      return true;
    }
    handled.add(String(Number(id)));
    parameters += `&${name}=${encode(String(value))}`;
    return false;
  });
  return { handled, parameters, rest: Object.fromEntries(rest) };
};

/** The parts of a tracker and the request that they produce together. */
export abstract class TrackerBase {
  protected readonly attribution: Attribution;
  protected readonly consent: ConsentState;
  protected readonly custom: CustomValues;
  protected readonly features: BrowserFeatures;
  protected readonly jar: CookieJar;
  protected readonly page: Page;
  protected readonly queue: RequestQueue;
  protected readonly sender: Sender;
  protected readonly settings;
  protected readonly shop = new Ecommerce();
  protected readonly timing = new PageTiming();
  protected readonly visitor: Visitor;
  /** The package's option denies consent, and the visitor has not decided yet. */
  protected undecided: boolean;

  protected constructor(page: Page, trackerUrl: string, siteId: Label) {
    this.page = page;
    this.undecided = page.undecided;
    this.settings = createSettings(trackerUrl, siteId);
    this.jar = new CookieJar(this.settings, page.signal);
    this.consent = new ConsentState(page, this.jar, () => this.self);
    this.features = new BrowserFeatures(() => {
      if (!page.signal.aborted) {
        this.sender.releaseForHints();
      }
    });
    this.sender = new Sender(
      page,
      this.settings,
      this.consent,
      this.features,
      () => this.onSent()
    );
    this.custom = new CustomValues(this.jar);
    this.visitor = new Visitor(this.settings, this.jar, this.features);
    this.attribution = new Attribution(this.settings, this.jar, this.consent);
    const id = page.count("tracker");
    this.queue = new RequestQueue(page, this.sender, id);
    page.run("run", {}, (_name, hook) => hook);
    page.whenLoaded(() => {
      page.later(0, () => {
        this.timing.loaded = true;
      });
    });
    page.plugins.set(`TrackerVisitorIdCookie${id}`, {
      unload: () => this.#leave(),
    });
  }

  /** The complete tracker, for plugins and event handlers. */
  protected abstract get self(): Tracker;
  protected abstract onSent(): void;

  /** Delete the visitor's cookies, unless the visitor still has to decide. */
  protected clearCookies() {
    if (!this.undecided) {
      this.jar.removeOwned();
    }
  }

  /** Keep the visitor and campaign when the page closes before any request. */
  #leave() {
    if (this.features.waiting) {
      this.features.stopWaiting();
      this.sender.releaseForHints();
    }
    if (this.sender.started) {
      return;
    }
    if (this.consent.restricted) {
      this.consent.refresh();
    }
    this.visitor.store();
    this.attribution.detect();
  }

  get #isUntracked() {
    const { doNotTrack, fileTracking } = this.settings;
    return (
      doNotTrack ||
      (!fileTracking &&
        (window.location.protocol === "file:" ||
          /^file:\/\//iu.test(this.address)))
    );
  }

  protected get address() {
    return this.settings.customUrl || this.settings.href;
  }

  #pageParameters() {
    const { referrer } = this.settings;
    const now = new Date();
    const hidden =
      !referrer ||
      ignoresReferrer(this.address) ||
      matchesReferrer(referrer, this.settings.excludedReferrers);
    return [
      `&idsite=${this.settings.siteId}&rec=1`,
      `&r=${String(Math.random()).slice(2, 8)}`,
      `&h=${now.getHours()}&m=${now.getMinutes()}&s=${now.getSeconds()}`,
      `&url=${encode(this.attribution.clean(this.address))}`,
      hidden ? "" : `&urlref=${encode(this.attribution.clean(referrer))}`,
    ].join("");
  }

  #dataParameters(data: CustomData | undefined) {
    const { handled, parameters, rest } = splitDimensions(data);
    const { customData } = this.settings;
    if (data && data === customData) {
      this.settings.customData = rest;
    }
    const sent =
      rest && Object.keys(rest).length > 0 ? rest : this.settings.customData;
    return [
      parameters,
      this.shop.viewParameters(),
      this.custom.dimensionParameters(handled),
      isFields(sent) ? `&data=${encode(JSON.stringify(sent))}` : "",
    ].join("");
  }

  /** Complete a request with everything that Matomo knows about the visit. */
  protected build(start: string, data?: CustomData, plugin = "") {
    this.consent.refresh();
    if (this.jar.disabled) {
      this.clearCookies();
    }
    if (this.#isUntracked) {
      return "";
    }
    if (this.settings.detectFeatures) {
      this.features.detect();
    }
    const visitor = this.visitor.read();
    const charset = document.characterSet;
    const { appendToUrl, pageViewId, process, sessionTimeout, userId } =
      this.settings;
    let request = [
      start,
      this.#pageParameters(),
      hasContent(userId) ? `&uid=${encode(userId)}` : "",
      `&_id=${visitor[1]}&_idn=${visitor[0]}`,
      charset.toLowerCase() === "utf-8" ? "" : `&cs=${encode(charset)}`,
      "&send_image=0",
      this.attribution.detect(),
      this.#dataParameters(data),
      this.custom.variableParameters(sessionTimeout),
      this.timing.takeLoaded(),
      pageViewId && `&pv_id=${pageViewId}`,
    ].join("");
    this.visitor.store(visitor);
    this.jar.writeOwn("ses", 1, sessionTimeout);
    request += this.page.run(plugin, { request, tracker: this.self });
    if (appendToUrl) {
      request += `&${appendToUrl}`;
    }
    if (this.page.installCheck) {
      request += `&tracker_install_check=${this.page.installCheck}`;
    }
    return process?.(request) ?? request;
  }

  protected track(
    start: string,
    data: CustomData | undefined,
    plugin: string,
    done?: Done
  ) {
    this.sender.send(this.build(start, data, plugin), done);
  }

  protected titleText(title?: Title) {
    const chosen = title || this.settings.title;
    const text = isTitleElement(chosen) ? chosen.text || chosen : chosen;
    return isText(text) ? text : (document.querySelector("title")?.text ?? "");
  }
}
