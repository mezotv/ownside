import type { Fields, Value } from "@ownside/core/values";
import { isDate, isNumber, isText } from "@ownside/core/values";

import type { Tracker } from "../tracker.js";
import { Account } from "./account.js";
import type { HubEvent, HubEvents } from "./bus.js";
import { cartOf } from "./cart.js";
import { Conversation } from "./chat/conversation.js";
import type { HubClient } from "./client.js";
import type { Cohort, Cohorts } from "./cohort.js";
import { Guide } from "./concierge/guide.js";
import { GuideWindow } from "./concierge/window.js";
import type { Hub, ToastOptions } from "./context.js";
import { Drawer } from "./drawer.js";
import { FavoriteList } from "./favorites.js";
import { Launcher } from "./launcher.js";
import { watchLinks } from "./links.js";
import { Loyalty } from "./loyalty.js";
import type { PageEvents } from "./page-events.js";
import { listRoutes } from "./pages/list.js";
import { askInChat } from "./questions.js";
import type { HubReporter } from "./reporter.js";
import { Router } from "./router.js";
import type { Entry } from "./router.js";
import { findRoute, readHash } from "./routes.js";
import type { Route } from "./routes.js";
import { watchScroll } from "./scroll.js";
import type { HubSession } from "./session.js";
import type { HubSettings } from "./settings.js";
import { hasShopContext, shopCustomer } from "./shop.js";
import { watchCart } from "./shops/cart-watch.js";
import { watchCoupons } from "./shops/salesforce-codes.js";
import type { Shop } from "./shops/shop.js";
import { SmsConsent } from "./sms.js";
import { HubStore } from "./store.js";
import type { Say } from "./texts.js";
import { Toasts } from "./toasts.js";
import { isPreview } from "./visitor.js";
import { startContentBlocks } from "./widgets/blocks.js";
import { startFaqWidget } from "./widgets/faq.js";
import { startFavoriteButtons } from "./widgets/favorites.js";
import { startIntegrations } from "./widgets/integrations.js";
import { startGuideElements } from "./widgets/objectives.js";

export interface HubParts {
  client: HubClient;
  cohorts: Cohorts;
  events: HubEvents;
  locale: string;
  pageEvents: PageEvents;
  place: HTMLElement;
  reporter: HubReporter;
  say: Say;
  session: HubSession;
  settings: HubSettings;
  shop: Shop;
  signal: AbortSignal;
  tracker: Tracker;
}

/** Everything the visitor sees of the Customer Hub, and how its parts work together. */
export class CustomerHub implements Hub {
  readonly account: Account;
  readonly chat: Conversation;
  readonly client: HubClient;
  readonly events: HubEvents;
  readonly favorites: FavoriteList;
  readonly guide: Guide;
  readonly locale: string;
  readonly loyalty: Loyalty;
  readonly reporter: HubReporter;
  readonly say: Say;
  readonly session: HubSession;
  readonly settings: HubSettings;
  readonly shop: Shop;
  readonly signal: AbortSignal;
  readonly sms: SmsConsent;
  readonly store: HubStore;
  readonly tracker: Tracker;
  private cohort: Cohort = { isVisible: false };
  private readonly cohorts: Cohorts;
  private readonly drawer: Drawer;
  private readonly guideWindow: GuideWindow;
  private hasAskedConsent = false;
  private hasAskedStore = false;
  private isRunning = false;
  private isWaiting = false;
  private readonly launcher: Launcher;
  private links: ReturnType<typeof watchLinks> | undefined;
  private readonly pageEvents: PageEvents;
  private person: string;
  private readonly router: Router;
  private readonly routes: Route[];
  private readonly toasts: Toasts;

