import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, isText, listOf } from "@ownside/core/values";

/** One request for reviews or questions. */
export interface Query {
  answers?: Record<string, string[]> | undefined;
  /** Reviews from here come first. The store says it when this is not given. */
  country?: string;
  limit: number;
  media?: boolean | undefined;
  offset?: number;
  rating?: number | undefined;
  reviewId?: string;
  sort?: number;
  subtype?: "all" | "store" | undefined;
  text?: string;
  type?: "questions" | "reviews";
  variant?: string | undefined;
}

/** One page of reviews. The members of a review stay as Klaviyo names them. */
export interface Page {
  count: number | undefined;
  hasMore: boolean;
  product: Fields | undefined;
  /** What the page asked for: the ID of a product, or "all". */
  productId: string;
  reviews: Fields[];
  shop: Fields | undefined;
  summary: Fields;
  variants: Fields[];
}

export const listFields = (value: Value) => listOf(value).map(fieldsOf);

/** Give each review its product. */
export const joinProducts = (reviews: Value, products: readonly Fields[]) => {
  const known = new Map(
    products.map((product) => [product.external_id, product])
  );
  return listFields(reviews).map((review): Fields => ({
    ...review,
    product: review.product ?? known.get(review.product_external_id),
  }));
};

export const countRatings = (histogram: Value) =>
  listOf(histogram)
    .filter((item) => isNumber(item))
    .reduce((sum, item) => sum + item, 0);

/** The pictures of a review. They come as one text. */
export const pictureIds = ({ image_uuid: ids }: Fields) =>
  isText(ids) && ids ? ids.split(",") : [];

/** Videos without a preview picture never show. */
export const videosOf = (videos: Value, isAllowed: boolean) =>
  isAllowed
    ? listFields(videos).filter(({ thumbnail_url: picture }) => picture)
    : [];

const choices = new Set<Value>(["multi_select", "single_select"]);
const ranges = new Set<Value>(["centered_range", "range"]);
export const isChoice = ({ type }: Fields) => choices.has(type);
export const isRange = ({ type }: Fields) => ranges.has(type);
/** The answers that customers gave to a question with choices, with their number. */
export const totalsOf = ({ answer }: Fields) =>
  Object.entries(fieldsOf(fieldsOf(answer).aggregate_answer));

const storage = "plain/https://klaviyo.s3.amazonaws.com/reviews/images/";
const sizes = {
  large: "width:640",
  medium: "width:300/height:300",
  small: "width:260/height:260/resizing_type:fill",
  tiny: "width:40/height:40/resizing_type:fill",
} as const;
export const pictureUrl = (id: Value, size: keyof typeof sizes) =>
  `https://reviews-media.services.klaviyo.com/abc/${sizes[size]}/${storage}${String(id)}`;
