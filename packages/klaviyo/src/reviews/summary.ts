import type { Fields } from "@ownside/core/values";
import { isNumber, listOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { buildSummaryAnswer, summaryQuestions } from "./answers.js";
import { shows } from "./context.js";
import type { ListContext } from "./context.js";
import { countRatings, listFields, pictureUrl, videosOf } from "./data.js";
import { average } from "./format.js";
import { buildStars, icon } from "./icons.js";
import { activate, button, division, span } from "./parts.js";
import type { OpenPicture } from "./review.js";

interface SummaryOptions {
  open: OpenPicture;
  product: Fields | undefined;
}

const mostAnswers = 3;

interface Picture {
  id: string;
  /** The review that has the picture. */
  review: Fields;
  source: string | undefined;
  title: string | undefined;
}

/** Pictures come in rows of three, so an incomplete row is left out. */
const complete = (pictures: Picture[]) => {
  if (pictures.length > 3 && pictures.length < 6) {
    return pictures.slice(0, 3);
  }
  return pictures.slice(0, 6);
};

const picturesOf = (
  { isAll, look }: ListContext,
  product: Fields | undefined,
  summary: Fields
) => {
  const shared = listFields(summary.review_images);
  const images =
    isAll && shared.length > 0 ? shared : listFields(product?.review_images);
  const videos = videosOf(
    isAll ? summary.review_videos : product?.videos,
    look.playsVideo
  );
  return complete([
    ...videos.map((video) => ({
      id: String(video.uuid),
      review: {},
      source: textOf(video.thumbnail_url),
      title: undefined,
    })),
    ...images.map((image) => ({
      id: String(image.uuid),
      review: { id: image.id },
      source: undefined,
      title: textOf(image.title),
    })),
  ]);
};

const buildPictures = (pictures: readonly Picture[], open: OpenPicture) => {
  let grid = "large_grid";
  if (pictures.length <= 5) {
    grid = pictures.length <= 2 ? "few_images" : "small_grid";
  }
  return division(
    "summary__image_grid",
    division(
      `summary__image_container--${grid}`,
      ...pictures.map(({ id, review, source, title }) => {
        const node = element(
          "div",
          {
            class: `kl_reviews__summary_image${source ? " kl_reviews__video_container" : ""}`,
            role: "button",
            tabindex: 0,
          },
          element("img", {
            alt: title ?? "",
            class: "kl_reviews__summary__image_photo",
            src: source ?? pictureUrl(id, "small"),
          }),
          source ? division("video_overlay", icon("play", 60)) : undefined
        );
        activate(node, () => open(id, review));
        return node;
      })
    )
  );
};

const buildAverage = ({ look }: ListContext, summary: Fields) => {
  const rating = average(summary.star_rating);
  const shown = look.number(rating);
  return division(
    "summary__average_and_stars",
    element(
      "div",
      {
        "aria-label": look.say("ariaLabelAverageStarsSummary", {
          rating: shown,
        }),
        class: "kl_reviews__summary__average",
        role: "img",
      },
      division("summary__average_value", shown, " "),
      division("summary__average_denominator", "/ 5")
    ),
    division(
      "summary__stars",
      buildStars(look, rating, "summary_star_size"),
      division(
        "summary__stars__count",
        look.count(countRatings(summary.rating_histogram))
      )
    )
  );
};

const buildHistogram = (
  { filters, look }: ListContext,
  counts: readonly number[]
) => {
  const total = counts.reduce((sum, item) => sum + item, 0);
  const rows = counts.map((count, index) => {
    const rating = index + 1;
    const share = total > 0 ? (count / total) * 100 : 0;
    const bar = division("histogram__bar--foreground");
    bar.style.setProperty("width", `${share}%`);
    const row = division(
      "histogram__row",
      element(
        "span",
        { "aria-hidden": "true", class: "kl_reviews__histogram__rating" },
        String(rating)
      ),
      icon("small", 10),
      element(
        "div",
        {
          "aria-label": look.say("ariaLabelForHistogramBar", {
            count: String(count),
            rating: String(rating),
          }),
          class: "kl_reviews__histogram__bar--background",
          role: "img",
        },
        bar
      ),
      span("histogram__value", share.toFixed(0), "%")
    );
    if (look.has("show_rating_filter")) {
      row.classList.add("kl_reviews__histogram__clickable_row");
      row.setAttribute("role", "button");
      row.tabIndex = 0;
      activate(row, () => filters.toggleRating(rating));
    }
    return row;
  });
  return division("histogram", ...rows.toReversed());
};

const buildAnswerGrid = (context: ListContext, product: Fields | undefined) => {
  const questions = shows(context, "summary_custom_questions", false)
    ? summaryQuestions(product)
    : [];
  const grid = division("answers_grid");
  const more = division("answers__view_all");
  const fill = (count: number) => {
    grid.replaceChildren(
      ...questions
        .slice(0, count)
        .map((question) => buildSummaryAnswer(context, question))
        .filter((node) => node !== undefined)
    );
  };
  fill(mostAnswers);
  if (questions.length > mostAnswers) {
    more.append(
      button(
        context.look.say("viewAll"),
        () => {
          fill(questions.length);
          more.replaceChildren();
        },
        { isOutline: true }
      )
    );
  }
  return [grid, more];
};

/** The average, the number of each rating and the answers of all customers. */
export const createSummary = (
  context: ListContext,
  { open, product }: SummaryOptions,
  first: Fields
) => {
  const { isAll, look } = context;
  const top = element("div");
  let shown: { key: string; node: HTMLElement } | undefined;
  // The pictures stay in place while they are the same, so they load once.
  const showPictures = (pictures: readonly Picture[]) => {
    if (!look.has("summary_review_images") || pictures.length === 0) {
      return;
    }
    const key = JSON.stringify(pictures);
    if (shown?.key !== key) {
      shown = { key, node: buildPictures(pictures, open) };
    }
    return shown.node;
  };
  const update = (summary: Fields) => {
    const pictures = picturesOf(context, product, summary);
    const isWide =
      (isAll || look.has("summary_review_images")) && pictures.length > 2;
    const counts = listOf(summary.rating_histogram).filter((item) =>
      isNumber(item)
    );
    top.className = `kl_reviews__summary__grid--${isWide ? "1-2" : "2-1"}`;
    top.replaceChildren(
      ...[
        division(
          `summary__rating--${isWide ? "1" : "1-1"}`,
          shows(context, "summary_average_stars", true)
            ? buildAverage(context, summary)
            : undefined,
          shows(context, "summary_histogram", false)
            ? buildHistogram(context, counts)
            : undefined
        ),
        showPictures(pictures),
      ].filter((node) => node !== undefined)
    );
  };
  update(first);
  const node = division(
    "summary",
    isAll
      ? undefined
      : element(
          "h2",
          { class: "kl_reviews__summary__header" },
          look.say("customerReviews")
        ),
    top,
    ...buildAnswerGrid(context, product)
  );
  return { node, update };
};