  constructor(parts: HubParts) {
    this.client = parts.client;
    this.cohorts = parts.cohorts;
    this.events = parts.events;
    this.locale = parts.locale;
    this.pageEvents = parts.pageEvents;
    this.reporter = parts.reporter;
    this.say = parts.say;
    this.session = parts.session;
    this.settings = parts.settings;
    this.shop = parts.shop;
    this.signal = parts.signal;
    this.tracker = parts.tracker;
    this.store = new HubStore(
      this.client,
      this.session,
      this.settings,
      this.shop
    );
    this.chat = new Conversation(this);
    this.loyalty = new Loyalty(this);
    this.favorites = new FavoriteList(this);
    this.guide = new Guide(this);
    this.guideWindow = new GuideWindow(this, this.guide);
    this.sms = new SmsConsent(this.client.account, this.settings, this.store);
    this.account = new Account(this.tracker, this.signal, {
      client: this.client,
      keepFavorites: () => this.favorites.keepGuestList(),
      locale: this.locale,
      reporter: this.reporter,
      session: this.session,
      settings: this.settings,
      shop: this.shop,
    });
    this.person = this.whoIsIt();
    this.toasts = new Toasts(
      this.signal,
      this.say("customerHub.aria.label.closeDialog")
    );
    this.routes = listRoutes(this.settings);
    this.router = new Router({
      onChange: (before) => this.showPage(before),
      start: readHash() ?? "/",
      transform: (path) => this.allow(path),
      writesAddress: true,
    });
    const isChatOnly = () => this.isChatOnly;
    const hasNews = () => this.chat.hasNews;
    this.launcher = new Launcher(parts.place, {
      hub: this,
      isChatOnly,
      isShown: () => this.showsLauncher,
      open: (path) => this.open(path),
    });
    this.drawer = new Drawer({
      hasNews,
      hub: this,
      isChatOnly,
      isWaiting: () => this.isWaiting,
      readFallback: () => this.launcher.button,
      router: this.router,
      routes: this.routes,
    });
  }

  readonly formatDate = (
    value: Value,
    options?: Intl.DateTimeFormatOptions
  ) => {
    const date = isDate(value)
      ? value
      : new Date(isNumber(value) || isText(value) ? value : Number.NaN);
    return Number.isNaN(date.getTime())
      ? ""
      : new Intl.DateTimeFormat(this.locale, options).format(date);
  };
  readonly formatMoney = (amount: Value, currency: Value) => {
    if (amount === null || amount === undefined || amount === "") {
      return "";
    }
    try {
      return new Intl.NumberFormat(this.locale, {
        currency: isText(currency) && currency ? currency : this.shop.currency,
        style: "currency",
      }).format(Number(amount));
    } catch (error) {
      if (error instanceof RangeError) {
        return String(amount);
      }
      throw error;
    }
  };

  private get isChatOnly() {
    return this.settings.isChatOnly(this.session.standing);
  }
  get isVisible() {
    return this.cohort.isVisible;
  }
  get isOpen() {
    return this.drawer.isOpen;
  }

  get path() {
    return this.router.current.path;
  }

  private get showsLauncher() {
    const { session, settings } = this;
    const { standing } = session;
    if (this.isChatOnly) {
      return (
        this.isVisible &&
        settings.showsLauncherTo(standing) &&
        settings.showsChatTo(standing)
      );
    }
    return (
      (this.isVisible || isPreview()) &&
      (settings.replacesLinks || isPreview()) &&
      settings.showsLauncherTo(standing) &&
      (!settings.isShopify || hasShopContext())
    );
  }

  /** Hubs with only a chat, or without personal pages, have fewer paths. */
  private allow(path: string) {
    if (this.isChatOnly) {
      return ["/chat", "/checkOTP"].includes(path) ? path : "/chat";
    }
    if (path === "/" && !this.settings.isPersonal) {
      return "/orders";
    }
    return findRoute(this.routes, path) ? path : "/";
  }

  private whoIsIt() {
    const { fingerprint, standing } = this.session;
    return `${standing} ${fingerprint ?? ""}`;
  }

  /** Fill the elements that merchants put into their pages. They need no launcher. */
  startElements() {
    this.session.onChange(this.signal, () => {
      if (this.isRunning) {
        void this.changePerson();
      } else {
        this.store.reset();
      }
    });
    startContentBlocks(this);
    startIntegrations(this);
    startGuideElements(this);
  }

