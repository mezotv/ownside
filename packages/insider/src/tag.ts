import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { whenParsed } from "@ownside/core/page";
import type { Fields } from "@ownside/core/values";

import { pageLocation, pageReferrer } from "./addresses.js";
import { announceEdition, createAnalytics } from "./analytics.js";
import { createArchitect } from "./architect.js";
import { createAttributes } from "./attributes.js";
import { createBus } from "./bus.js";
import { createCampaignRules } from "./campaign-rules.js";
import { createCampaignRunner } from "./campaign-runner.js";
import type { CampaignSettings } from "./campaign-settings.js";
import { createCampaigns } from "./campaigns.js";
import { createCart } from "./cart.js";
import { createCatalogUpdates } from "./catalog-updates.js";
import { createCatalog } from "./catalog.js";
import { nowSeconds } from "./clock.js";
import { createConsent } from "./consent.js";
import { createCurrencies } from "./currency.js";
import { debug, LEVEL } from "./debug.js";
import { isInForeignFrame, readDevice } from "./device.js";
import { createEurekaLogs } from "./eureka-logs.js";
import { createEurekaRequests } from "./eureka-requests.js";
import { createEurekaStorage } from "./eureka-storage.js";
import { createEurekaTracking } from "./eureka-tracking.js";
import { createEventSender } from "./events-api.js";
import { EVENTS } from "./events.js";
import { createFlow } from "./flow.js";
import type { ConsentFlow } from "./flow.js";
import { createHistory } from "./history.js";
import { createHitSender } from "./hits.js";
import { createHosts } from "./hosts.js";
import { createObjectReader } from "./insider-object.js";
import type { InsiderObject } from "./insider-object.js";
import { followLeads } from "./leads.js";
import { predictPurchase } from "./likelihood.js";
import { createLogs } from "./logs.js";
import { createMailRecommendations } from "./mail-recommendations.js";
import { createMemory } from "./memory.js";
import { createMessaging } from "./messaging.js";
import { NAMES, shortName } from "./names.js";
import { createNetwork } from "./network.js";
import { createNewsletter } from "./newsletter.js";
import { followPush } from "./opt-in.js";
import { pageTypeOf, readPageFacts } from "./page-facts.js";
import { sendPageLog } from "./page-log.js";
import { createPredictive } from "./predictive.js";
import { countProducts } from "./product-stats.js";
import { createProfile } from "./profile.js";
import { createPushClicks } from "./push-clicks.js";
import { createReporter } from "./reporter.js";
import { createSalesLogs } from "./sales-logs.js";
import { joinCustomSegments } from "./segments.js";
import { createSession } from "./session.js";
import { complete } from "./settings.js";
import type { CoreSettings } from "./settings.js";
import { followRegistration, followShop } from "./shop-events.js";
import { createShopData } from "./shop.js";
import { followSinglePage } from "./single-page.js";
import type { Site } from "./site.js";
import { createStore, read } from "./store.js";
import { createRules } from "./system-rules.js";
import { encodeText } from "./text.js";
import {
  hasOptedOut,
  locate,
  rememberOrder,
  rememberPurchase,
  rememberVisit,
} from "./visit.js";
import { createVisitor } from "./visitor.js";
import { createWorker } from "./worker.js";

/** Insider starts at most this often in one second. */
const startsPerSecond = 5;

export interface TagHost {
  /** What the visitor agreed to. Without an answer, everything is allowed. */
  flow: () => ConsentFlow | undefined;
  /** An object that an older integration set on the page. */
  legacyObject?: () => InsiderObject | undefined;
  /** The entries of the page's queue, if it has one. */
  queue: () => Fields[] | undefined;
  /** What the queue collected so far. */
  queueObject: () => InsiderObject | undefined;
}

/** Analytics consent does not cover messages and the account's own attributes. */
const reduce = (settings: CoreSettings): CoreSettings => ({
  ...settings,
  campaigns: {
    ...settings.campaigns,
    architect: [],
    architectWeb: [],
    bannerManagement: [],
    messagingSuite: [],
    webPush: [],
  },
  ...(settings.predictive && {
    predictive: { ...settings.predictive, customUserAttributes: [] },
  }),
});

