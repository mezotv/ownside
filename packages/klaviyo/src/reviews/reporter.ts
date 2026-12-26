import type { Fields } from "@ownside/core/values";

import { reportMetrics } from "../api.js";
import type { Metric } from "../api.js";
import type { Batch } from "./batch.js";
import { UniqueFilter } from "./unique-filter.js";
import { pageDetails } from "./visitor.js";

/** Any of these means that the visitor has dealt with a review. */
const engagements = [
  "impression.review",
  "click.review",
  "impression.carouselReview",
  "click.carouselReview",
];

/** What all blocks of a page share: the visitor, and what already happened. */
export class Reporter {
  private readonly company: string;
  private readonly page = new UniqueFilter("kl-bloom-memory");
  private readonly seen = new Set<string>();
  private readonly session = new UniqueFilter(
    "kl-bloom-session",
    "sessionStorage"
  );
  private readonly signal: AbortSignal;
  private readonly user = new UniqueFilter("kl-bloom-local", "localStorage");

  constructor(signal: AbortSignal, company: string) {
    this.signal = signal;
    this.company = company;
  }

  send(events: Metric[]) {
    void reportMetrics(this.signal, this.company, "reviews-onsite", events);
  }

  /** Say that a kind of block is on the page. */
  hydrate(metric: string) {
    this.send([
      {
        event_details: pageDetails(),
        log_to_s3: true,
        log_to_statsd: true,
        metric,
      },
    ]);
  }

  isFirst(metric: string, details: Fields) {
    const key = `${metric}-${JSON.stringify(Object.entries(details).toSorted())}`;
    const isNew = !this.seen.has(key);
    this.seen.add(key);
    return isNew;
  }

  /** Whether the same thing happened before to this visitor. */
  compare(metric: string, details: Fields): Fields {
    const filters = [this.user, this.session, this.page];
    for (const filter of filters) {
      filter.add(metric);
    }
    const event: Fields = { metric, payload: { eventDetails: details } };
    const [user, session, page] = filters.map((filter) => filter.add(event));
    return {
      unique_pageview: page,
      unique_session: session,
      unique_user: user,
    };
  }

  /** Report a product that came into the cart, once per browser. */
  addToCart(batch: Batch, item: Fields) {
    if (this.user.add(`${item.product_id}-${item.variant_id}`)) {
      batch.add("external.addedToCart", {
        engaged_with_review: engagements.some((metric) =>
          this.user.mayHave(metric)
        ),
        ...item,
      });
    }
  }
}