  start(cohort: Cohort) {
    this.cohort = cohort;
    this.isRunning = true;
    const { session, settings, signal } = this;
    this.links = watchLinks(signal, {
      isChatOnly: () => this.isChatOnly,
      isVisible: () => this.isVisible,
      open: () => this.open(),
      settings,
      signOut: () => session.signOut(),
    });
    this.updateLauncher();
    window.addEventListener("popstate", () => this.followAddress(), { signal });
    this.listen();
    this.watchStore();
    this.chat.start();
    startFaqWidget(this);
    startFavoriteButtons(this);
    watchScroll(signal, this.settings, this.events);
    for (const query of this.sms.queries) {
      query.watch(signal, () => this.askConsent());
    }
    if (this.isVisible && readHash()) {
      this.reveal();
    }
  }

  /** What the button shows about visitors whom Klaviyo knows. */
  private warm() {
    const { session, settings, store } = this;
    if (session.standing === "guest" || !settings.isPersonal) {
      return;
    }
    if (settings.sells) {
      void store.get("cartPopover").load();
    }
    for (const name of [
      "favorites",
      "recentOrders",
      "recentlyViewed",
    ] as const) {
      void store.get(name).load();
    }
  }

  private updateLauncher() {
    this.launcher.update(false);
    if (this.launcher.button) {
      this.warm();
    }
  }

  private watchStore() {
    const { events, settings, signal } = this;
    if (settings.hasCart) {
      watchCart(signal, (change) =>
        events.send({ isNew: change === "add", type: "cart-changed" })
      );
    }
    if (settings.store === "sfcc") {
      watchCoupons(signal, () => {
        const cart = cartOf(this);
        if (cart.isUsed) {
          void cart.refresh();
        }
      });
    }
  }

  private listen() {
    const { events, signal } = this;
    events.listen(signal, (event) => {
      if (event.type === "open") {
        if (event.isOpen) {
          this.open();
        } else {
          this.close();
        }
      } else if (event.type === "navigation") {
        this.open(event.path, event.data);
      } else if (event.type === "chat-message" && this.isVisible) {
        void this.chat.say(event.text);
        this.open("/chat");
      } else if (event.type === "faq" && this.isVisible) {
        this.showQuestion(event.faq);
      } else if (event.type === "conversation-context") {
        this.chat.addContext(event.context);
      } else if (event.type === "cart-added") {
        this.noteCart(event);
      } else if (event.type === "cart-changed") {
        this.followCart(event.isNew);
      } else if (event.type === "concierge" && this.isVisible) {
        const query = event.query.trim();
        if (query) {
          void this.guideWindow.open({ query });
        }
      } else if (event.type === "concierge-objective" && this.isVisible) {
        const objective = event.id.trim();
        if (objective) {
          void this.guideWindow.open({ objective });
        }
      }
    });
    this.favorites.onChange = ({ id }, isFavorite) => {
      this.pageEvents.dispatch({
        productId: id,
        type: isFavorite ? "favorite" : "unfavorite",
      });
    };
  }

  /** Show the cart after the page put something into it. */
  private followCart(isNew: boolean) {
    if (isNew && this.isVisible) {
      const leads = !this.drawer.isOpen && this.path !== "/cart";
      this.open(leads ? "/cart" : undefined);
    }
  }

  /** Tell scripts of the merchant about products that the hub put into the cart. */
  private noteCart({ isShown, lines }: HubEvent & { type: "cart-added" }) {
    this.pageEvents.dispatch({
      items: lines,
      type: isShown ? "addtocart_v2" : "addtocart",
    });
    const cart = cartOf(this);
    if (cart.isUsed) {
      void cart.refresh();
    }
  }

  /** Send a question from the page to the chat, or show its answer. */
  private showQuestion(faq: Fields) {
    if (this.settings.showsChatTo(this.session.standing) && this.chat.canChat) {
      void askInChat(this, faq);
      this.open("/chat", { hideTabs: true });
    } else {
      this.open("/faq", { faq });
    }
  }

  private followAddress() {
    const path = readHash();
    if (path && this.isVisible) {
      if (this.allow(path) !== this.router.current.path) {
        this.router.go(path);
      }
      this.reveal();
    } else {
      this.hide();
    }
  }

