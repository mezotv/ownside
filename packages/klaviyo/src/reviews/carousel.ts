import type { Fields } from "@ownside/core/values";
import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Batch } from "./batch.js";
import { pictureIds, pictureUrl } from "./data.js";
import { buildRating } from "./icons.js";
import type { Look } from "./look.js";
import {
  division,
  editedMark,
  incentiveBadge,
  shopBadge,
  verifiedBadge,
} from "./parts.js";
import { arrows, createSlides, slide } from "./slides.js";

const longest = 512;

interface CarouselContext {
  batch: Batch;
  look: Look;
  signal: AbortSignal;
}

const buildPicture = (review: Fields, product: Fields) => {
  const [id] = pictureIds(review);
  const source = id ? pictureUrl(id, "large") : textOf(product.image_url);
  const image = element("img", {
    alt: textOf(product.name),
    class: "kl_reviews__carousel__image",
    src: source,
  });
  // The same picture fills the room beside one that does not fit.
  const background = division("carousel__image_background");
  if (image.src) {
    background.style.setProperty(
      "background-image",
      `url(${JSON.stringify(image.src)})`
    );
  }
  return division("carousel__image_wrapper", background, image);
};

const buildCard = (
  { batch, look, signal }: CarouselContext,
  review: Fields
) => {
  if (!review.product) {
    return;
  }
  const product = fieldsOf(review.product);
  const words =
    (review.is_quote_featured && textOf(review.smart_quote)) ||
    (textOf(review.content) ?? "");
  const title = textOf(review.title);
  const badge = shopBadge(look, review);
  const node = element(
    "a",
    { class: "kl_reviews__carousel__link", href: textOf(product.url) },
    look.read("display_carousel_image") === "true"
      ? buildPicture(review, product)
      : undefined,
    division(
      "carousel__review",
      division(
        "carousel__meta",
        buildRating(look, review, "star_size"),
        look.has("show_featured_carousel_date")
          ? division(
              "carousel__time_badge",
              division("carousel__timestamp", look.age(review.updated_at)),
              review.edited ? editedMark(look) : undefined
            )
          : undefined
      ),
      division(
        "carousel__content",
        division(
          "carousel__content__header",
          title ? division("carousel__content_title", title) : undefined,
          division("carousel__content_body", words)
        ),
        division(
          "carousel__footer",
          division(
            "carousel__author",
            look.has("show_featured_carousel_username")
              ? element("div", {}, textOf(review.author))
              : undefined,
            look.has("show_featured_carousel_verified_badge")
              ? verifiedBadge(look, review)
              : undefined,
            incentiveBadge(look, review)
          ),
          badge
            ? division("carousel__shop_syndication_badge", badge)
            : undefined
        )
      )
    )
  );
  const read = () => ({
    product_id: product.catalog_item_id,
    review_content: words.slice(0, longest),
    review_id: review.id,
    review_rating: review.rating,
  });
  batch.impression(node, "impression.carouselReview", read, signal);
  batch.click(node, "click.carouselReview", read, signal);
  return node;
};

const slideClass = (look: Look) => {
  const hasBorder = look.read("card_border_color") !== "unset";
  const parts = [
    ...(look.has("card_shadow") ? ["shadow"] : []),
    ...(hasBorder ? ["border"] : []),
  ];
  return ["carousel__slide", ...parts].join("--");
};

/** The reviews that the shop picked, in a row that moves. */
export const buildCarousel = (
  context: CarouselContext,
  reviews: readonly Fields[]
) => {
  const { batch, look, signal } = context;
  const wanted = numberOf(look.read("featured_reviews_per_page")) ?? 3;
  const others = reviews.length - 1;
  const wide = others < wanted ? Math.max(1, others) : wanted;
  const name = slideClass(look);
  const slides = createSlides(
    reviews.map((review) => slide(division(name, buildCard(context, review)))),
    signal
  );
  slides.node.style.setProperty("--kl-slides-wide", String(wide));
  slides.node.style.setProperty("--kl-slides", String(Math.min(2, wide)));
  const { next, previous } = arrows(
    look.say("slideshowPrevButton"),
    look.say("slideshowNextButton")
  );
  slides.connect(previous, next);
  const headline = look.has("show_featured_carousel_headline")
    ? textOf(look.read("featured_carousel_headline"))
    : undefined;
  const node = element(
    "div",
    {
      class: "kl_reviews__carousel klaviyo-swiper-wrapper",
      id: "klaviyo-reviews-carousel-wrapper",
    },
    headline
      ? element("h2", { class: "kl_reviews__carousel__header" }, headline)
      : undefined,
    previous,
    slides.node,
    next
  );
  const read = () => ({ review_count: reviews.length });
  batch.impression(node, "impression.carouselWidget", read, signal);
  batch.click(node, "click.carouselWidget", read, signal);
  batch.view("pageview.carouselWidget", read());
  return node;
};