/** Build the parts that stay the same while the visitor's consent lasts. */
const createPeriod = (
  signal: AbortSignal,
  settings: CoreSettings,
  host: TagHost
) => {
  const flow = createFlow(host.flow);
  const known = complete(flow.analyticsOnly ? reduce(settings) : settings);
  const shown: Record<string, CampaignSettings> = {};
  const hosts = createHosts(known);
  const reporter = createReporter(signal, {
    enabled: known.partner.sentinelEnabled,
    shown: () => Object.keys(shown),
  });
  const worker = createWorker(signal, {
    enabled: known.partner.we && read(NAMES.optOut) === null,
    parent: known.partner.ws,
    url: hosts.worker,
  });
  const store = createStore({
    essentialOnly: () => flow.essentialOnly,
    refused: (name) =>
      reporter.report(
        new Error(`GDPR incompliant data is being saved to: ${shortName(name)}`)
      ),
    worker,
  });
  const bus = createBus(reporter.report);
  const data = createObjectReader({
    legacy: () => host.legacyObject?.(),
    queue: host.queueObject,
  });
  const currencies = createCurrencies(known.misc);
  const rules = createRules({
    convert: (price, currency) =>
      currencies.convert(price, currency, currencies.preferred),
    data,
    preferredCurrency: currencies.preferred,
    report: reporter.report,
    rules: known.rules.system,
  });
  const shop = createShopData(store);
  return {
    bus,
    cart: createCart({
      bus,
      keepsPaid: known.misc.ppce,
      rules,
      shop,
      store,
    }),
    currencies,
    data,
    device: readDevice(),
    flow,
    history: createHistory(signal, flow, reporter.report),
    hosts,
    network: createNetwork(signal),
    reporter,
    rules,
    session: createSession(store),
    settings: known,
    shop,
    shown,
    store,
    visitor: createVisitor({ bus, flow, store }),
    worker,
  };
};
type Period = ReturnType<typeof createPeriod>;

const isExpectedHost = ({ settings }: Period) => {
  const { multiDomains, siteUrl } = settings.partner;
  const current = location.hostname.toLowerCase();
  if (multiDomains.some((name) => current.includes(name.toLowerCase()))) {
    return true;
  }
  const expected = URL.canParse(siteUrl)
    ? new URL(siteUrl).hostname.replace(/^www\./u, "")
    : siteUrl;
  return location.host.includes(expected);
};

const addStyle = (signal: AbortSignal, rules: string) => {
  const id = "ins-free-style";
  if (document.querySelector(`#${id}`)) {
    return;
  }
  const style = document.createElement("style");
  style.id = id;
  style.textContent = rules;
  document.body.append(style);
  signal.addEventListener("abort", () => style.remove(), { once: true });
};
const isWatched = (name: string) =>
  ["ins-category-sorting", "sp-custom-", "sp-goal-"].some((part) =>
    name.includes(part)
  );
/** Tell the campaigns about clicks on the elements that they marked. */
const followClicks = ({ bus, signal }: Site) =>
  document.addEventListener(
    "click",
    ({ target }) => {
      let element = target instanceof Element ? target : null;
      while (element && !isWatched(element.getAttribute("class") ?? "")) {
        element = element.parentElement;
      }
      if (element) {
        bus.dispatch(EVENTS.elementClick, element);
      }
    },
    { capture: true, signal }
  );

const everyCampaign = ({ campaigns }: Site["settings"]) => [
  ...campaigns.info,
  ...campaigns.custom,
  ...campaigns.designEditor,
  ...campaigns.bannerManagement,
  ...campaigns.notificationCenter,
  ...campaigns.architect,
  ...campaigns.messagingSuite,
  ...campaigns.architectWeb,
];