  /** Open the hub, with another page when a path is given. */
  open(path?: string, data?: Fields) {
    if (!this.isVisible) {
      return;
    }
    if (path) {
      this.router.go(path, data);
    }
    this.reveal();
  }

  private reveal() {
    this.reporter.track("Opened Customer Hub", {});
    const person = this.whoIsIt();
    if (person !== this.person) {
      this.person = person;
      this.store.reset();
    }
    if (!this.drawer.isOpen) {
      this.hasAskedConsent = false;
      this.hasAskedStore = false;
      this.askStore();
      this.guard();
      this.drawer.open();
      this.launcher.update(true);
      this.askConsent();
    }
  }

  close() {
    if (this.drawer.isOpen) {
      history.pushState(undefined, "", location.pathname + location.search);
    }
    this.hide();
  }

  private hide() {
    if (this.drawer.isOpen) {
      this.drawer.close();
      this.launcher.update(false);
      this.launcher.bounce();
    }
  }

  private get route() {
    return findRoute(this.routes, this.router.current.path)?.route;
  }

  /** Guests do not see the pages of customers. */
  private guard() {
    if (this.route?.isPrivate && !this.session.token) {
      this.router.detour("/", {}, true);
      return true;
    }
    return false;
  }

  private showPage(before?: Entry) {
    if (!this.drawer.isOpen || !this.guard()) {
      this.drawer.show(before);
    }
  }

  private async changePerson() {
    this.person = this.whoIsIt();
    this.store.reset();
    this.chat.restart();
    if (this.drawer.isOpen) {
      this.hasAskedStore &&= !this.session.token;
      if (!this.route?.isSteady) {
        this.showPage();
      }
      this.askConsent();
    } else {
      this.updateLauncher();
    }
    this.links?.update();
    if (this.account.isLeaving) {
      return;
    }
    this.cohort = await this.cohorts.assign();
    if (this.signal.aborted) {
      return;
    }
    if (!this.isVisible) {
      this.close();
    }
    if (!this.drawer.isOpen) {
      this.updateLauncher();
    }
    this.links?.update();
  }

  /** Ask once per opening for consent to text messages. */
  private askConsent() {
    if (!this.drawer.isOpen || !this.session.token) {
      return;
    }
    this.sms.load();
    if (!this.hasAskedConsent && this.sms.isDue) {
      this.hasAskedConsent = true;
      this.router.detour("/sms-consent");
    }
  }

  /** Stores that log their customers in give the hub a session too. */
  private askStore() {
    const { session, settings } = this;
    if (settings.usesCodes || this.hasAskedStore || this.account.isLeaving) {
      return;
    }
    if (session.token && !session.isEnding) {
      return;
    }
    this.hasAskedStore = true;
    this.isWaiting = !session.token && Boolean(shopCustomer());
    void this.finishStoreLogin(
      session.token ? "auto_login_token_expiring_soon" : "auto_login_token"
    );
  }

  private async finishStoreLogin(tag: string) {
    await this.signInAtStore(tag);
    if (this.session.token && this.settings.sells) {
      void this.store.get("cartPopover").load();
    }
    if (this.isWaiting) {
      this.isWaiting = false;
      this.showPage();
    }
  }

  async signInAtStore(tag: string) {
    const { email, isRefused } = await this.account.signInAtStore(tag, true);
    if (this.signal.aborted || !this.drawer.isOpen) {
      return;
    }
    if (email) {
      this.router.detour("/checkOTP", { email }, true);
    } else if (isRefused) {
      location.assign(this.shop.logoutLink);
    }
  }

  back() {
    if (this.router.canGoBack) {
      this.router.back();
    } else {
      this.router.replace(this.route?.backTo ?? "/");
    }
  }
  detour(path: string, data?: Fields, isForced?: boolean) {
    this.router.detour(path, data, isForced);
  }
  go(path: string, data?: Fields) {
    this.router.go(path, data);
  }
  replace(path: string, data?: Fields) {
    this.router.replace(path, data);
  }
  resume(data: Fields) {
    this.router.resume(data);
  }

  toast(text: string, options?: ToastOptions) {
    this.toasts.show(text, options);
  }
}
