import type { Fields } from "@ownside/core/values";
import { numberOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { nestedController } from "../forms/scope.js";
import type { Impression } from "./batch.js";
import { widgetDetails } from "./context.js";
import type { ListContext, Tab } from "./context.js";
import { countRatings } from "./data.js";
import type { Page } from "./data.js";
import { openLightbox } from "./lightbox.js";
import { createPanel } from "./panel.js";
import { button, division } from "./parts.js";
import type { OpenPicture } from "./review.js";
import { createSummary } from "./summary.js";

/** Which parts an element asks for. */
export type Part = "all" | "list" | "summary";

const names = {
  questions: "questions",
  reviews: "reviews",
  storeReviews: "store_reviews",
} as const satisfies Record<Tab, string>;
const tabMetrics = {
  questions: "click.questionsTab",
  reviews: "click.reviewsTab",
  storeReviews: "click.storeReviewsTab",
} as const satisfies Record<Tab, string>;
const panelMetrics = {
  questions: "impression.questionsPanel",
  reviews: "impression.reviewsPanel",
  storeReviews: "impression.storeReviewsPanel",
} as const satisfies Record<Tab, Impression>;

const buildButtons = (context: ListContext, page: Page) => {
  const { batch, look, signal, write } = context;
  const { product, productId } = page;
  const read = (): Fields => ({
    average_rating: product?.star_rating,
    is_all_reviews: false,
    product_id: product?.catalog_item_id,
    total_ratings: countRatings(product?.rating_histogram),
  });
  const bar = division("button_bar");
  if (look.has("has_questions_enabled")) {
    const ask = button(
      look.say("askQuestionButtonTitle"),
      () => write("question", productId),
      { name: look.say("ariaLabelAskQuestionButton") }
    );
    batch.click(ask, "click.askQuestion", read, signal);
    bar.append(ask);
  }
  if (look.has("show_write_review_button")) {
    const rate = button(
      look.say("writeReviewButtonTitle"),
      () => write("review", productId),
      { name: look.say("ariaLabelWriteReviewButton") }
    );
    batch.click(rate, "click.writeReview", read, signal);
    bar.append(rate);
  }
  return bar;
};

const tabsOf = ({ isAll, look }: ListContext): Tab[] => {
  if (isAll) {
    return look.storeTab ? ["storeReviews", "reviews"] : ["reviews"];
  }
  return look.has("has_questions_enabled")
    ? ["reviews", "questions"]
    : ["reviews"];
};

const tabLabel = ({ isAll, look }: ListContext, tab: Tab) => {
  if (tab === "reviews") {
    return look.say(isAll ? "productReviews" : "reviewsTabTitle");
  }
  return look.say(tab === "questions" ? "questionsTabTitle" : "storeReviews");
};

interface TabsOptions {
  onSummary: (summary: Fields) => void;
  open: OpenPicture;
  page: Page;
  read: () => Fields;
}

const createTabs = (context: ListContext, options: TabsOptions) => {
  const { batch, filters, isAll, look, signal } = context;
  const { onSummary, open, page, read } = options;
  const place = element("div");
  let shown = nestedController(signal);
  const tabs = tabsOf(context).map((tab) => {
    const count = element("small");
    const label =
      tab === "questions"
        ? element("span", {}, tabLabel(context, tab))
        : tabLabel(context, tab);
    const node = element(
      "button",
      {
        "aria-controls": `kl_reviews_tabs__${names[tab]}_panel`,
        class: "kl_reviews__list__tab",
        id: `kl_reviews_tabs__${names[tab]}_tab`,
        role: "tab",
        type: "button",
      },
      label,
      isAll ? undefined : count
    );
    batch.click(node, tabMetrics[tab], read, signal);
    return { count, node, tab };
  });
  const update = (summary: Fields) => {
    for (const { count, tab } of tabs) {
      count.textContent = String(
        tab === "questions"
          ? (numberOf(summary.question_count) ?? "")
          : countRatings(summary.rating_histogram)
      );
    }
  };
  const show = (tab: Tab) => {
    shown.abort();
    shown = nestedController(signal);
    for (const { node, tab: own } of tabs) {
      const isShown = own === tab;
      node.classList.toggle("kl_reviews__list__tab--active", isShown);
      node.setAttribute("aria-selected", String(isShown));
      node.tabIndex = isShown ? 0 : -1;
    }
    const panel = element(
      "div",
      {
        "aria-labelledby": `kl_reviews_tabs__${names[tab]}_tab`,
        id: `kl_reviews_tabs__${names[tab]}_panel`,
        role: "tabpanel",
        tabindex: 0,
      },
      createPanel(context, {
        first: page,
        onSummary,
        open,
        signal: shown.signal,
        tab,
      })
    );
    batch.impression(panel, panelMetrics[tab], read, shown.signal);
    place.replaceChildren(panel);
  };
  const choose = (tab: Tab) => {
    // The panel that goes away must not load for the cleared filters.
    shown.abort();
    filters.clear();
    show(tab);
  };
  for (const { node, tab } of tabs) {
    node.addEventListener("click", () => {
      if (node.getAttribute("aria-selected") === "true") {
        filters.clear();
      } else {
        choose(tab);
      }
    });
  }
  const list = element(
    "div",
    {
      "aria-label": look.say("tabsTitle"),
      class: "kl_reviews__list__tab_buttons",
      role: "tablist",
    },
    ...tabs.map(({ node }) => node)
  );
  list.addEventListener("keydown", (event) => {
    const other = tabs.find(
      ({ node }) => node.getAttribute("aria-selected") !== "true"
    );
    if (other && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
      choose(other.tab);
      other.node.focus();
    }
  });
  const [first] = tabs;
  if (first) {
    show(first.tab);
  }
  const hasRow = !isAll || look.has("display_store_reviews_tab");
  return {
    node: division(
      "reviews_list",
      hasRow
        ? division(
            isAll ? "list__tabs--all_reviews" : "list__tabs",
            isAll ? undefined : buildButtons(context, page),
            list
          )
        : undefined,
      place
    ),
    update,
  };
};

/** The reviews of one product, or of the whole shop. */
export const buildList = (context: ListContext, page: Page, part: Part) => {
  const { batch, isAll, signal } = context;
  const { product } = page;
  let current = page.summary;
  const read = (): Fields => ({
    average_rating: current.star_rating,
    product_id: product?.catalog_item_id,
    review_count: current.review_count,
    ...widgetDetails(context),
  });
  const open: OpenPicture = (id, review) => {
    void openLightbox(context, { id, productId: page.productId, review });
  };
  const summary =
    part === "list"
      ? undefined
      : createSummary(context, { open, product }, current);
  const tabs =
    part === "summary"
      ? undefined
      : createTabs(context, {
          onSummary(next) {
            current = next;
            summary?.update(next);
            tabs?.update(next);
          },
          open,
          page,
          read: () => ({ ...read(), question_count: current.question_count }),
        });
  tabs?.update(current);
  const node = element(
    "div",
    {
      class: "reviews_all_container",
      id: `klaviyo-${isAll ? "all" : "product"}-reviews-wrapper`,
    },
    summary?.node,
    tabs?.node
  );
  batch.impression(node, "impression.reviewsWidget", read, signal);
  batch.view("pageview.reviewsWidget", read());
  return node;
};