/** Run the tag for one page view. A new page view starts it again. */
const createCycle = (site: Site, host: TagHost) => {
  for (const id of Object.keys(site.shown)) {
    Reflect.deleteProperty(site.shown, id);
  }
  const { bus, settings, signal, store } = site;
  const campaigns = createCampaigns({
    builders: settings.campaignBuilders,
    bus,
    list: everyCampaign(settings),
    store,
  });
  const campaignRules = createCampaignRules(
    settings.rules.campaign,
    site.reporter.report
  );
  let isRepeatedOrder = false;
  const hits = createHitSender(site, {
    isRepeatedOrder: () => isRepeatedOrder,
  });
  const logs = createLogs(site, campaigns);
  const events = createEventSender(site);
  const predictive = createPredictive(site);
  const analytics = createAnalytics(site, campaigns);
  const profile = createProfile(site, {
    campaigns,
    facts: () =>
      readPageFacts({
        currencies: site.currencies,
        data: site.data,
        listsProducts: settings.partner.lpvpucds ?? false,
        rules: site.rules,
        shop: site.shop,
      }),
    hits,
    predictive,
  });
  const catalog = createCatalog(site, hits);
  const architect = createArchitect(site, { analytics, campaigns, logs });
  const runner = createCampaignRunner(site, {
    architect,
    campaigns,
    events,
    logs,
    profile,
    rules: campaignRules,
  });
  const eurekaStorage = createEurekaStorage(site, campaigns);
  const search = {
    logs: createEurekaLogs(site, campaigns, logs, eurekaStorage),
    requests: createEurekaRequests(site, campaigns, runner.segments),
  };
  const searchEvents = createEurekaTracking(site, {
    requests: search.requests,
    segments: runner.segments,
    storage: eurekaStorage,
    traces: site.memory.traces,
  });
  const newsletter = createNewsletter(site, logs);
  const mailRecommendations = createMailRecommendations(site, logs);
  const messaging = createMessaging(site, { architect, campaigns, logs });
  const pushClicks = createPushClicks(site, logs);
  const logSales = createSalesLogs(site, campaigns, logs);
  const storeSales = () => {
    if (site.rules("isOnAfterPaymentPage") && !isRepeatedOrder) {
      messaging.sell();
      pushClicks.sell();
      architect.sell();
      mailRecommendations.sell();
      logSales();
      newsletter.sell();
    }
  };
  const follow = () => {
    site.session.start();
    followClicks(site);
    site.worker.whenReady(() => runner.addSessions());
    runner.follow();
    site.cart.listen(signal);
    followLeads(site, campaigns, profile);
    bus.on(signal, EVENTS.successHit, storeSales);
    if (settings.hasSearch && site.rules("isOnAfterPaymentPage")) {
      search.logs.follow();
    }
    bus.on<Fields>(signal, EVENTS.logSent, ({ salesType }) => {
      if (salesType === "sa-co") {
        predictive.purchased();
      }
    });
    analytics.start();
  };
  return {
    analytics,
    campaignRules,
    campaigns,
    catalog,
    events,
    hits,
    logs,
    profile,
    run() {
      rememberVisit(site);
      settings.siteCode?.();
      addStyle(signal, settings.partner.fs ?? "");
      follow();
      predictive.load();
      if (!site.flow.analyticsOnly) {
        createAttributes(site).save();
        followPush(site, logs, pushClicks);
      }
      bus.dispatch(EVENTS.apiInitialized);
      catalog.start();
      debug("API Initialized.");
      isRepeatedOrder = rememberOrder(site);
      joinCustomSegments(site, campaignRules, logs);
      architect.rememberAddress();
      runner.start();
      locate(site);
      followRegistration(site, events);
      profile.start();
      runner.announce();
      pushClicks.remember();
      newsletter.remember();
      messaging.remember();
      countProducts(site);
      if (settings.hasSearch) {
        void quietly(search.logs.viewed());
      }
      mailRecommendations.remember();
      site.rules("triggerCartButton");
      site.rules("triggerWishlistButton");
      if (settings.partner.dataCollectStatus && site.rules("isOnProductPage")) {
        site.rules("spAddToCart");
      }
      if (site.rules("isOnAfterPaymentPage")) {
        analytics.purchase();
        rememberPurchase(site);
      }
      followShop(site, events);
      predictPurchase(site, hits);
      store.set(NAMES.partnerName, settings.partner.pName);
      sendPageLog(site, host.queue);
      if (!settings.partner.dataCollectStatus) {
        storeSales();
      }
    },
    runner,
    search,
    searchEvents,
    updates: createCatalogUpdates(catalog),
  };
};
export type Cycle = ReturnType<typeof createCycle>;

