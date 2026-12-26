import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";
import { createScope } from "@ownside/widget/scope";

import { createActivity } from "./activity.js";
import { createCampaignApi, createLegacyApi } from "./api.js";
import type { CampaignApi } from "./api.js";
import { createCallbacks } from "./callbacks.js";
import { createCampaigns } from "./campaigns.js";
import type { CampaignBundle } from "./campaigns.js";
import { createClassic } from "./classic.js";
import type { CampaignDefinition } from "./classic.js";
import { createCommands } from "./commands.js";
import type { WisepopsOptions } from "./commands.js";
import { createDebugPanel } from "./debug.js";
import { createExit } from "./exit.js";
import { hasBell } from "./feed-bell.js";
import { createFeedReports } from "./feed-reports.js";
import { createFeed } from "./feed.js";
import { debugName } from "./forget.js";
import { createGoals } from "./goals.js";
import { watchInteractions } from "./interactions.js";
import { createLogger } from "./logger.js";
import { createLookup } from "./lookup.js";
import { createNetwork } from "./network.js";
import { createPageData } from "./page-data.js";
import { createPageview } from "./page.js";
import { createPageviews } from "./pageviews.js";
import type { Pageviews } from "./pageviews.js";
import { createPopups } from "./popups.js";
import type { PopupScriptHandler } from "./popups.js";
import { createPush } from "./push.js";
import type { Scenario } from "./scenario.js";
import { followShopConsent, watchShop } from "./shopify.js";
import { campaignHost, service } from "./site.js";
import type { WisepopsSite } from "./site.js";
import { createState } from "./state.js";
import { createTracking } from "./tracking.js";
import { createTriggers } from "./triggers.js";
import { createWaiting } from "./waiting.js";

/** Local code for a classic campaign, in place of its remote bundle. */
export type CampaignFactory = (
  scenario: Scenario,
  api: CampaignApi
) => CampaignBundle | Promise<CampaignBundle>;
export interface MissingCampaign {
  hash: string;
  id: number | string;
  scenario: Scenario;
}
export interface EngineOptions extends WisepopsSite {
  /** Classic campaigns by ID. Wisepops serves these as code, so they live here. */
  campaigns?: Record<string, CampaignDefinition | CampaignFactory>;
  /** Load the font of the feed from Google Fonts. On by default. */
  fonts?: boolean;
  /** A nonce for the style element of the bells. */
  nonce?: string;
  /** The service chose a classic campaign that `campaigns` does not have. */
  onCampaign?: (campaign: MissingCampaign) => void;
  /** Called with the code of a popup variant. The package never runs that code. */
  onPopupScript?: PopupScriptHandler;
  options?: WisepopsOptions;
}

/** Tell why Wisepops cannot run on this page. */
export const obstacle = (options: EngineOptions) => {
  if (!options.siteId.trim()) {
    throw new TypeError("Expected a site ID");
  }
  if (
    window.self !== window.top &&
    // SAFETY: Only one optional member is read, in the way that Shopify documents.
    !(window as { Shopify?: { designMode?: boolean } }).Shopify?.designMode
  ) {
    console.info("Wisepops - Disabled inside iframe");
    return true;
  }
  if (!navigator.cookieEnabled) {
    console.error("Wisepops - Cookies need to be enabled");
    return true;
  }
  return false;
};

/** Parts that exist only after the parts that need them. */
interface Running {
  api?: CampaignApi;
  pageviews?: Pageviews;
}
interface EngineHost {
  /** When the page called Wisepops for the first time. */
  arrival?: number | undefined;
  /** The object that callbacks and campaigns get. It receives the members. */
  global: object;
}

