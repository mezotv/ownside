import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isBlockingAds } from "./ad-blocker.js";
import { pageLocation } from "./addresses.js";
import type { Campaigns } from "./campaigns.js";
import { NAMES } from "./names.js";
import type { PageFacts, PageType } from "./page-facts.js";
import { createProducts } from "./products.js";
import type { Site } from "./site.js";

const settingOf: Record<PageType, string> = {
  cart: "cartPage",
  category: "categoryPage",
  main: "homePage",
  other: "otherPage",
  productDetail: "productPage",
  register: "registerPage",
  success: "purchasePage",
  wishlist: "wlp",
};
const isTranslated = () =>
  ["translated-ltr", "translated-rtl"].some((name) =>
    document.documentElement.classList.contains(name)
  );

const contentOf = (
  site: Site,
  campaigns: Campaigns,
  facts: PageFacts
): [string, Value][] => {
  const { data, rules, store } = site;
  const products = createProducts(site, facts);
  switch (facts.pageType) {
    case "productDetail": {
      const product = products.viewed();
      if (!data.isQueue && isTranslated()) {
        // A browser translation would overwrite the catalog with another language.
        delete product.name;
        delete product.category;
        delete product.productAttributes;
      }
      return [["product", product]];
    }
    case "success": {
      return [
        ["personalizations", campaigns.joinedBuilders()],
        ["products", products.list()],
        ["order_id", rules("getOrderId") || store.get(NAMES.lastOrder)],
        ["shipping_cost", data.get("transaction", "shipping_cost", 0)],
      ];
    }
    case "cart":
    case "wishlist": {
      return [
        ["products", products.list()],
        ["shipping_cost", data.get("basket", "shipping_cost", 0)],
      ];
    }
    case "category": {
      return [
        ["category", rules("getCategories")],
        ["products", products.list()],
      ];
    }
    default: {
      return [];
    }
  }
};

/**
 * Describe a page view. The key order is part of the duplicate check. After a form,
 * Insider reports the visit again without the facts of the page.
 */
export const describePageView = (
  site: Site,
  campaigns: Campaigns,
  facts: PageFacts | undefined,
  userId: string
): Fields => {
  const { currencies, data, reporter, rules, session, settings, store } = site;
  const currency = String(rules("getCurrency") ?? "");
  if (currency && !currencies.isKnown(currency)) {
    reporter.pixel(
      "missing-currency",
      JSON.stringify(
        Object.fromEntries([
          ["partner", settings.partner.pName],
          ["currency", currency],
          ["ref", pageLocation()],
        ])
      )
    );
  }
  const place = fieldsOf(store.get(NAMES.userLocation));
  const search = rules("getSearchKeyWords");
  const page = data.part("page");
  return Object.fromEntries([
    ["version", "1.0"],
    ["partner_name", settings.partner.pName],
    ["user_id", userId],
    ["event", "pageView"],
    ["init_session", session.isNew],
    ["session_id", session.id],
    ...(facts ? [["referrer", facts.referrer]] : []),
    ["source", session.source || location.host],
    ...(facts
      ? [
          ["current_url", facts.url],
          ["cart_amount", facts.cartAmount],
          ["page_type", facts.pageType],
        ]
      : []),
    ["language", rules("getLang")],
    ["locale", rules("getLocale")],
    [
      "ucd",
      (facts &&
        fieldsOf({ ...settings.predictive.eventCollectionStatus })[
          settingOf[facts.pageType]
        ]) ||
        false,
    ],
    ["ad_blocker", isBlockingAds()],
    ...(facts ? contentOf(site, campaigns, facts) : []),
    ...(search ? [["search_query", search]] : []),
    ...["city", "country", "region"].flatMap((name) =>
      place[name] ? [[name, place[name]]] : []
    ),
    ["time_zone", Intl.DateTimeFormat().resolvedOptions().timeZone],
    ...(data.isQueue && !data.isLegacy
      ? [
          ...(facts?.pageType === "other" ? [["name", page.name || ""]] : []),
          ...(page.custom ? [["custom", page.custom]] : []),
        ]
      : []),
  ]);
};
