import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { widgetDetails } from "./context.js";
import type { ListContext } from "./context.js";
import { pictureIds, pictureUrl, videosOf } from "./data.js";
import { openDialog } from "./dialog.js";
import { buildStars, icon } from "./icons.js";
import {
  division,
  editedMark,
  iconControl,
  incentiveBadge,
  verifiedBadge,
} from "./parts.js";
import { createSlides, slide } from "./slides.js";

const most = 30;
const longest = 512;

interface Medium {
  id: string;
  review: Fields;
  /** Only a video has these. */
  video?: { poster: string; url: string };
}
interface LightboxOptions {
  id: string;
  productId: string;
  /** The review that the visitor clicked. The summary knows its ID only. */
  review: Fields;
}

/** The chosen picture comes first, then the others of the same review. */
const collect = (
  { look }: ListContext,
  reviews: readonly Fields[],
  chosen: LightboxOptions
) => {
  const media = reviews.flatMap((review): Medium[] => [
    ...pictureIds(review).map((id) => ({ id, review })),
    ...videosOf(review.videos, look.playsVideo).map((video) => ({
      id: String(video.uuid ?? ""),
      review,
      video: {
        poster: textOf(video.thumbnail_url) ?? "",
        url: textOf(video.url) ?? "",
      },
    })),
  ]);
  const rank = ({ id, review }: Medium) => {
    if (id === chosen.id) {
      return 0;
    }
    return String(review.id) === String(chosen.review.id) ? 1 : 2;
  };
  return media.toSorted((first, second) => rank(first) - rank(second));
};

const altOf = ({ review }: Medium) =>
  textOf(review.title) || textOf(review.content);

const buildLarge = (
  context: ListContext,
  medium: Medium,
  signal: AbortSignal
) => {
  const { id, review, video } = medium;
  if (video) {
    // A poster can come wrapped in the address of a resizing service.
    const [, original] = video.poster.split("/plain/");
    const player = element("video", {
      controls: true,
      controlslist: "nodownload noplaybackrate",
      disablepictureinpicture: true,
      poster: original ?? video.poster,
      preload: "none",
      src: video.url,
    });
    return division("gallery_lightbox_video_container", player);
  }
  const image = element("img", {
    alt: altOf(medium),
    loading: "lazy",
    src: pictureUrl(id, "large"),
  });
  const read = () => ({
    image_id: id,
    product_id: fieldsOf(review.product).catalog_item_id,
    review_content: textOf(review.content)?.slice(0, longest),
    review_id: review.id,
    review_rating: review.rating,
    ...widgetDetails(context),
  });
  context.batch.impression(image, "impression.reviewImage", read, signal);
  context.batch.click(image, "click.reviewImage", read, signal);
  return division("gallery_lightbox_thumbnail_container", image);
};

const buildThumbnail = (medium: Medium, choose: () => void) => {
  const image = element("img", {
    alt: altOf(medium),
    loading: "lazy",
    src: medium.video?.poster ?? pictureUrl(medium.id, "tiny"),
  });
  const node = slide(
    image,
    ...(medium.video
      ? [
          division(
            "gallery_lightbox_thumbnail_video_indicator",
            icon("play", 20)
          ),
        ]
      : [])
  );
  node.addEventListener("click", choose);
  return node;
};

const describe = ({ look }: ListContext, review: Fields) => {
  const title = textOf(review.title);
  const marks = division(
    "lightbox__right__meta",
    verifiedBadge(look, review),
    incentiveBadge(look, review)
  );
  marks.style.setProperty("margin-bottom", "0");
  return [
    division(
      "lightbox__right__header",
      element(
        "div",
        {},
        buildStars(look, Number(review.rating), "review_star_size")
      ),
      division(
        "lightbox__time_badge",
        division("lightbox__timestamp", look.age(review.created_at)),
        review.edited ? editedMark(look) : undefined
      )
    ),
    ...(title ? [element("h4", {}, title)] : []),
    division(
      "lightbox__right__meta",
      element("strong", {}, textOf(review.author)),
      marks
    ),
    element("p", {}, textOf(review.content)),
  ];
};

const loadReviews = async (
  { service }: ListContext,
  { productId, review }: LightboxOptions
) => {
  const page = await service.readPage(productId, { limit: most, media: true });
  const isKnown = page.reviews.some(
    ({ id }) => String(id) === String(review.id)
  );
  // The first page may lack the review that the visitor clicked.
  return isKnown || !pictureIds(review).length
    ? page.reviews
    : [review, ...page.reviews];
};

/** Show the pictures of all customers, each with its review. */
export const openLightbox = async (
  context: ListContext,
  options: LightboxOptions
) => {
  const { look } = context;
  const { close, node, signal } = openDialog(context.signal, {
    className: "kl_reviews__lightbox_background klaviyo-swiper-wrapper",
    label: look.say("customerReviews"),
  });
  const left = division("lightbox__left");
  const right = division("lightbox__right");
  const previous = iconControl("left", "", look.say("slideshowPrevButton"));
  const next = iconControl("right", "", look.say("slideshowNextButton"));
  const list = division("lightbox__image_list", previous, next);
  const closer = iconControl(
    "close",
    "kl_reviews__close_button",
    look.say("modalCloseButton")
  );
  closer.addEventListener("click", close);
  node.append(
    division(
      "lightbox__content_wrapper",
      closer,
      division("lightbox__container", left, right)
    ),
    list
  );
  try {
    const reviews = await loadReviews(context, options);
    if (signal.aborted) {
      return;
    }
    const media = collect(context, reviews, options);
    const slides = createSlides(
      media.map((medium) => slide(buildLarge(context, medium, signal))),
      signal
    );
    const thumbnails = media.map((medium, index) =>
      buildThumbnail(medium, () => slides.go(index))
    );
    const row = createSlides(thumbnails, signal);
    left.append(slides.node);
    previous.after(row.node);
    let shown = -1;
    const show = (index: number) => {
      const medium = media[index];
      if (!medium || index === shown) {
        return;
      }
      shown = index;
      for (const player of left.querySelectorAll("video")) {
        player.pause();
      }
      for (const [position, thumbnail] of thumbnails.entries()) {
        thumbnail.classList.toggle(
          "swiper-slide-thumb-active",
          position === index
        );
      }
      row.go(index - 2);
      right.replaceChildren(...describe(context, medium.review));
    };
    slides.connect(previous, next);
    slides.observe(show);
    show(0);
    document.addEventListener(
      "keydown",
      ({ key }) => {
        if (key === "ArrowLeft" || key === "ArrowRight") {
          slides.go(shown + (key === "ArrowLeft" ? -1 : 1));
        }
      },
      { signal }
    );
  } catch {
    // The dialog stays empty and the visitor can close it.
  }
};
