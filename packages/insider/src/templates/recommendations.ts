import {
  fieldsOf,
  isFields,
  listOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { RECOMMENDATION_PRODUCTS } from "../aliases.js";
import { inDays, nowSeconds } from "../clock.js";
import { within } from "./dom.js";
import { openAddress } from "./links.js";
import type { ShownTemplate, TemplateTools } from "./shown-template.js";

/** Insider's short names for its recommendation strategies. */
const strategies = new Map(
  Object.entries({
    complementaryProducts: "cp",
    highestDiscounted: "hdop",
    manualMerchandising: "pd",
    mostBoughtOfCat: "mpoc",
    mostPurchased: "mpop",
    mostViewed: "mvop",
    mostViewedOfCat: "mvoc",
    newArrivals: "naop",
    similarBought: "btb",
    similarViewed: "vtv",
    substituteProducts: "sp",
    trendingProducts: "tpop",
    userBased: "ub",
  })
);
const items =
  ".ins-web-smart-recommender-box-item,.ins-mobile-web-smart-recommender-box-item";
const referred = "ins-referred-products";
const recordsOf = (value: Value) =>
  listOf(value).filter((entry) => isFields(entry));
const productOf = (element: Element) => {
  const item = element.closest<HTMLElement>(items);
  const idIn = (selector: string) =>
    within(item, selector).at(0)?.getAttribute("ins-product-id");
  return (
    idIn(".ins-add-to-cart-wrapper") ||
    idIn(".ins-product-box") ||
    item?.dataset.productId ||
    undefined
  );
};
const listedItems = (element: Element | undefined) =>
  listOf(
    parseValue(
      element?.closest<HTMLElement>("[data-recommended-items]")?.dataset
        .recommendedItems ?? "[]"
    )
  );

export interface ProductClick {
  address: string;
  element: HTMLElement;
  inNewTab: boolean;
  isAddToCart: boolean;
  /** The browser opens the new tab itself. */
  isNative: boolean;
}

const groupOf = (element: HTMLElement | undefined, product?: Fields) =>
  element?.dataset.groupCode || product?.groupCode || null;
/** The set of products that a product belongs to, and its place in the set. */
const bundleOf = (element: HTMLElement | undefined, known: Fields): Fields => {
  const read = (attribute: string) =>
    element?.closest<HTMLElement>(`[${attribute}]`)?.getAttribute(attribute) ??
    null;
  const order = read("ins-bundle-order");
  return {
    bundleId: known.bundleId ?? read("ins-bundle-id"),
    categories: element?.dataset.productCategories || "[]",
    order: known.order ?? (order === null ? null : Number(order)),
    slotAlgorithm: known.slotAlgorithm ?? read("ins-bundle-type"),
    slotId: known.slotId ?? read("ins-bundle-slot-id"),
    slotSource: known.slotSource ?? read("ins-bundle-source"),
  };
};

/** Report clicks on recommended products. */
export const createRecommendations = (
  { campaign, id, settings, wrapper }: ShownTemplate,
  { parts: { campaigns }, site }: TemplateTools
) => {
  const { bus, flow, hosts, network, rules, session, store, visitor } = site;
  const source = textOf(fieldsOf(settings.predictiveFeedSettings).feedSource);

  /** Remember the click, so that a later sale counts for the campaign. */
  const refer = (product: string | undefined, hit: Fields) => {
    const list = recordsOf(store.get(referred));
    const isSame = (entry: Fields) =>
      entry.productId === product && entry.campaignId === id;
    const known = list.find(isSame) ?? {};
    const name = CSS.escape(product ?? "");
    const [element] = [
      ...within(wrapper, `li[data-product-id="${name}"]`),
      ...within(wrapper, `[ins-product-id="${name}"]`),
    ];
    const recommended = recordsOf(
      campaigns.storage(id)?.recommendedProducts
    ).find((entry) => String(entry.id) === String(product));
    store.set(
      referred,
      [
        ...list.filter((entry) => !isSame(entry)),
        {
          addedToCart: known.addedToCart || hit.addedToCart,
          algorithm: source,
          builderId: known.builderId || campaigns.builderOf(id),
          campaignId: known.campaignId || id,
          groupCode: known.groupCode || groupOf(element, recommended),
          isProductClickLogSent: hit.addedToCart || false,
          productId: known.productId || product,
          productPage: known.productPage || hit.addedToCart,
          productPageSessionId: null,
          sessionId: session.id,
          viewableImpression: listOf(hit.recommended_items).length > 0,
          windowStartedAt: nowSeconds(),
          ...bundleOf(element, known),
          bundleStrategyId: settings.bundleStrategyId ?? "",
          strategyId: settings.strategyId ?? "",
        },
      ],
      { allowNumbers: true, expires: inDays(90) }
    );
    bus.dispatch(`sr:widgetClick:ready:${id}`, settings);
  };
  const send = (event: string, more: Fields, finished?: () => void) => {
    if (flow.essentialOnly) {
      finished?.();
      return;
    }
    const hit: Fields = {
      algorithm: source && (strategies.get(source) ?? source),
      campaign_id: id,
      event,
      locale: rules("getLocale") || rules("getLang") || "",
      partner_name: site.settings.partner.pName,
      session_id: session.id,
      user_id: visitor.id,
      ...more,
    };
    if (event === "recommendation_click") {
      const [product] = listOf(more.items);
      refer(textOf(product), hit);
    }
    const isRecommender = RECOMMENDATION_PRODUCTS.includes(campaign.pa);
    // Other products count a visitor's first click of a visit only.
    if (!isRecommender && session.id === campaigns.storage(id)?.salesSesId) {
      finished?.();
      return;
    }
    network.post(hosts.hit, { body: JSON.stringify(hit) }, finished);
  };
  return {
    /** Report a click before the page leaves for the product. */
    click({ address, element, inNewTab, isAddToCart, isNative }: ProductClick) {
      send(
        "recommendation_click",
        {
          addedToCart: isAddToCart,
          items: [productOf(element)],
          recommended_items: listedItems(element),
        },
        () => {
          if (!inNewTab) {
            openAddress(address, false);
          }
        }
      );
      if (inNewTab && !isNative) {
        openAddress(address, true);
      }
    },
    /** Report that the visitor put a whole set of products into the cart. */
    clickAll(product: Value) {
      const list = within(wrapper, "[data-recommended-items]").at(0);
      send("recommendation_click", {
        addedToCart: true,
        items: [product],
        recommended_items: listedItems(list),
      });
    },
    view: (products: string | undefined) =>
      send("recommendation_view", { items: parseValue(products || "[]") }),
  };
};
export type Recommendations = ReturnType<typeof createRecommendations>;
