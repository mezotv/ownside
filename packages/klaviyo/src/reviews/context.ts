import type { Fields } from "@ownside/core/values";

import type { Batch } from "./batch.js";
import type { FilterStore } from "./filters.js";
import type { Look } from "./look.js";
import type { ReviewService } from "./service.js";

/** The page where a customer writes. */
export type Writing = "question" | "review";

export type Tab = "questions" | "reviews" | "storeReviews";

/** What the parts of one list of reviews share. */
export interface ListContext {
  readonly batch: Batch;
  readonly filters: FilterStore;
  /** Whether the block shows all reviews of the shop instead of one product. */
  readonly isAll: boolean;
  readonly look: Look;
  readonly service: ReviewService;
  readonly signal: AbortSignal;
  readonly write: (kind: Writing, productId: string) => void;
}

/** Klaviyo's name for the block in its reports. */
export const widgetDetails = ({
  isAll,
}: Pick<ListContext, "isAll">): Fields => ({
  is_all_reviews: isAll,
  widget: isAll ? "allReviewsWidget" : "reviewsWidget",
});

/** Whether a part shows. Some parts have a fixed answer in the list of all reviews. */
export const shows = (
  { isAll, look }: Pick<ListContext, "isAll" | "look">,
  setting: string,
  inAll?: boolean
) => (isAll && inAll !== undefined ? inAll : look.has(setting));
