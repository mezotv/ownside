import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { nestedController } from "../forms/scope.js";
import { widgetDetails } from "./context.js";
import type { ListContext, Tab } from "./context.js";
import type { Page, Query } from "./data.js";
import type { Filters } from "./filters.js";
import type { Look } from "./look.js";
import { button, division, occupy } from "./parts.js";
import { buildItem } from "./review.js";
import type { OpenPicture } from "./review.js";
import { createToolbar } from "./toolbar.js";
import type { ListState } from "./toolbar.js";

const typingPause = 300;
const pageSize = 5;
const firstSizeOfAll = 20;

interface PanelOptions {
  /** The page that came with the block. */
  first: Page;
  onSummary: (summary: Fields) => void;
  open: OpenPicture;
  signal: AbortSignal;
  tab: Tab;
}

/** Which reviews of the shop itself belong to the list. */
const subtypeOf = (look: Look, isAll: boolean, isStoreTab: boolean) => {
  if (!isAll || !look.has("show_store_reviews")) {
    return;
  }
  if (!look.has("display_store_reviews_tab")) {
    return "all" as const;
  }
  return isStoreTab ? ("store" as const) : undefined;
};

/** The same for the first page. Klaviyo ignores its own defaults there. */
export const firstSubtype = (look: Look, isAll: boolean) => {
  if (!isAll || !look.isGiven("show_store_reviews")) {
    return;
  }
  return look.isGiven("display_store_reviews_tab") ? "store" : "all";
};

/** The review that a link to this page names. */
export const linkedReview = () =>
  encodeURI(new URLSearchParams(location.search).get("kl_review_uuid") ?? "");

const buildSpinner = () =>
  division(
    "list_loading__overlay",
    division(
      "list_loading__spinner",
      ...Array.from({ length: 4 }, () => element("div"))
    )
  );

const buildMessage = (words: string, ...rest: Node[]) => {
  const node = division(
    "list_empty_state__container",
    element("h2", { class: "kl_reviews__list_empty_state" }, words),
    ...rest
  );
  node.setAttribute("role", "status");
  return node;
};

const sameFilters = (first: Filters, second: Filters) =>
  JSON.stringify(Object.entries(first).toSorted()) ===
  JSON.stringify(Object.entries(second).toSorted());

