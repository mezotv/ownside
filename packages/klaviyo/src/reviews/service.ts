import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import { readReply } from "../replies.js";
import { joinProducts, listFields } from "./data.js";
import type { Page, Query } from "./data.js";
import { ReviewServiceError } from "./service-error.js";

const mostRelevant = 3;

export const pageCountry = () =>
  document
    .querySelector('meta[property="og:country"]')
    ?.getAttribute("content") ?? "";
const shopCountry = () => {
  const host: Window & { Shopify?: { country?: string } } = window;
  return host.Shopify?.country || pageCountry();
};

const queryOf = (company: string, productId: string, query: Query) => {
  const search = new URLSearchParams({
    company_id: company,
    filter: query.text ?? "",
    kl_review_uuid: query.reviewId ?? "",
    limit: String(query.limit),
    media: String(query.media ?? false),
    offset: String(query.offset ?? 0),
    product_id: productId,
    sort: String(query.sort ?? mostRelevant),
    type: query.type ?? "reviews",
  });
  const optional = {
    custom_questions: query.answers && JSON.stringify(query.answers),
    preferred_country: query.country ?? shopCountry(),
    rating: query.rating ? String(query.rating) : undefined,
    subtype: query.subtype,
    tz: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    variant_id: query.variant,
  };
  for (const [name, value] of Object.entries(optional)) {
    if (value) {
      search.append(name, value);
    }
  }
  return search;
};

/** Reads reviews. Accounts in Europe have a service of their own. */
export class ReviewService {
  /** Where customers write a review or a question. */
  readonly pages: string;
  private readonly base: string;
  private readonly company: string;
  private readonly signal: AbortSignal;

  constructor(signal: AbortSignal, company: string) {
    this.signal = signal;
    this.company = company;
    const isEuropean = /^\w{4}eo$/u.test(company);
    this.base = isEuropean
      ? "https://reviews-app.eu.klaviyo.com/reviews/api/"
      : "https://fast.a.klaviyo.com/reviews/api/";
    this.pages = isEuropean
      ? "https://reviews-app.services.eu.klaviyo.com"
      : "https://reviews-app.services.klaviyo.com";
  }

  private async read(path: string, search: URLSearchParams) {
    const response = await fetch(`${this.base}${path}?${search.toString()}`, {
      signal: this.signal,
    });
    // Klaviyo reads the body of any reply, whatever its status is.
    const reply = parseFields(await readReply(response));
    if (!reply) {
      throw new ReviewServiceError(`No JSON from ${path}`);
    }
    return reply;
  }

  private search(entries: Record<string, string> = {}) {
    return new URLSearchParams({ company_id: this.company, ...entries });
  }

  readSettings(language: string | undefined) {
    return this.read(
      "client_onsite_widgets/",
      this.search(language ? { lang: language } : {})
    );
  }

  /** Rating and number of reviews of several products. */
  async readProducts(ids: readonly string[]) {
    const reply = await this.read(
      "client_reviews/",
      this.search({ products: JSON.stringify(ids) })
    );
    return listFields(reply.products);
  }

  async readFeatured() {
    const reply = await this.read("featured_reviews/", this.search());
    return joinProducts(reply.reviews, listFields(reply.products));
  }

  /** Products that belong together share their reviews. */
  private async groupOf(productId: string) {
    try {
      const reply = await this.read(
        `client_reviews/${encodeURIComponent(productId)}/grouped_id/`,
        this.search()
      );
      return textOf(reply.grouped_id) ?? productId;
    } catch {
      return productId;
    }
  }

  async readPage(productId: string, query: Query): Promise<Page> {
    const group = await this.groupOf(productId);
    const reply: Fields = await this.read(
      `client_reviews/${encodeURIComponent(group)}/`,
      queryOf(this.company, group, query)
    );
    const product = isFields(reply.product) ? reply.product : undefined;
    const summary = fieldsOf(reply.summary);
    return {
      count: numberOf(reply.filtered_count) ?? numberOf(summary.review_count),
      hasMore: Boolean(reply.has_more),
      product,
      productId,
      reviews: joinProducts(reply.reviews, [
        ...listFields(reply.products),
        ...(product ? [product] : []),
      ]),
      shop: isFields(reply.shop) ? reply.shop : undefined,
      summary,
      variants: listFields(reply.variant_counts),
    };
  }
}
