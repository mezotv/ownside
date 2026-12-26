import { quietly } from "@ownside/core/async";
import type { Value } from "@ownside/core/values";

import type { EurekaRequests } from "./eureka-requests.js";
import { createEurekaEvents } from "./eureka-tracking.js";
import type { EurekaEvents } from "./eureka-tracking.js";
import { NAMES } from "./names.js";
import type { Tag } from "./tag.js";

type Requests = Omit<EurekaRequests, "strategyOf">;
export interface Eureka {
  /** Get data from Insider's search. */
  readonly fetch: Requests;
  readonly isOnControlGroup: () => boolean;
  /** Report searches, clicks and carts of results that the page shows itself. */
  readonly track: EurekaEvents;
}

/** Insider's search for pages that show the results themselves. */
export const createEureka = (tag: Tag): Eureka => {
  const ask = async (request: (requests: EurekaRequests) => Promise<Value>) => {
    const { cycle } = await tag.whenStarted();
    return await request(cycle.search.requests);
  };
  return {
    fetch: {
      clearRecentSearch: async (builder, id) =>
        await ask((requests) => requests.clearRecentSearch(builder, id)),
      popularSearch: async (builder) =>
        await ask((requests) => requests.popularSearch(builder)),
      productListing: async (builder, type, page, options) =>
        await ask((requests) =>
          requests.productListing(builder, type, page, options)
        ),
      recentSearch: async (builder) =>
        await ask((requests) => requests.recentSearch(builder)),
      search: async (builder, text, options) =>
        await ask((requests) => requests.search(builder, text, options)),
      suggestion: async (builder, text) =>
        await ask((requests) => requests.suggestion(builder, text)),
    },
    // Insider only knows control groups for the search campaigns that it shows itself.
    isOnControlGroup: () => false,
    track: createEurekaEvents((event) =>
      tag.whenRunning(({ cycle }) => cycle.searchEvents.send(event))
    ),
  };
};

/** Credit the product of this page to its category and to the search that found it. */
export const rememberCartProduct = (tag: Tag) =>
  tag.whenRunning(({ cycle, site }) => {
    const product = site.rules("getCurrentProduct");
    const others = site.shop.productCategories.filter(
      ({ name }) => name !== product?.name
    );
    site.store.set(NAMES.productCategories, [
      ...others,
      {
        cat: (site.rules("getProductCategories") ?? []).join("|"),
        id: product?.id,
        name: product?.name,
      },
    ]);
    void quietly(cycle.search.logs.addedToCart());
  });