/** Tell Insider that the visitor does not agree. Nothing else is sent. */
const refuse = (site: Site) =>
  site.network.post(site.hosts.hit, {
    body: encodeText(
      JSON.stringify(
        Object.fromEntries([
          ["version", "1.0"],
          ["partner_name", site.settings.partner.pName],
          ["user_id", site.visitor.get()],
          ["event", "user"],
          ["gdpr_optin", false],
          ["referrer", pageReferrer()],
          ["current_url", pageLocation()],
          ["page_type", pageTypeOf(site.rules)],
          ["from", "updateOptIn"],
        ])
      )
    ),
  });

export interface RunningTag {
  cycle: Cycle;
  site: Site;
}

const warn = (message: string) => debug(message, LEVEL.warning);

/** Insider's tag for one account. */
export class Tag {
  readonly #settings: CoreSettings;
  readonly #host: TagHost;
  readonly memory = createMemory();
  /** Runs when the tag can receive the commands of the page's queue. */
  onReady: (() => void) | undefined;
  readonly #waiting: ((running: RunningTag) => void)[] = [];
  #cycle: AbortController | undefined;
  #followsRestarts = false;
  #hasCart = false;
  #isReady = false;
  #outer: AbortSignal | undefined;
  #period: Period | undefined;
  #running: RunningTag | undefined;

  constructor(settings: CoreSettings, host: TagHost) {
    this.#settings = settings;
    this.#host = host;
  }

  /** The parts of the tag, once it has started. */
  get running() {
    return this.#outer?.aborted ? undefined : this.#running;
  }

  /** Whether the tag waits for the page's `init` command. */
  get isReady() {
    return this.#isReady && this.#outer?.aborted === false;
  }

  /** Do something as soon as the tag runs. Without consent, it never happens. */
  whenRunning(task: (running: RunningTag) => void) {
    const { running } = this;
    if (running) {
      task(running);
    } else if (this.#outer?.aborted === false) {
      this.#waiting.push(task);
    }
  }

  /** Wait until the tag runs. Fails if the visitor withdraws or the tag goes away. */
  async whenStarted() {
    const outer = this.#outer;
    if (!outer || outer.aborted) {
      throw new Error("Insider is not running");
    }
    const { promise, reject, resolve } = Promise.withResolvers<RunningTag>();
    outer.addEventListener("abort", () => reject(outer.reason), { once: true });
    this.whenRunning(resolve);
    return await promise;
  }

  async flush() {
    await this.#period?.network.settled();
  }

  start(signal: AbortSignal) {
    this.#outer = signal;
    this.#running = undefined;
    this.#isReady = false;
    this.#followsRestarts = false;
    signal.addEventListener("abort", () => this.#waiting.splice(0), {
      once: true,
    });
    const start = () => later(signal, 1, () => this.#boot(signal));
    if (this.#settings.partner.initBeforeDocReady) {
      start();
    } else {
      whenParsed(signal, start);
    }
  }

  /** Start again, for example after the page changed without a page load. */
  restart(hasChanged?: boolean) {
    const signal = this.#outer;
    const period = this.#period;
    if (!signal || signal.aborted || !period) {
      return;
    }
    const consent = createConsent(period.flow, period.store);
    this.#cycle?.abort();
    this.#initialize(signal, hasChanged ?? consent.hasChanged);
  }

  get waitsForQueue() {
    return this.#settings.partner.inioa ?? false;
  }

