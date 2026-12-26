import { fieldsOf, isNumber, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Campaigns } from "./campaigns.js";
import { DAY, inDays, inFuture, nowSeconds, SECOND } from "./clock.js";
import { CAMPAIGN_PREFIX } from "./names.js";
import type { Site } from "./site.js";

/** Products of search results that the visitor opened or put into the cart. */
export const REFERRED = "ins-eureka-referred-products";
/** The results of the last search of a campaign. */
export const LAST_SEARCH = "ins-eureka-last-search-products";

const days = [1, 7, 14, 30, 90];
/** Every period for which an order can count. */
export const EVERY_WINDOW: (number | string)[] = [...days, "session"];

const recordsOf = (value: Value): Fields[] =>
  listOf(value).map((item) => ({ ...fieldsOf(item) }));

const nameOf = (kind: string, id: Value) => `${kind}-${String(id)}`;

/** What the visitor found with Insider's search, by the variation of the campaign. */
export const createEurekaStorage = (
  { session, store }: Site,
  campaigns: Campaigns
) => {
  /** Insider keeps product data whole, also if a number resembles a card number. */
  const save = (name: string, value: Value, duration: number) =>
    store.set(name, value, { allowNumbers: true, expires: inDays(duration) });
  const storage = {
    addReferred: (id: Value, product: Fields) =>
      storage.setReferred(id, [...storage.referred(id), product]),
    /** Remember when the visitor searched. Later orders count for 90 days. */
    extendSearch(id: Value) {
      const campaign = campaigns.get(String(id));
      store.update(
        CAMPAIGN_PREFIX + String(id),
        {
          searchDate: inFuture(90 * DAY) / SECOND,
          sessionId: session.id,
        },
        campaigns.expiry(campaign)
      );
    },
    forgetSearch: (id: Value) => store.remove(nameOf(LAST_SEARCH, id)),
    lastSearch: (id: Value): Fields => ({
      ...fieldsOf(store.get(nameOf(LAST_SEARCH, id))),
    }),
    referred: (id: Value) => recordsOf(store.get(nameOf(REFERRED, id))),
    /** Drop products that no longer count, and the search if none is left. */
    removeExpired(id: Value) {
      const all = storage.referred(id);
      const kept = all.filter((item) => storage.windows(item).length > 0);
      if (kept.length === 0) {
        store.remove(nameOf(REFERRED, id));
        storage.forgetSearch(id);
      } else if (kept.length < all.length) {
        storage.setReferred(id, kept);
      }
    },
    setLastSearch: (id: Value, search: Fields) =>
      save(nameOf(LAST_SEARCH, id), search, 7),
    setReferred: (id: Value, products: Fields[]) =>
      save(nameOf(REFERRED, id), products, 90),
    /** The periods, in days, for which an order still counts for a product. */
    windows({ sessionId, windowStartedAt }: Fields) {
      if (!isNumber(windowStartedAt)) {
        return [];
      }
      const age = Math.abs(
        Math.floor(((nowSeconds() - windowStartedAt) * SECOND) / DAY)
      );
      const open: (number | string)[] = days.filter((day) => day >= age);
      return sessionId === session.id ? [...open, "session"] : open;
    },
  };
  return storage;
};
export type EurekaStorage = ReturnType<typeof createEurekaStorage>;

interface Search {
  campaignId?: string;
  groupCode: Value;
  id: Value;
  kind: typeof LAST_SEARCH | typeof REFERRED;
  sources?: string[];
}
export interface Match {
  /** Everything that is stored under the name. */
  all: Fields;
  campaignId: string;
  /** What identified the product. */
  field: "groupCode" | "id";
  product: Fields;
  /** The stored entry. For the last search, it is the product itself. */
  record: Fields;
}

/** Find a product in stored search results, by its ID or else by its group. */
export const findInStorage = (
  { store }: Pick<Site, "store">,
  { campaignId, groupCode, id, kind, sources }: Search
) => {
  const isReferred = kind === REFERRED;
  let isFromSource = false;
  const look = (name: string, value: Value): Match | undefined => {
    const items = listOf(isReferred ? value : fieldsOf(value).products);
    let match: Match | undefined;
    for (const item of items) {
      const record = fieldsOf(item);
      const product = isReferred ? fieldsOf(record.productData) : record;
      const isWanted =
        !(isReferred && sources) ||
        sources.includes(String(product.source || "search-popup"));
      isFromSource ||= isWanted && Boolean(isReferred && sources);
      const isSame = id === product.id;
      if (
        isWanted &&
        (isSame || (Boolean(groupCode) && groupCode === product.groupCode))
      ) {
        match = {
          all: fieldsOf(value),
          campaignId: name.split("-").at(-1) ?? "",
          field: isSame ? "id" : "groupCode",
          product,
          record,
        };
        if (isSame) {
          break;
        }
      }
    }
    return match;
  };
  if (campaignId) {
    const name = `${kind}-${campaignId}`;
    return { isFromSource, match: look(name, store.get(name)) };
  }
  for (const { name, value } of store.entries()) {
    const match = name.includes(kind) ? look(name, value) : undefined;
    if (match) {
      return { isFromSource, match };
    }
  }
  return { isFromSource, match: undefined };
};
