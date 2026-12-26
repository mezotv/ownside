import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { addQuery, pageParameter } from "./addresses.js";
import type { Campaigns } from "./campaigns.js";
import { SECOND } from "./clock.js";
import { findInStorage, LAST_SEARCH, REFERRED } from "./eureka-storage.js";
import type { EurekaStorage, Match } from "./eureka-storage.js";
import { EVENTS } from "./events.js";
import { LOG } from "./logs.js";
import type { Logs } from "./logs.js";
import type { Site } from "./site.js";
import { decodeText, hasFields } from "./text.js";

const groupService =
  "https://recommendationv2.api.useinsider.com/v2/manual-merchandising?details=true";
const productsPerLog = 40;
const listings = new Set(["brand-listing", "category-listing"]);

type Kind = "added-to-cart" | "product-page" | "purchased" | "searches";
interface Entry {
  builderId?: Value;
  products: Fields[];
  query: Value;
  resultCount: Value;
  searchSessionId: Value;
}

const page = (product: Fields | undefined): Fields => ({
  currentPage: product?.currentPage,
  facet: product?.facet,
  itemsPerPage: product?.itemsPerPage,
  sorting: product?.sorting,
  totalPages: product?.totalPages,
});

/** Credit product views, carts and orders to searches with Insider's Eureka. */
export const createEurekaLogs = (
  site: Site,
  campaigns: Campaigns,
  logs: Logs,
  storage: EurekaStorage
) => {
  const { bus, currencies, device, network, rules, session, settings } = site;

  /** Ask which group products belong to. Without an answer, there is none. */
  const askGroups = async (ids: Value[]) => {
    const answer = Promise.withResolvers<{ groupCode: Value; id: Value }[]>();
    const url = addQuery(groupService, [
      ["locale", String(rules("getLocale"))],
      ["partnerName", settings.partner.pId],
      ["currency", String(rules("getCurrency"))],
      ["productId", ids.map(String).join(",")],
      ["clientId", String(settings.misc.rcid)],
    ]);
    network.get(
      url,
      ({ ok, text }) => {
        const found = ok ? listOf(parseFields(text)?.data) : [];
        answer.resolve(
          found.map((item) => {
            const { groupcode: groupCode, item_id: id } = fieldsOf(item);
            return { groupCode, id };
          })
        );
      },
      { timeout: 2500 }
    );
    return await answer.promise;
  };

  const describe = (product: Fields): Fields => ({
    convertedPrice: product.convertedPrice || product.price,
    currency: product.currency,
    displayPosition: product.position,
    groupCode: product.groupCode,
    id: product.id,
    preferredCurrency: currencies.preferred,
    price: product.price,
    searchPosition: product.position,
  });
  const sendPart = (campaignId: string, kind: Kind, entry: Entry) => {
    const [first = {}] = entry.products;
    const isFromProduct = kind === "added-to-cart" || kind === "purchased";
    const source = (isFromProduct && first.source) || "search-popup";
    const value: Fields =
      isFromProduct && listings.has(String(source))
        ? {
            listValue:
              isText(first.listValue) && first.listValue !== ""
                ? first.listValue.split("~")
                : [],
          }
        : { query: entry.query };
    const search: Fields = {
      builderId: campaigns.builderOf(campaignId) || entry.builderId,
      campId: Number(campaignId),
      resultCount: entry.resultCount,
      searchSessionId: entry.searchSessionId,
      sessionId: session.id,
      traceId: entry.searchSessionId,
      ...value,
    };
    const detailed = (product: Fields): Fields => ({
      ...describe(product),
      clickPosition: product.clickPosition || product.position,
      ...search,
      ...page(product),
      ...(isFromProduct && {
        attributionWindow: product.attributionWindow,
        quantity: product.quantity,
      }),
      ...(kind === "purchased" && {
        query: product.query,
        resultCount: product.resultCount,
        searchSessionId: product.searchSessionId,
        traceId: product.searchSessionId,
      }),
    });
    logs.send(LOG.eureka, {
      ...(kind === "purchased" && logs.sale()),
      integrationType: (isFromProduct && first.integrationType) || "web",
      locale: rules("getLocale"),
      logType: `eureka-${kind}`,
      platform: device.platform === "web" ? "desktop-web" : "mobile-web",
      source,
      strategyId: campaigns.get(campaignId)?.sid || "",
      ...(kind === "searches"
        ? {
            ...search,
            ...page(entry.products.at(-1)),
            products: entry.products.map(describe),
          }
        : { products: entry.products.map(detailed) }),
    });
  };
  const send = (campaignId: string, kind: Kind, entry: Entry) => {
    const { products } = entry;
    if (products.length <= productsPerLog) {
      sendPart(campaignId, kind, entry);
      return;
    }
    for (let start = 0; start < products.length; start += productsPerLog) {
      sendPart(campaignId, kind, {
        ...entry,
        products: products.slice(start, start + productsPerLog),
      });
    }
  };

  /** Look for the product of this page in what the visitor found. */
  const createFinder = (product: Fields, isAdded: boolean) => {
    let groups: { groupCode: Value; id: Value }[] | undefined;
    return async (
      kind: typeof LAST_SEARCH | typeof REFERRED,
      { campaignId = "", sources }: { campaignId?: string; sources?: string[] }
    ) => {
      const search = {
        campaignId,
        groupCode: product.groupcode,
        id: product.id,
        kind,
        ...(sources && { sources }),
      };
      const { isFromSource, match } = findInStorage(site, search);
      const canAsk =
        (!product.groupcode || isAdded) && (!sources || isFromSource);
      if (match || !canAsk) {
        return match;
      }
      const found = groups ?? (await askGroups([product.id]));
      const [group] = found;
      if (!group || site.signal.aborted) {
        return;
      }
      groups = found;
      return findInStorage(site, { ...search, groupCode: group.groupCode })
        .match;
    };
  };
  /** Remember that the visitor opened a found product or put it into the cart. */
  const markProduct = (
    { campaignId, field, record }: Match,
    product: Fields,
    flag: "addedToCart" | "productPage"
  ) => {
    const wanted =
      field === "id" ? product.id : product.groupcode || record.groupCode;
    const known = storage.referred(campaignId);
    const index = known.findIndex(
      (item) => item[field] === wanted && !fieldsOf(item.productData)[flag]
    );
    const item = known[index];
    if (item) {
      storage.setReferred(
        campaignId,
        known.with(index, {
          ...item,
          productData: { ...fieldsOf(item.productData), [flag]: true },
          productPageSessionId: session.id,
        })
      );
    }
  };
  const logSearch = ({ all, campaignId }: Match) => {
    if (all.searches) {
      return;
    }
    const products = listOf(all.products).map((item) => {
      const { productPage: _opened, ...product } = fieldsOf(item);
      const withoutWindow: Fields = { ...product, attributionWindow: [] };
      return withoutWindow;
    });
    const fresh = products.filter((product) => !product.searches);
    send(campaignId, "searches", {
      products: fresh,
      query: all.query,
      resultCount: all.resultCount,
      searchSessionId: all.searchSessionId,
    });
    storage.setLastSearch(campaignId, {
      ...all,
      products: products.map((product) => ({ ...product, searches: true })),
      searches: true,
    });
  };
  const logView = (match: Match, isReferred: boolean, current: Fields) => {
    const { all, campaignId, product, record } = match;
    if (isReferred && product.productPage) {
      return;
    }
    const details = isReferred ? record : all;
    const { productPage: _opened, ...viewed } = product;
    send(campaignId, "product-page", {
      builderId: details.builderId,
      products: [{ ...viewed, attributionWindow: [] }],
      query: product.query,
      resultCount: details.resultCount,
      searchSessionId: product.searchSessionId,
    });
    if (isReferred) {
      markProduct(match, current, "productPage");
      return;
    }
    storage.addReferred(campaignId, {
      builderId: campaigns.builderOf(campaignId) || all.builderId,
      campaignId,
      groupCode: product.groupCode,
      id: product.id,
      isResultFound: all.isResultFound,
      productData: { ...product, productPage: true },
      productPageSessionId: session.id,
      resultCount: all.resultCount,
      sessionId: session.id,
      windowStartedAt: Math.round(Date.now() / SECOND),
    });
  };
  const productOfPage = () => {
    const product: Fields = { ...rules("getCurrentProduct") };
    return rules("isOnProductPage") && product.id ? product : undefined;
  };

  /** Credit an order to the found products that the visitor bought. */
  const reported = new Set<string>();
  const matchOrder = async (campaignId: string, paid: Fields[]) => {
    const known = storage.referred(campaignId);
    const byId = (id: Value) =>
      paid.find((product) => String(product.id) === String(id));
    const needsGroups = known.some(({ id }) => !byId(id));
    const groups = needsGroups
      ? await askGroups([...new Set(paid.map(({ id }) => id))])
      : [];
    const bought: Fields[] = [];
    const left = known.map((item): Fields => {
      const group = groups.find(
        ({ groupCode }) => groupCode === item.groupCode
      );
      const product = byId(item.id) ?? (group && byId(group.id));
      const data = fieldsOf(item.productData);
      if (!product || !data.addedToCart) {
        return item;
      }
      const { addedToCart: _added, productPage: _opened, ...found } = data;
      bought.push({
        ...found,
        attributionWindow: storage.windows(item),
        convertedPrice: product.price,
        id: product.id,
        quantity: product.quantity || 1,
        resultCount: item.resultCount,
      });
      return { ...item, productData: { ...data, addedToCart: false } };
    });
    return { bought, left };
  };
  const logOrder = async ({ campId, paidProducts, salesType }: Fields) => {
    const id = String(campId);
    const campaign = campaigns.get(id);
    if (campId === undefined || (campaign && campaign.pa !== "eureka")) {
      return;
    }
    storage.removeExpired(id);
    const searched = Number(campaigns.storage(id)?.searchDate);
    const counts =
      (salesType === "variation-sales" || salesType === "bounce-sales") &&
      storage.referred(id).length > 0 &&
      Date.now() <= searched * SECOND;
    if (!counts || reported.has(id)) {
      return;
    }
    reported.add(id);
    const paid = listOf(
      parseFields(`{"all":${isText(paidProducts) ? paidProducts : "[]"}}`)?.all
    ).filter(isFields);
    if (paid.length === 0) {
      return;
    }
    const { bought, left } = await matchOrder(id, paid);
    if (bought.length === 0 || site.signal.aborted) {
      return;
    }
    storage.forgetSearch(id);
    storage.setReferred(id, left);
    send(id, "purchased", {
      builderId: left[0]?.builderId,
      products: bought,
      query: "",
      resultCount: 0,
      searchSessionId: "",
    });
  };

  return {
    /** The visitor put the product of this page into the cart. */
    async addedToCart() {
      const product = productOfPage();
      if (!product) {
        return;
      }
      const find = createFinder(product, true);
      const credit = async (sources: string[]) => {
        const match = await find(REFERRED, { sources });
        if (!match?.product.productPage) {
          return;
        }
        const { campaignId, product: found, record } = match;
        storage.extendSearch(campaignId);
        send(campaignId, "added-to-cart", {
          builderId: record.builderId,
          products: [
            {
              ...found,
              attributionWindow: storage.windows(record),
              id: product.id,
              price: product.price || 0,
            },
          ],
          query: found.query,
          resultCount: record.resultCount,
          searchSessionId: found.searchSessionId,
        });
        markProduct(match, product, "addedToCart");
      };
      await credit(["search-popup", "search-listing"]);
      await credit(["category-listing", "brand-listing"]);
    },
    follow() {
      bus.on<Fields>(site.signal, EVENTS.logSent, (log) => {
        void logOrder(log);
      });
    },
    /** The visitor opened a product, perhaps from search results. */
    async viewed() {
      const product = productOfPage();
      if (!product) {
        return;
      }
      let campaignId = "";
      if (settings.misc.iepa) {
        // Links in search results name their campaign.
        const link = parseFields(decodeText(pageParameter("ins_eu")));
        campaignId = isPresent(link?.campaignId) ? String(link.campaignId) : "";
        const isKnown =
          storage.referred(campaignId).length > 0 ||
          hasFields(storage.lastSearch(campaignId));
        if (!link || !isKnown) {
          return;
        }
      }
      const find = createFinder(product, false);
      const search = await find(LAST_SEARCH, { campaignId });
      if (search) {
        logSearch(search);
      }
      const referred = await find(REFERRED, { campaignId });
      const match = referred ?? (await find(LAST_SEARCH, { campaignId }));
      if (match) {
        logView(match, referred !== undefined, product);
      }
    },
  };
};
export type EurekaLogs = ReturnType<typeof createEurekaLogs>;