  /** Start for the page that the queue described, perhaps with a new cart. */
  begin(hasCart = false) {
    this.#hasCart = hasCart;
    this.#period?.bus.dispatch(EVENTS.startFromQueue);
  }

  #continue() {
    const signal = this.#outer;
    if (signal && !signal.aborted && this.#period) {
      this.#cycle?.abort();
      this.#run(signal, Boolean(this.#host.flow()));
    }
  }

  #boot(signal: AbortSignal) {
    this.#period = createPeriod(signal, this.#settings, this.#host);
    this.#period.bus.on(signal, EVENTS.startFromQueue, () => this.#continue());
    this.#period.bus.dispatch("insider:boot:start");
    if (!this.#period.flow.analyticsOnly) {
      announceEdition(this.#period.settings);
    }
    later(signal, this.#settings.partner.apiDelay ?? 0, () =>
      this.#initialize(signal, false)
    );
  }

  /** Listen until consent ends, also while the tag is not allowed to start. */
  #followRestarts({ bus, device, settings }: Period) {
    if (this.#outer && !this.#followsRestarts) {
      this.#followsRestarts = true;
      bus.on(this.#outer, EVENTS.reinitialize, () => this.restart());
      followSinglePage(this.#outer, {
        bus,
        device,
        partner: settings.partner,
      });
    }
  }

  /** Stop the tag for a visitor who does not agree. Later calls find nothing running. */
  #stop() {
    this.#cycle?.abort();
    this.#hasCart = false;
    this.#running = undefined;
    this.#waiting.splice(0);
  }

  #isTooOften() {
    const { boots } = this.memory;
    const second = nowSeconds();
    if (boots.second === second) {
      boots.count += 1;
    } else {
      boots.second = second;
      boots.count = 0;
    }
    return boots.count >= startsPerSecond;
  }

  #initialize(signal: AbortSignal, hasChanged: boolean) {
    const period = this.#period;
    if (!period) {
      return;
    }
    const { partner } = period.settings;
    if (this.#isTooOften()) {
      warn("API can not be initialized more than 5 times per second.");
      return;
    }
    if (!period.store.supported()) {
      warn("Init failed.");
      return;
    }
    if (!isExpectedHost(period)) {
      warn("API Init failed. Check site information.");
      return;
    }
    if (isInForeignFrame() && !partner.canApiInitOnIframe) {
      return;
    }
    if (hasOptedOut(period)) {
      warn("Init failed.");
      this.#stop();
      return;
    }
    if (partner.inioa && this.#host.queue()) {
      debug("Insider API is waiting for an init event to initialize.");
      this.#isReady = true;
      this.onReady?.();
      return;
    }
    if (hasChanged && createConsent(period.flow, period.store).clearsOnChange) {
      period.store.clear();
    }
    this.#run(signal, hasChanged);
  }

  #run(signal: AbortSignal, hasChanged: boolean) {
    const period = this.#period;
    if (!period) {
      return;
    }
    if (hasOptedOut(period)) {
      this.#stop();
      return;
    }
    const controller = new AbortController();
    this.#cycle = controller;
    const site: Site = {
      ...period,
      memory: this.memory,
      signal: AbortSignal.any([signal, controller.signal]),
    };
    const { flow, store } = site;
    if (!flow.essentialOnly && site.data.raw("user", "gdpr_optin") === false) {
      debug("GDPR opt-in is false. Init failed.");
      refuse(site);
      this.#stop();
      return;
    }
    const consent = createConsent(flow, store);
    consent.save();
    store.migrate(() => {
      if (site.signal.aborted) {
        return;
      }
      // Another site of the company may have shared an opt-out.
      if (hasOptedOut(site)) {
        this.#stop();
        return;
      }
      consent.markChanged(hasChanged);
      site.visitor.start();
      if (this.#hasCart) {
        this.#hasCart = false;
        site.cart.saveDescribed();
      }
      const cycle = createCycle(site, this.#host);
      this.#running = { cycle, site };
      cycle.run();
      for (const task of this.#waiting.splice(0)) {
        task(this.#running);
      }
      this.#followRestarts(period);
    });
  }
}
