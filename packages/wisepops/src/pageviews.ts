import { compact, fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import type { ActivityLog } from "./activity.js";
import { createDelay } from "./delay.js";
import type { Exit } from "./exit.js";
import type { Feed } from "./feed.js";
import type { Goals } from "./goals.js";
import { klaviyoId } from "./klaviyo.js";
import type { Lookup } from "./lookup.js";
import type { Network } from "./network.js";
import type { PageData } from "./page-data.js";
import { pageLanguage, pagePath } from "./page.js";
import type { Pageview } from "./page.js";
import type { Popups } from "./popups.js";
import { isShopify, shopifyContext } from "./shopify.js";
import { hostOf } from "./site.js";
import type { State } from "./state.js";
import type { Visitor } from "./visitor.js";

const quiet = 300;
const tagNames = {
  gad_campaignid: "gad_campaignid",
  utm_campaign: "campaign",
  utm_content: "content",
  utm_id: "id",
  utm_medium: "medium",
  utm_source: "source",
  utm_term: "term",
};
/** The account takes part in a test, and this visitor gets no feed. */
const isLeftOut = ({ releases }: Visitor) =>
  releases.some(
    ({ active, name }) =>
      (name === "NOTIFICATIONS_AB" || name === "WISEPOPS_AB") && !active
  );

interface Parts {
  activity: ActivityLog;
  /** When the page called Wisepops for the first time. */
  arrival?: number | undefined;
  exit: Exit;
  feed: Feed | undefined;
  goals: Goals;
  lookup: Lookup;
  network: Network;
  pageData: PageData;
  pageview: Pageview;
  popups: Popups;
  scope: Scope;
  state: State;
}

/** What happens on every page view, also when the address changes later. */
export const createPageviews = ({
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
}: Parts) => {
  const { properties, session, visitor, visits } = state;
  let followUp = false;
  let isWaiting = false;
  const delay = createDelay(scope);
  const context = (): Fields => {
    const parameters = new URLSearchParams(location.search);
    const utm = Object.fromEntries(
      Object.entries(tagNames).flatMap(([parameter, name]) => {
        const value = parameters.get(parameter);
        return value ? [[name, value]] : [];
      })
    );
    const custom = properties.all();
    return compact({
      ...(isShopify() && shopifyContext(custom)),
      ...(Object.keys(utm).length && { utm }),
      ad_platform: session.adPlatform(),
      date: new Date().toString(),
      referrer: document.referrer,
      url: location.href,
      ...(feed && {
        bell_rendered: true,
        country: hostOf(window).Shopify?.country,
        custom,
        kx: klaviyoId() ?? null,
        language: pageLanguage(),
      }),
    });
  };
  /** Report the page view and ask for campaigns. */
  const announce = async () => {
    pageview.renew();
    const facts = context();
    await visitor.load(network, pageview, facts);
    if (!scope.active) {
      return;
    }
    goals.sendPending();
    const shop = fieldsOf(facts.shopifyProperties);
    activity.track("PAGEVIEW", {
      cart: shop.cart,
      title: document.title,
    });
    goals.matchAddress();
    pageData.setArrival(arrival);
    if (!followUp) {
      visits.add(new Date());
    }
    session.countPage(followUp);
    exit.reset();
    lookup.resolve();
    followUp = true;
  };
  const view = async () => {
    isWaiting = false;
    // The rest can wait for a visitor that the service never returns.
    await network.track(announce());
    if (!scope.active) {
      return;
    }
    const current = await visitor.ready();
    if (!scope.active) {
      return;
    }
    if (isLeftOut(current)) {
      feed?.destroy();
    } else if (current.notifications) {
      feed?.update(current.notifications);
    }
    popups.open(current.popups);
  };
  /** Several page views in a row count as one. */
  const run = () => {
    isWaiting = true;
    delay.set(view, quiet);
  };
  const request = () => {
    const mode = pageData.autoPageview();
    if (mode === "url" || (!followUp && mode)) {
      run();
    }
  };
  return {
    /** Start a page view that still waits for others. */
    flush() {
      if (isWaiting && scope.active) {
        delay.cancel();
        view();
      }
    },
    request,
    run,
    /** Notice when a single-page application shows another address. */
    watch() {
      let path = pagePath();
      const observer = new MutationObserver(() => {
        if (path !== pagePath()) {
          path = pagePath();
          request();
        }
      });
      observer.observe(document, { childList: true, subtree: true });
      scope.add(() => observer.disconnect());
    },
  };
};
export type Pageviews = ReturnType<typeof createPageviews>;
