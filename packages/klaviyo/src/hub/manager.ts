import { exposeGlobal } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Tracker } from "../tracker.js";
import { HubEvents } from "./bus.js";
import { HubClient } from "./client.js";
import { Cohorts } from "./cohort.js";
import { HubError } from "./hub-error.js";
import { CustomerHub } from "./hub.js";
import { writeLook } from "./look.js";
import { PageEvents } from "./page-events.js";
import { HubReporter } from "./reporter.js";
import { HubSession } from "./session.js";
import { HubSettings } from "./settings.js";
import { fillHeadlessContext } from "./shop.js";
import { showProduct } from "./shops/active-product.js";
import { createShop } from "./shops/create.js";
import type { Shop } from "./shops/shop.js";
import { styles } from "./styles.js";
import { createSay, findLocale, merchantLanguage, readTexts } from "./texts.js";
import { hubClient, previewToken } from "./visitor.js";

export interface HubOptions {
  /**
   * Show the page For You, favorites, rewards, returns and the questions. Klaviyo
   * enables this per account. Defaults to true.
   */
  personalization?: boolean;
}

/** What scripts of the merchant can do with the hub. */
export interface HubApi {
  close: () => void;
  events: PageEvents;
  /** Tells the hub which product a headless store shows. */
  hydrateProduct?: (handle: string) => Promise<Fields | null>;
  getActiveConversationId: () => string | null;
  open: (path?: string) => void;
  openConcierge: (query: string) => void;
  openConciergeObjective: (id: string) => void;
  sendChatMessage: (text: string) => void;
  sendConversationContext: (context: Fields) => void;
}
type Host = Window & { customerHubApi?: HubApi };

/** Wait until the page has come this far. */
const whenAtLeast = (signal: AbortSignal, states: DocumentReadyState[]) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const look = () => {
    if (states.includes(document.readyState)) {
      resolve(null);
    }
  };
  document.addEventListener("readystatechange", look, { signal });
  look();
  return promise;
};

/** Reads the settings of the account and starts its Customer Hub. */
export class HubManager {
  private readonly events = new HubEvents();
  private readonly options: HubOptions;
  private readonly signal: AbortSignal;
  private readonly tracker: Tracker;

  constructor(tracker: Tracker, signal: AbortSignal, options: HubOptions) {
    this.options = options;
    this.signal = signal;
    this.tracker = tracker;
  }

  private async read(session: HubSession, locale: string) {
    const { signal, tracker } = this;
    const client = new HubClient(tracker, session, signal);
    const { account } = client;
    const token = previewToken();
    const call = { service: "public" } as const;
    const [data, localized, texts] = await Promise.all([
      token
        ? client.ask(
            `customer-hub/preview/settings/${account}?${new URLSearchParams({ preview_token: token })}`
          )
        : client.ask(`settings/${account}`, call),
      client
        .ask(`l10n/${account}/${merchantLanguage(locale)}`, call)
        .catch((): Value => undefined),
      readTexts(signal, locale),
    ]);
    return {
      settings: new HubSettings(
        fieldsOf(data),
        fieldsOf(localized),
        this.options.personalization !== false
      ),
      texts,
    };
  }

  async start() {
    const { signal } = this;
    try {
      await this.boot();
    } catch (error) {
      // Without settings there is no hub. The rest of Klaviyo works without it.
      if (!signal.aborted && !(error instanceof HubError)) {
        console.error(error);
      }
    }
  }

  private async boot() {
    const { signal, tracker } = this;
    const locale = findLocale();
    const { settings, texts } = await this.read(
      new HubSession(tracker, true),
      locale
    );
    signal.throwIfAborted();
    const session = new HubSession(tracker, settings.usesRecognition);
    const client = new HubClient(tracker, session, signal);
    const reporter = new HubReporter(tracker, signal);
    const shop = createShop(signal, settings);
    const cohorts = new Cohorts(tracker, {
      client,
      reporter,
      session,
      settings,
      shop,
      signal,
    });
    if (settings.store === "shopify" && settings.isChatOnly(session.standing)) {
      session.dropStoreLogin();
    }
    await whenAtLeast(signal, ["complete", "interactive"]);
    if (signal.aborted) {
      return;
    }
    const say = createSay(locale, texts, {
      couponName: settings.couponName.toLowerCase(),
    });
    this.addStyles(settings);
    const place = element("div", { id: "k-hub" });
    const pageEvents = new PageEvents();
    const hub = new CustomerHub({
      client,
      cohorts,
      events: this.events,
      locale,
      pageEvents,
      place,
      reporter,
      say,
      session,
      settings,
      shop,
      signal,
      tracker,
    });
    hub.startElements();
    const cohort = await cohorts.assign();
    await whenAtLeast(signal, ["complete"]);
    if (
      signal.aborted ||
      (settings.isChatOnly(session.standing) && settings.chatIsHidden)
    ) {
      return;
    }
    hubClient(signal);
    this.expose(reporter, session, pageEvents);
    if (settings.store === "shopify_headless") {
      this.serveHeadless(settings, shop);
    }
    document.body.append(place);
    signal.addEventListener("abort", () => place.remove(), { once: true });
    hub.start(cohort);
    document.dispatchEvent(new CustomEvent("klaviyo-customer-hub-loaded"));
  }

  private addStyles(settings: HubSettings) {
    const own = new CSSStyleSheet();
    own.replaceSync(styles);
    const look = new CSSStyleSheet();
    look.replaceSync(writeLook(settings));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, own, look];
    this.signal.addEventListener(
      "abort",
      () => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (sheet) => sheet !== own && sheet !== look
        );
      },
      { once: true }
    );
  }

  /** The site of a headless store cannot tell the hub about itself as a theme does. */
  private serveHeadless(settings: HubSettings, shop: Shop) {
    const { signal } = this;
    signal.addEventListener("abort", fillHeadlessContext(settings), {
      once: true,
    });
    const { customerHubApi }: Host = window;
    if (customerHubApi) {
      customerHubApi.hydrateProduct = (handle) => showProduct(shop, handle);
    }
  }

  /** Give the page its own controls of the hub. */
  private expose(
    reporter: HubReporter,
    session: HubSession,
    pageEvents: PageEvents
  ) {
    const { events, signal } = this;
    const count = (metric: string) => reporter.countCall(metric);
    const host: Host = window;
    const restore = exposeGlobal(host, "customerHubApi", {
      close() {
        events.send({ isOpen: false, type: "open" });
        count("close");
      },
      events: pageEvents,
      getActiveConversationId: () => session.ticket ?? null,
      open(path) {
        events.send(
          path ? { path, type: "navigation" } : { isOpen: true, type: "open" }
        );
        count("open");
      },
      openConcierge(query) {
        events.send({ query, type: "concierge" });
        count("openConcierge");
      },
      openConciergeObjective(id) {
        events.send({ id, type: "concierge-objective" });
        count("openConciergeObjective");
      },
      sendChatMessage(text) {
        events.send({ text, type: "chat-message" });
        count("sendChatMessage");
      },
      sendConversationContext(context) {
        events.send({ context, type: "conversation-context" });
        count("sendConversationContext");
      },
    });
    signal.addEventListener("abort", restore, { once: true });
  }
}
