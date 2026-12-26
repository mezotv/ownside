import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { buildAnswers } from "./answers.js";
import { shows, widgetDetails } from "./context.js";
import type { ListContext, Tab } from "./context.js";
import { listFields, pictureIds, pictureUrl, videosOf } from "./data.js";
import { buildRating, icon } from "./icons.js";
import {
  activate,
  division,
  editedMark,
  incentiveBadge,
  shopBadge,
  span,
  verifiedBadge,
} from "./parts.js";

/** Open the pictures of a review, starting with one of them. */
export type OpenPicture = (id: string, review: Fields) => void;

interface ItemOptions {
  open: OpenPicture;
  /** Ends when the review leaves the list. */
  signal: AbortSignal;
  tab: Tab;
}

const noVariant = "Default Title";

const variantOf = (review: Fields) => {
  const id = review.product_variant_external_id;
  const title = textOf(
    listFields(fieldsOf(review.product).variants).find(
      (variant) => id && variant.external_id === id
    )?.title
  );
  return title === noVariant ? undefined : title;
};

const buildHead = (context: ListContext, review: Fields) => {
  const { look } = context;
  return division(
    "review_stars_and_time",
    shows(context, "review_stars", true) && review.type === "review"
      ? buildRating(look, review, "review_star_size")
      : undefined,
    division(
      "time_badge",
      shows(context, "review_timestamp", true)
        ? division("review__timestamp", look.age(review.updated_at))
        : undefined,
      review.edited ? editedMark(look) : undefined
    )
  );
};

const buildAuthor = (context: ListContext, review: Fields) => {
  const { isAll, look } = context;
  const author = textOf(review.author);
  const isMarked = review.is_store && !(isAll && look.storeTab);
  return division(
    "review__author",
    author && shows(context, "review_author", true)
      ? element("div", {}, author)
      : undefined,
    look.has("review_verified") ? verifiedBadge(look, review) : undefined,
    isMarked
      ? span(
          "store_review_badge",
          icon("store", 14),
          element("span", {}, look.say("storeReview"))
        )
      : undefined,
    shows(context, "review_incentivized", true)
      ? incentiveBadge(look, review)
      : undefined,
    review.order_purchase_date && shows(context, "order_timestamp", true)
      ? span(
          "review__order_timestamp",
          "• ",
          look.say(
            "purchasedDate",
            { date: look.age(review.order_purchase_date) },
            "Purchased {date}"
          )
        )
      : undefined
  );
};

const buildWords = (context: ListContext, review: Fields) => {
  const { isAll, look } = context;
  const variant =
    !isAll && look.account.review_variants_separately
      ? variantOf(review)
      : undefined;
  return element(
    "div",
    {},
    shows(context, "review_title", true)
      ? division("review__title", textOf(review.title))
      : undefined,
    buildAuthor(context, review),
    shows(context, "review_body", true)
      ? element(
          "p",
          { class: "kl_reviews__review__content" },
          textOf(review.content)
        )
      : undefined,
    variant && look.has("review_variant")
      ? element(
          "p",
          { class: "kl_reviews__review__variant" },
          look.say("variant", { variant }, "Variant: {variant}")
        )
      : undefined
  );
};

const buildPictures = (
  context: ListContext,
  review: Fields,
  { open, signal }: ItemOptions
) => {
  const alt = textOf(review.title) || textOf(review.content);
  const videos = videosOf(review.videos, context.look.playsVideo).map(
    (video) => {
      const node = element(
        "div",
        {
          class:
            "kl_reviews__review__image_container kl_reviews__video_container",
          role: "button",
          tabindex: 0,
        },
        element("img", {
          alt,
          class: "kl_reviews__review__image",
          src: textOf(video.thumbnail_url),
        }),
        division("video_overlay", icon("play", 60))
      );
      activate(node, () => {
        if (video.uuid) {
          open(String(video.uuid), review);
        }
      });
      return node;
    }
  );
  const pictures = pictureIds(review).map((id) => {
    const node = element(
      "div",
      {
        class: "kl_reviews__review__image_container",
        role: "button",
        tabindex: 0,
      },
      element("img", {
        alt,
        class: "kl_reviews__review__image",
        src: pictureUrl(id, "medium"),
      })
    );
    activate(node, () => open(id, review));
    const read = () => ({
      image_id: id,
      is_all_reviews: context.isAll,
      product_id: fieldsOf(review.product).catalog_item_id,
      review_content: review.content,
      review_id: review.id,
      review_rating: review.rating,
    });
    context.batch.impression(node, "impression.reviewImage", read, signal);
    context.batch.click(node, "click.reviewImage", read, signal);
    return node;
  });
  return division("review__image_row", ...videos, ...pictures);
};

const buildProduct = ({ look }: ListContext, product: Fields) => {
  const name = textOf(product.name) ?? "";
  const picture = textOf(product.image_url);
  return division(
    "review__product_card",
    element(
      "a",
      {
        class: "kl_reviews__review__product_card__container",
        href: textOf(product.url),
      },
      picture
        ? element("img", { alt: name, src: picture })
        : icon("picture", 64, name),
      division(
        "review__product_card__details",
        division("review__product_card__details__name", name),
        division(
          "review__product_card__details__review_info",
          String(product.star_rating ?? ""),
          " ★ ·",
          " ",
          look.count(product.review_count)
        )
      ),
      division("review__product_card__carat", icon("right", 16))
    )
  );
};

const buildReply = ({ look }: ListContext, review: Fields) => {
  const words = textOf(review.public_reply_content);
  if (!words) {
    return;
  }
  const shop = textOf(look.shop.shop_name);
  const title =
    shop && look.texts.shopReplied
      ? look.say("shopReplied", { store_name: shop })
      : look.say("brandResponseTitle");
  return division(
    "review__response",
    element(
      "p",
      { class: "kl_reviews__review__response_title" },
      title,
      " ",
      review.public_reply_updated_at
        ? look.age(review.public_reply_updated_at)
        : undefined
    ),
    element("p", { class: "kl_reviews__review__response_content" }, words)
  );
};

const track = (
  context: ListContext,
  node: HTMLElement,
  review: Fields,
  signal: AbortSignal
) => {
  const isReview = review.type === "review";
  const { is_all_reviews: isAll, widget } = widgetDetails(context);
  const productId = fieldsOf(review.product).catalog_item_id;
  const read = (): Fields =>
    isReview
      ? {
          is_all_reviews: isAll,
          product_id: productId,
          review_content: review.content,
          review_id: review.id,
          review_rating: review.rating,
          widget,
        }
      : {
          product_id: productId,
          question_content: review.content,
          question_id: review.id,
          widget,
        };
  context.batch.impression(
    node,
    isReview ? "impression.review" : "impression.question",
    read,
    signal
  );
  context.batch.click(node, "click.review", read, signal);
};

/** One review, or one question of a customer. */
export const buildItem = (
  context: ListContext,
  review: Fields,
  options: ItemOptions
) => {
  const isStoreTab = options.tab === "storeReviews";
  const product = fieldsOf(review.product);
  const node = division(
    "review_item",
    element(
      "div",
      {},
      buildHead(context, review),
      buildWords(context, review),
      ...buildAnswers(context, review),
      shows(context, "review_media", true) && !isStoreTab
        ? buildPictures(context, review, options)
        : undefined,
      shopBadge(context.look, review),
      context.isAll && review.product && !isStoreTab
        ? buildProduct(context, product)
        : undefined,
      shows(context, "review_store_reply", false)
        ? buildReply(context, review)
        : undefined
    )
  );
  track(context, node, review, options.signal);
  return node;
};
