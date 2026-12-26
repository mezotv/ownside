import { fieldsOf, isFields, isNumber, isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { EurekaRequests } from "./eureka-requests.js";
import type { EurekaStorage } from "./eureka-storage.js";
import type { Site } from "./site.js";
import { leadingNumber } from "./text.js";
import type { UserSegments } from "./user-segments.js";

export interface EurekaProduct extends Fields {
  /** The place of the product in the list. */
  displayPosition?: number;
  groupCode?: string;
  id: string;
  price: number;
  quantity?: number;
}
export interface EurekaPayload {
  /** Where the results come from. "api" for your own requests. */
  integrationType?: "api" | "app" | "sdk" | "web";
  facets?: { field: string; values: (number | string)[] }[];
  pagination?: {
    currentPage?: number;
    itemsPerPage?: number;
    resultCount: number;
    totalPages?: number;
  };
  sorting?: string;
  source?:
    | "brand-listing"
    | "category-listing"
    | "search-listing"
    | "search-popup";
  strategyId?: string;
  /** Connects a click with its list. Insider creates one if you leave it out. */
  traceId?: string;
  variationId?: number | string;
}
export interface EurekaListPayload extends EurekaPayload {
  products: EurekaProduct[];
}
export interface EurekaProductPayload extends EurekaPayload {
  product: EurekaProduct;
}
/** Which fields of an event were missing or wrong. The event is sent anyway. */
export interface EurekaValidation {
  status: boolean;
  validations: string[];
}

type EventType =
  | "add-to-cart"
  | "product-click"
  | "product-list-view"
  | "search";
export interface EurekaEvent extends EurekaPayload {
  builderId: number | string;
  eventType: EventType;
  listValue?: string;
  product?: EurekaProduct;
  products?: EurekaProduct[];
  query?: string;
  source: NonNullable<EurekaPayload["source"]>;
}

const collector = "https://eurekaevent.api.useinsider.com/api/v1/events";
const platforms = {
  mobile: "mobile-web",
  tablet: "tablet-web",
  web: "desktop-web",
} as const;

/** Name what is wrong with an event, in Insider's words. */
const validate = (event: EurekaEvent): EurekaValidation => {
  const validations: string[] = [];
  const check = (name: string, isValid: boolean, type: string) => {
    if (!isValid) {
      validations.push(
        `${name} must be ${type} for log type ${event.eventType}`
      );
    }
  };
  const checkProduct = (name: string, { id, price }: Fields) => {
    check(`${name}.id`, isText(id), "string");
    check(`${name}.price`, isNumber(price), "number");
  };
  check("builderId", isNumber(event.builderId), "number");
  check("pagination", isFields({ ...event }.pagination), "object");
  if (event.pagination) {
    check(
      "pagination.resultCount",
      isNumber(event.pagination.resultCount),
      "number"
    );
  }
  const isListing =
    event.eventType === "product-list-view" ||
    (event.eventType !== "search" &&
      event.source.endsWith("-listing") &&
      event.source !== "search-listing");
  const checkValue = () => {
    if (isListing) {
      check("listValue", isText(event.listValue), "string");
    } else {
      check("query", isText(event.query), "string");
    }
  };
  if (event.eventType === "product-list-view" || event.eventType === "search") {
    checkValue();
    check("products", Array.isArray(event.products), "array");
    for (const [index, product] of (event.products ?? []).entries()) {
      checkProduct(`products[${index}]`, product);
    }
  } else {
    check("product", isFields(event.product), "object");
    if (event.product) {
      checkProduct("product", event.product);
    }
    checkValue();
  }
  return { status: validations.length === 0, validations };
};

/** Send events about searches, and remember the products that they name. */
export const createEurekaTracking = (
  site: Site,
  parts: {
    requests: Pick<EurekaRequests, "strategyOf">;
    segments: UserSegments;
    storage: EurekaStorage;
    traces: Map<string, string>;
  }
) => {
  const { currencies, device, network, rules, session, settings } = site;
  const { requests, segments, storage, traces } = parts;
  // Insider reads the ID when its file loads, before a new visitor gets one.
  const user = site.visitor.earlier || "defaultUserId";
  const newTrace = () => `${user}-${Math.round(Date.now() / 1000)}`;

  const traceOf = (event: EurekaEvent) => {
    if (event.traceId) {
      return event.traceId;
    }
    const known = traces.get(event.source);
    const isSameSearch =
      event.eventType === "search" &&
      Boolean(event.query) &&
      traces.get("query") === event.query;
    const isFollowUp =
      event.eventType === "add-to-cart" || event.eventType === "product-click";
    return (isSameSearch || isFollowUp ? known : undefined) || newTrace();
  };
  const variationOf = (event: EurekaEvent) =>
    Number(
      event.variationId ||
        (event.integrationType === "api"
          ? event.builderId
          : segments.active(event.builderId) || 0)
    );
  const common = (event: EurekaEvent): Fields => ({
    campId: event.builderId,
    eventType: event.eventType,
    integrationType: event.integrationType || "sdk",
    platform: platforms[device.platform],
    source: event.source,
    strategyId: event.strategyId || requests.strategyOf(event.builderId),
    userId: user,
    variationId: variationOf(event),
  });
  const list = (event: EurekaEvent): Fields => {
    const { facets = [], pagination, sorting } = event;
    return {
      currentPage: pagination?.currentPage || 0,
      facets: facets.map(({ field, values }) => ({ field, values })),
      itemsPerPage: pagination?.itemsPerPage || 0,
      resultCount: Number.isFinite(pagination?.resultCount)
        ? pagination?.resultCount
        : 1,
      sessionId: session.id,
      sorting: sorting || "Relevancy",
      totalPages: pagination?.totalPages || 0,
      traceId: traceOf(event),
    };
  };
  const describe = (product: EurekaProduct): Fields => {
    const currency = String(rules("getCurrency") ?? "");
    const { preferred } = currencies;
    // A page without types can pass a formatted price.
    const amount = leadingNumber(
      String(product.price ?? 0).replaceAll(/[^\d.-]/gu, "")
    );
    return {
      ...product,
      convertedPrice:
        currency === preferred
          ? product.price || 0
          : currencies.convert(amount || 0, currency, preferred),
      currency,
      preferredCurrency: preferred,
      quantity: product.quantity || 1,
    };
  };

  const post = (event: Fields) =>
    network.postJson(collector, event, {
      headers: {
        ...(settings.eureka.authToken !== undefined && {
          "x-auth-token": settings.eureka.authToken,
        }),
        "x-partner-config-key": `${settings.partner.pId}-${String(rules("getLocale"))}`,
      },
    });
  /** Remember the product, so that a later order counts for the search. */
  const refer = (event: Fields, product: Fields, flags: Fields) => {
    const id = event.variationId;
    const known = storage.referred(id);
    if (known.some((item) => item.id === product.id)) {
      storage.setReferred(
        id,
        known.map((item) =>
          item.id === product.id
            ? {
                ...item,
                productData: { ...fieldsOf(item.productData), ...flags },
              }
            : item
        )
      );
      return;
    }
    storage.addReferred(id, {
      builderId: event.campId,
      campaignId: id,
      groupCode: product.groupCode,
      id: product.id,
      isResultFound: Number(product.resultCount) > 0,
      productData: {
        ...event,
        ...product,
        ...flags,
        searchSessionId: product.traceId,
      },
      resultCount: product.resultCount,
      sessionId: product.sessionId,
      windowStartedAt: Math.round(Date.now() / 1000),
    });
  };
  const sendList = (event: EurekaEvent) => {
    if (Array.isArray(event.products)) {
      const details = list(event);
      const value: Fields =
        event.eventType === "search"
          ? { query: event.query }
          : { listValue: event.listValue };
      const sent = { ...common(event), ...details, ...value };
      traces.set(event.source, String(details.traceId));
      if (event.eventType === "search") {
        traces.set("query", event.query ?? "");
      }
      storage.extendSearch(sent.variationId);
      post({ ...sent, products: event.products.map(describe) });
    }
  };
  const sendProduct = (event: EurekaEvent) => {
    if (event.product) {
      const start = common(event);
      const product: Fields = {
        ...list(event),
        clickPosition: event.product.displayPosition,
        ...describe(event.product),
        ...(event.source === "category-listing"
          ? { listValue: event.listValue }
          : { query: event.query }),
      };
      const isAdded = event.eventType === "add-to-cart";
      if (isAdded) {
        const known = storage
          .referred(start.variationId)
          .find(({ id }) => id === product.id);
        product.attributionWindow = storage.windows(known ?? {}).map(String);
      }
      refer(start, product, {
        productPage: true,
        ...(isAdded && { addedToCart: true }),
      });
      post({ ...start, product });
    }
  };
  return {
    send(event: EurekaEvent) {
      if (event.product) {
        sendProduct(event);
      } else {
        sendList(event);
      }
    },
  };
};
export type EurekaTracking = ReturnType<typeof createEurekaTracking>;

/** Report searches that a page made itself, so that Insider can learn from them. */
export const createEurekaEvents = (send: (event: EurekaEvent) => void) => {
  const report = (event: EurekaEvent) => {
    send(event);
    return validate(event);
  };
  const afterListing =
    (eventType: "add-to-cart" | "product-click") =>
    (
      builderId: number,
      listValue: string,
      payload: EurekaProductPayload
    ): EurekaValidation =>
      report({
        ...payload,
        builderId,
        eventType,
        listValue,
        source: payload.source || "category-listing",
      });
  const afterSearch =
    (eventType: "add-to-cart" | "product-click") =>
    (
      builderId: number,
      query: string,
      payload: EurekaProductPayload
    ): EurekaValidation =>
      report({
        ...payload,
        builderId,
        eventType,
        query,
        source: payload.source || "search-listing",
      });
  return {
    productAddToCartAfterListing: afterListing("add-to-cart"),
    productAddToCartAfterSearch: afterSearch("add-to-cart"),
    productClickAfterListing: afterListing("product-click"),
    productClickAfterSearch: afterSearch("product-click"),
    /** The visitor sees the products of a category or a brand. */
    productListingView: (
      builderId: number,
      listValue: string,
      payload: EurekaListPayload
    ): EurekaValidation =>
      report({
        ...payload,
        builderId,
        eventType: "product-list-view",
        listValue,
        source: payload.source || "category-listing",
      }),
    search: (
      builderId: number,
      query: string,
      payload: EurekaListPayload
    ): EurekaValidation =>
      report({
        ...payload,
        builderId,
        eventType: "search",
        query,
        source: payload.source || "search-listing",
      }),
  };
};
export type EurekaEvents = ReturnType<typeof createEurekaEvents>;
