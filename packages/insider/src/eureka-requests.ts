import { isText, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Campaigns } from "./campaigns.js";
import { debug, LEVEL } from "./debug.js";
import type { Site } from "./site.js";
import type { UserSegments } from "./user-segments.js";

export interface EurekaOptions {
  /** Filters, for example `{ field: "color", values: ["Blue"] }`. */
  facets?: { field: string; values: (number | string)[] }[];
  pagination?: { from?: number; size?: number };
  /** For example "PriceAscending". */
  sorting?: string;
}
export interface ListingOptions extends EurekaOptions {
  /** Get the IDs of the products only. */
  onlyId?: boolean;
}
export type CollectionType = "AllProducts" | "Brand" | "Category";
type Id = number | string;

/** What Insider's search answered with an error. */
export class EurekaRequestError extends Error {
  readonly reply: Value;
  readonly status: number;
  constructor(status: number, reply: Value) {
    super(`Insider's search answered with status ${status}`);
    this.name = "EurekaRequestError";
    this.reply = reply;
    this.status = status;
  }
}

const base = "https://eureka.api.useinsider.com/api/web";
const longestAddress = 2048;
const collections = new Set(["Category", "Brand", "AllProducts"]);

const checked = (isValid: boolean, method: string, problem: string) => {
  if (!isValid) {
    debug(`[EurekaSdk] ${method}: ${problem}`, LEVEL.warning);
    throw new TypeError(problem);
  }
};
const checkId = (id: Id) =>
  checked(
    isText(id) || Number.isFinite(id),
    "validateCampId",
    "campId must be a number or string"
  );
const checkQuery = (query: string) =>
  checked(
    isText(query) && query !== "",
    "validateQuery",
    "query must be a non-empty string"
  );
const checkCollection = (type: string, page: string) => {
  checked(
    isText(type) && type !== "",
    "validateCollectionType",
    "collectionType must be a non-empty string"
  );
  checked(
    collections.has(type),
    "validateCollectionType",
    `collectionType must be one of: ${[...collections].join(", ")}. Got: ${type}`
  );
  checked(
    type === "AllProducts" || (isText(page) && page !== ""),
    "validateProductListingParams",
    `listingPageName is required for collectionType "${type}"`
  );
};

const describe = ({ facets, pagination = {}, sorting }: EurekaOptions) => {
  const { from = 0, size = 10 } = pagination;
  const filters = (Array.isArray(facets) ? facets : []).filter(
    ({ field, values }) => Boolean(field) && values.length > 0
  );
  return {
    filters: filters.map(({ field, values }) => [field, ...values].join("~")),
    from: Math.max(from, 0),
    // Insider separates filters with commas, so such a value needs a request body.
    needsBody: filters.some(({ values }) =>
      values.some((value) => String(value).includes(","))
    ),
    size: size > 0 ? size : 10,
    sorting: sorting || "Relevancy",
  };
};
const queryOf = (values: Fields) =>
  Object.entries(values)
    .map((pair) => pair.map((item) => encodeURIComponent(String(item))))
    .map((pair) => pair.join("="))
    .join("&");

/** Get data from Insider's search. */
export const createEurekaRequests = (
  site: Site,
  campaigns: Campaigns,
  segments: UserSegments
) => {
  const { network, rules, settings, signal, visitor } = site;
  const context = (): Fields => ({
    c: rules("getCurrency"),
    l: rules("getLocale"),
    p: settings.partner.pId,
    u: visitor.id || "insiderTestUserId",
  });
  const send = async (builder: Id, url: string, body?: Fields) => {
    const answer = Promise.withResolvers<Value>();
    const headers = {
      ...(settings.eureka.authToken !== undefined && {
        "x-auth-token": settings.eureka.authToken,
      }),
      "x-campaign-id": String(builder),
      "x-user-agent": "eureka-sdk",
    };
    if (signal.aborted) {
      answer.reject(signal.reason);
    }
    signal.addEventListener("abort", () => answer.reject(signal.reason), {
      once: true,
    });
    const receive = (reply: { ok: boolean; status: number; text: string }) => {
      const value = parseValue(reply.text) ?? reply.text;
      if (reply.ok) {
        answer.resolve(value);
      } else {
        answer.reject(new EurekaRequestError(reply.status, value));
      }
    };
    if (body) {
      network.postJson(url, body, { headers }, receive);
    } else {
      network.get(url, receive, {
        headers: { "Content-Type": "application/json", ...headers },
      });
    }
    return await answer.promise;
  };
  const query = async (
    builder: Id,
    url: string,
    values: Fields,
    { filters, needsBody }: ReturnType<typeof describe>
  ) => {
    // The body of a request keeps filters with commas apart.
    const data = { ...values, a: needsBody ? filters : filters.join(",") };
    const isLong = url.length + JSON.stringify(data).length > longestAddress;
    return await (needsBody || isLong
      ? send(builder, url, data)
      : send(builder, `${url}?${queryOf(data)}`));
  };
  const insight = async (builder: Id, insightTypes: "popular" | "recent") => {
    checkId(builder);
    const { l: locale, p: partner, u: user } = context();
    const values = { insightTypes, l: locale || "", p: partner, u: user };
    return await send(
      builder,
      `${base}/suggestions/search-highlights?${queryOf(values)}`
    );
  };
  const strategyOf = (builder: Id) =>
    campaigns.get(segments.active(builder) ?? "")?.sid || "";

  return {
    async clearRecentSearch(builder: Id, id?: Id) {
      checkId(builder);
      const { l: locale, p: partner, u: user } = context();
      const path = `/query-history/recent-searches/clear${id === undefined ? "" : "/item"}`;
      const values = {
        l: locale,
        p: partner,
        u: user,
        ...(id !== undefined && { id }),
      };
      return await send(builder, `${base}${path}?${queryOf(values)}`);
    },
    popularSearch: async (builder: Id) => await insight(builder, "popular"),
    /** Get the products of a category or a brand. */
    async productListing(
      builder: Id,
      type: CollectionType,
      page = "",
      options: ListingOptions = {}
    ) {
      checkId(builder);
      checkCollection(type, page);
      const details = describe(options);
      return await query(
        builder,
        `${base}/collections/${type}`,
        {
          ...context(),
          onlyId: options.onlyId ?? false,
          pf: details.from,
          ps: details.size,
          sid: strategyOf(builder),
          sortingType: details.sorting,
          st: details.sorting,
          ...(type !== "AllProducts" && { cf: page }),
        },
        details
      );
    },
    recentSearch: async (builder: Id) => await insight(builder, "recent"),
    async search(builder: Id, text: string, options: EurekaOptions = {}) {
      checkId(builder);
      checkQuery(text);
      const details = describe(options);
      return await query(
        builder,
        `${base}/search`,
        {
          ...context(),
          pf: details.from,
          ps: details.size,
          q: text,
          sid: strategyOf(builder),
          st: details.sorting,
        },
        details
      );
    },
    strategyOf,
    async suggestion(builder: Id, text: string) {
      checkId(builder);
      checkQuery(text);
      const { l: locale, p: partner } = context();
      const values = { l: locale, p: partner, q: text };
      return await send(
        builder,
        `${base}/suggestions/query?${queryOf(values)}`
      );
    },
  };
};
export type EurekaRequests = ReturnType<typeof createEurekaRequests>;