/** Build every part of the loader. Nothing is sent before `start`. */
export const createEngine = (
  options: EngineOptions,
  { arrival, global }: EngineHost
) => {
  const site: WisepopsSite = options;
  const scope = createScope();
  const logger = createLogger();
  logger.show("error");
  const state = createState(site, logger);
  const network = createNetwork(scope);
  const pageview = createPageview();
  const pageData = createPageData();
  const { visitor } = state;
  const activity = createActivity({ logger, network, pageview, site, visitor });
  const goals = createGoals({
    activity,
    logger,
    pageview,
    scope,
    site,
    visitor,
  });
  const push = createPush({
    activity,
    goals,
    logger,
    network,
    scope,
    site,
    visitor,
  });
  const callbacks = createCallbacks(scope, logger, () => global);
  const tracking = createTracking({
    activity,
    callbacks,
    network,
    pageData,
    site,
    state,
  });
  const exit = createExit(scope, () =>
    /^(?:phone|tablet)_/u.test(pageData.device() ?? "")
  );
  const triggers = createTriggers({ exit, pageData, scope, state });
  const debug = createDebugPanel(scope, state);
  const running: Running = {};
  const open = (scenario: Scenario, hash: string) => {
    const campaign = options.campaigns?.[scenario.id];
    if (isCallable(campaign) && running.api) {
      return campaign(scenario, running.api);
    }
    if (campaign && !isCallable(campaign)) {
      return createClassic(scenario, campaign, {
        callbacks,
        pageData,
        scope,
        state,
        tracking,
        triggers,
      });
    }
    logger.log("warn", `Campaign ${scenario.id} has no local version`);
    options.onCampaign?.({ hash, id: scenario.id, scenario });
  };
  const campaigns = createCampaigns({
    callbacks,
    logger,
    open,
    pageData,
    state,
    tracking,
    triggers,
  });
  scope.add(campaigns.destroyAll);
  const api = createCampaignApi({
    activity,
    callbacks,
    campaigns,
    exit,
    logger,
    network,
    pageData,
    push,
    state,
    tracking,
    triggers,
  });
  running.api = api;
  const lookup = createLookup({
    campaigns,
    logger,
    network,
    pageData,
    pushState: push.state,
    scope,
    showDebug: debug.show,
    site,
    state,
    waiting: createWaiting(scope),
  });
  const reports = createFeedReports({
    activity,
    network,
    scope,
    site,
    visitor,
  });
  const settings = site.settings?.notifications;
  const withFeed = hasBell(settings);
  const popups = createPopups({
    logger,
    network,
    onScript: options.onPopupScript,
    scope,
    site,
  });
  const commands = createCommands({
    activity,
    callbacks,
    goals,
    logger,
    pageData,
    pageviews: {
      request: () => running.pageviews?.request(),
      run: () => running.pageviews?.run(),
    },
    resolve: lookup.resolve,
    showDebug: () =>
      requestAnimationFrame(() => sessionStorage.setItem(debugName, "true")),
    state,
    tracking,
  });
  const sendEvent = (name: string, properties: Record<string, Value>) => {
    commands.actions.properties(properties, { temporary: true });
    commands.actions.event(name);
  };
  return {
    activity,
    commands,
    /** What Wisepops knows, for support. */
    debug: () => ({
      ...state.debug(),
      baseUrl: { cdn: campaignHost, popup: service, tracking: service },
      ephemeralStorage: { data: pageData.debug() },
    }),
    dispose: scope.dispose,
    /** Send what waits for a timer, then wait for open requests. */
    async flush() {
      running.pageviews?.flush();
      await reports.send();
      await network.settled();
    },
    members: { ...api, ...createLegacyApi(api) },
    push,
    scope,
    /** Start in the order of the original. Commands of the page come after it. */
    start({
      whenReady,
      whenStarted,
    }: Record<"whenReady" | "whenStarted", () => void>) {
      followShopConsent(scope, state, {
        ignored: site.settings?.disable_shopify_consent_check === true,
        logger,
      });
      whenReady();
      callbacks.start(state.properties.all());
      const feed = withFeed
        ? createFeed({
            fonts: options.fonts ?? true,
            network,
            nonce: options.nonce,
            pageviews: () => state.session.data().pageviews,
            properties: state.properties.all,
            push,
            reports,
            scope,
            settings: settings ?? {},
            subscribed: () => state.history.setSubscribed(),
            whenCompleted: ({ variantId }) =>
              sendEvent("notification-complete", { notificationId: variantId }),
          })
        : undefined;
      running.pageviews = createPageviews({
        activity,
        arrival,
        exit,
        feed,
        goals,
        lookup,
        network,
        pageData,
        pageview,
        popups,
        scope,
        state,
      });
      push.start();
      watchShop(scope, activity);
      watchInteractions(scope, activity);
      running.pageviews.watch();
      if (options.options) {
        commands.actions.options({ ...options.options });
      }
      whenStarted();
      running.pageviews.request();
    },
    state,
  };
};
export type Engine = ReturnType<typeof createEngine>;