/** One tab: the filters, and the reviews that match them. */
export const createPanel = (context: ListContext, options: PanelOptions) => {
  const { batch, filters, isAll, look, service } = context;
  const { first, onSummary, open, signal, tab } = options;
  const isQuestions = tab === "questions";
  const hasFirst = !isAll && tab === "reviews";
  const state: ListState = { count: undefined, isLoading: false };
  let reviews: Fields[] = hasFirst ? first.reviews : [];
  let hasMore = hasFirst && first.hasMore;
  let isFailed = false;
  let run = 0;
  let applied = filters.current;
  let shownIn = nestedController(signal);
  let cancelTyping: (() => void) | undefined;

  const toolbar = createToolbar(context, {
    product: tab === "storeReviews" ? undefined : first.product,
    signal,
    state,
    tab,
    variants: tab === "reviews" ? first.variants : [],
  });
  const message = element("div");
  const overlay = element("div");
  const spinner = buildSpinner();
  const items = element("div", { role: "status" });
  const more = element("div");
  const showMore = button(look.say("showMore"));
  const tryAgain = button(look.say("tryAgain"));
  const moreRow = division("load_more_button", showMore);
  const results = element(
    "div",
    {
      "aria-live": "polite",
      "aria-relevant": "additions removals",
      id: "reviewslist",
    },
    message,
    division("list_container", overlay, items, more)
  );

  const say = () => {
    if (state.isLoading || reviews.length > 0) {
      return;
    }
    if (isFailed) {
      return buildMessage(
        look.say(isQuestions ? "errorQuestions" : "errorReviews"),
        tryAgain
      );
    }
    const { answers = {}, media, rating, text, variant } = filters.current;
    const isPlain =
      !media &&
      !text &&
      !variant &&
      rating === undefined &&
      Object.keys(answers).length === 0;
    return isPlain
      ? buildMessage(look.say(isQuestions ? "emptyQuestions" : "emptyReviews"))
      : buildMessage(
          look.say(isQuestions ? "noQuestionsReturned" : "noReviewsReturned"),
          element(
            "p",
            { class: "kl_reviews__list_empty_state" },
            look.say("tryAgainOrClear")
          ),
          button(look.say("clearAll"), () => filters.clear(true))
        );
  };

  const draw = () => {
    toolbar.update();
    message.replaceChildren(...[say()].filter((node) => node !== undefined));
    occupy(overlay, state.isLoading ? spinner : undefined);
    showMore.textContent = look.say(state.isLoading ? "loading" : "showMore");
    occupy(more, hasMore && reviews.length > 0 ? moreRow : undefined);
  };
  const addItems = (added: readonly Fields[]) => {
    items.append(
      ...added.map((review) =>
        buildItem(context, review, { open, signal: shownIn.signal, tab })
      )
    );
  };
  const empty = () => {
    shownIn.abort();
    shownIn = nestedController(signal);
    reviews = [];
    items.replaceChildren();
  };

  const queryOf = (offset: number): Query => ({
    answers: applied.answers,
    limit: offset === 0 && isAll ? firstSizeOfAll : pageSize,
    media: applied.media,
    offset,
    rating: applied.rating,
    reviewId: linkedReview(),
    sort: applied.sort,
    subtype: subtypeOf(look, isAll, tab === "storeReviews"),
    text: applied.text,
    type: isQuestions ? "questions" : "reviews",
    variant: applied.variant,
  });

  const load = async (isFresh: boolean) => {
    run += 1;
    const current = run;
    if (isFresh) {
      empty();
    }
    state.isLoading = true;
    isFailed = false;
    draw();
    try {
      const page = await service.readPage(
        first.productId,
        queryOf(reviews.length)
      );
      if (current !== run || signal.aborted) {
        return;
      }
      const known = new Set(reviews.map(({ id }) => id));
      const added = page.reviews.filter(({ id }) => {
        const isNew = !known.has(id);
        known.add(id);
        return isNew;
      });
      reviews = [...reviews, ...added];
      ({ hasMore } = page);
      state.count = page.count;
      onSummary(page.summary);
      addItems(added);
    } catch {
      if (current !== run || signal.aborted) {
        return;
      }
      empty();
      isFailed = true;
      hasMore = false;
      state.count = 0;
    }
    state.isLoading = false;
    draw();
  };
  showMore.addEventListener("click", () => {
    if (hasMore) {
      void load(false);
    }
  });
  tryAgain.addEventListener("click", () => {
    void load(true);
  });

  /** Text waits for a pause in the typing. Other filters apply at once. */
  const apply = () => {
    if (!sameFilters(applied, filters.current)) {
      applied = filters.current;
      void load(true);
    }
  };
  filters.subscribe(signal, () => {
    cancelTyping?.();
    const { text } = filters.current;
    if (text && text !== applied.text) {
      const others = { ...filters.current, text: applied.text };
      if (!sameFilters(applied, others)) {
        applied = others;
        void load(true);
      }
      cancelTyping = later(signal, typingPause, apply);
    } else {
      apply();
    }
  });

  batch.click(
    showMore,
    isQuestions ? "click.questionsMore" : "click.reviewsMore",
    () => ({
      product_id: first.product?.catalog_item_id,
      question_count: state.count,
      review_count: state.count,
      ...widgetDetails(context),
    }),
    signal
  );
  if (hasFirst) {
    addItems(reviews);
    draw();
  } else {
    void load(true);
  }
  return division("list", toolbar.node, results);
};
