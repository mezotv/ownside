import type { Fields } from "@ownside/core/values";
import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { shows, widgetDetails } from "./context.js";
import type { ListContext, Tab } from "./context.js";
import { isChoice, listFields, totalsOf } from "./data.js";
import { icon } from "./icons.js";
import { division, occupy, span } from "./parts.js";

/** What the list tells its tool bar. */
export interface ListState {
  count: number | undefined;
  isLoading: boolean;
}
interface ToolbarOptions {
  product: Fields | undefined;
  signal: AbortSignal;
  state: ListState;
  tab: Tab;
  variants: readonly Fields[];
}

type Update = () => void;
/** A control, and what brings it in line with the filters. */
interface Control {
  node: HTMLElement;
  update: Update;
}
interface Choice {
  label: string;
  value: string;
}

const noVariant = "Default Title";
const active = "kl_reviews__active_filter";

const createSelect = (
  { id, label, options }: { id: string; label: string; options: Choice[] },
  read: () => { isActive: boolean; value: string },
  change: (value: string) => void
) => {
  const select = element(
    "select",
    { "aria-label": label, id, tabindex: 0 },
    ...options.map((option) =>
      element("option", { value: option.value }, option.label)
    )
  );
  select.addEventListener("change", () => change(select.value));
  const node = span("filters__pill", select, icon("down", 16));
  return {
    node,
    select,
    update() {
      const { isActive, value } = read();
      node.classList.toggle(active, isActive);
      select.value = value;
    },
  };
};

const createPill = (
  read: () => { hasMark: boolean; isActive: boolean; label: string },
  press: () => void
) => {
  const label = element("span");
  const mark = element("span", { class: "kl_reviews__pill_mark" });
  const pressable = element("button", { type: "button" }, mark, label);
  pressable.addEventListener("click", press);
  const node = span("filters__pill", pressable);
  return {
    button: pressable,
    node,
    update() {
      const { hasMark, isActive, label: words } = read();
      const isMarked = hasMark && isActive;
      node.classList.toggle(active, isActive);
      node.classList.toggle(
        "kl_reviews__filter_with_left_align_icon",
        isMarked
      );
      if (isMarked !== mark.hasChildNodes()) {
        occupy(mark, isMarked ? icon("check", 10) : undefined);
      }
      label.textContent = words;
    },
  };
};

const clearButton = (label: string, clear: () => void) => {
  const node = element(
    "button",
    { class: "kl_reviews__clear_filter__button", type: "button" },
    element("span", {}, label, " "),
    icon("close", 8)
  );
  node.addEventListener("click", clear);
  return node;
};

const createSearch = ({ filters, look }: ListContext, isReviews: boolean) => {
  const label = look.say("search");
  const hasIcon = look.has("filter_show_search_icon");
  const input = element("input", {
    class: hasIcon ? "kl_reviews__input_with_search_icon" : undefined,
    placeholder: isReviews ? look.say("searchForReview") : label,
    tabindex: 0,
    type: "text",
  });
  input.addEventListener("input", () => filters.set({ text: input.value }));
  const node = division(
    "search",
    hasIcon ? division("search_icon", icon("search", 14)) : undefined,
    input
  );
  return {
    input,
    node,
    update() {
      const { text } = filters.current;
      node.classList.toggle(active, Boolean(text));
      input.setAttribute("aria-label", text ? `${label}, ${text}` : label);
      if (input.value !== text) {
        input.value = text;
      }
    },
  };
};

const createSort = ({ filters, look }: ListContext) =>
  createSelect(
    {
      id: "kl_reviews__sort_by_reviews",
      label: look.say("sortBy"),
      options: [
        "mostRecent",
        "highestRating",
        "lowestRating",
        "mostRelevant",
      ].map((name, value) => ({ label: look.say(name), value: String(value) })),
    },
    () => ({ isActive: false, value: String(filters.current.sort) }),
    (value) => filters.set({ sort: Number(value) })
  );

const filterLabel = ({ look }: ListContext) =>
  look.say("filterBy", {}, look.say("sortBy"));

const createRating = (context: ListContext) => {
  const { filters, look } = context;
  return createSelect(
    {
      id: "kl_reviews__filter_reviews_rating",
      label: filterLabel(context),
      options: [
        { label: look.say("allRatings", {}, "All ratings"), value: "0" },
        ...[1, 2, 3, 4, 5].map((rating) => ({
          label: `${rating} ${look.say(rating === 1 ? "star" : "stars")}`,
          value: String(rating),
        })),
      ],
    },
    () => {
      const { rating = 0 } = filters.current;
      return { isActive: rating > 0, value: String(rating) };
    },
    (value) => filters.set({ rating: Number(value) })
  );
};

/** The variants of the product that have reviews. */
const variantChoices = ({ product, variants }: ToolbarOptions) => {
  const counted = new Set(
    variants
      .filter(({ total }) => isNumber(total) && total > 0)
      .map((variant) => variant.product_variant_external_id)
  );
  return listFields(product?.variants).flatMap(
    ({ external_id: id, title }): Choice[] => {
      const label = textOf(title);
      return label && label !== noVariant && counted.has(id)
        ? [{ label, value: String(id) }]
        : [];
    }
  );
};

const createVariant = (context: ListContext, options: ToolbarOptions) => {
  const { filters, isAll, look } = context;
  const choices = variantChoices(options);
  if (
    isAll ||
    choices.length === 0 ||
    !look.account.review_variants_separately ||
    !look.has("review_variant") ||
    !look.has("show_variant_filter")
  ) {
    return;
  }
  return createSelect(
    {
      id: "kl_reviews__filter_reviews_variant",
      label: filterLabel(context),
      options: [
        { label: look.say("allVariants", {}, "All variants"), value: "" },
        ...choices,
      ],
    },
    () => {
      const { variant = "" } = filters.current;
      return { isActive: Boolean(variant), value: variant };
    },
    (value) => filters.set({ variant: value || undefined })
  );
};

const createMedia = ({ filters, look }: ListContext) => {
  const pill = createPill(
    () => ({
      hasMark: true,
      isActive: filters.current.media,
      label: look.say("withMedia", {}, "With media"),
    }),
    () => filters.set({ media: !filters.current.media })
  );
  pill.button.setAttribute("role", "checkbox");
  return {
    ...pill,
    update() {
      pill.update();
      pill.button.setAttribute("aria-checked", String(filters.current.media));
    },
  };
};

/** The answers to one question, as buttons. */
const createQuestion = (
  { filters, look }: ListContext,
  id: string,
  question: Fields
): Control => {
  const pills = totalsOf(question).map(([answer]) =>
    createPill(
      () => ({
        hasMark: true,
        isActive: filters.chosen(id).includes(answer),
        label: answer,
      }),
      () => filters.toggleAnswer(id, answer)
    )
  );
  const clear = span(
    "clear_filter__container",
    span("clear_filter__divider", "|"),
    clearButton(look.say("clearFilters", {}, "Clear"), () =>
      filters.setAnswers(id, [])
    )
  );
  const place = element("span");
  const node = division(
    "filters__custom_question",
    element(
      "fieldset",
      {},
      element(
        "legend",
        { class: "kl_reviews__filters__custom_question_label" },
        textOf(question.label)
      ),
      division("filters", ...pills.map((pill) => pill.node), place)
    )
  );
  return {
    node,
    update() {
      for (const pill of pills) {
        pill.update();
      }
      occupy(place, filters.chosen(id).length > 0 ? clear : undefined);
    },
  };
};

const questionsOf = (product: Fields | undefined) =>
  Object.entries(fieldsOf(product?.question_answers))
    .map(([id, question]) => ({ id, question: fieldsOf(question) }))
    .filter(({ question }) => isChoice(question) && !isNumber(question.answer));

/** A button that opens the filters for the shop's own questions. */
const createMore = (context: ListContext, options: ToolbarOptions) => {
  const { filters, isAll, look } = context;
  const questions = questionsOf(options.product);
  if (
    isAll ||
    questions.length === 0 ||
    !look.has("review_custom_questions") ||
    !look.has("show_custom_questions_filters")
  ) {
    return;
  }
  const state = { isOpen: false };
  const controls = questions.map(({ id, question }) =>
    createQuestion(context, id, question)
  );
  const panel = division(
    "additional_filters",
    ...controls.map(({ node }) => node)
  );
  const place = element("div");
  const pill = createPill(
    () => {
      const chosen = filters.questions;
      const closed = `${look.say("moreFilters", {}, "More filters")}${chosen > 0 ? ` (${chosen})` : ""}`;
      return {
        hasMark: false,
        isActive: state.isOpen || chosen > 0,
        label: state.isOpen
          ? look.say("collapseFilters", {}, "Collapse filters")
          : closed,
      };
    },
    () => {
      state.isOpen = !state.isOpen;
      // The line below the filters depends on it too.
      filters.set({});
    }
  );
  return {
    node: pill.node,
    place,
    state,
    update() {
      pill.update();
      pill.button.setAttribute("aria-expanded", String(state.isOpen));
      occupy(place, state.isOpen ? panel : undefined);
      for (const control of controls) {
        control.update();
      }
    },
  };
};

const countText = (
  { look }: ListContext,
  isReviews: boolean,
  count: number
) => {
  if (count === 1) {
    return `1 ${look.say(isReviews ? "review" : "question").toLowerCase()}`;
  }
  return look.say(isReviews ? "numberOfReviews" : "numberOfQuestions", {
    count: String(count),
  });
};

/** How many reviews match, and a button that forgets the filters. */
const createInfo = (context: ListContext, isReviews: boolean) => {
  const { filters, look } = context;
  const count = element("span");
  const node = division("filter_info", count);
  const clear = clearButton(
    look.say("clearAllFilters", {}, "Clear all filters"),
    () => filters.clear(true)
  );
  const divider = span("clear_filter__divider", "|");
  const line = element("hr", { class: "kl_reviews__filter_info__divider" });
  const place = element("div");
  return {
    place,
    update(state: ListState, isOpen: boolean) {
      const isShown = filters.isActive && !state.isLoading;
      if (state.count === undefined) {
        node.replaceChildren(clear);
      } else {
        count.textContent = countText(context, isReviews, state.count);
        node.replaceChildren(count, divider, clear);
      }
      place.replaceChildren(
        ...(isShown ? [node] : []),
        ...(isShown || isOpen ? [line] : [])
      );
    },
  };
};

const trackControls = (
  context: ListContext,
  options: ToolbarOptions,
  controls: readonly (readonly [HTMLElement | undefined, string])[]
) => {
  const isReviews = options.tab !== "questions";
  const read = (): Fields => {
    const { media, rating, sort } = context.filters.current;
    const { count } = options.state;
    return {
      filter_media: media,
      filter_rating: rating,
      filter_sort_order: sort,
      product_id: options.product?.catalog_item_id,
      [isReviews ? "review_count" : "question_count"]: count,
      ...widgetDetails(context),
    };
  };
  for (const [node, metric] of controls) {
    if (node) {
      context.batch.click(node, metric, read, options.signal);
    }
  }
};

/** Search, order and filters of a list. Controls stay in place, so the focus does too. */
export const createToolbar = (
  context: ListContext,
  options: ToolbarOptions
) => {
  const { filters } = context;
  const { signal, state, tab } = options;
  const isReviews = tab !== "questions";
  const search = shows(context, "show_search_bar", true)
    ? createSearch(context, isReviews)
    : undefined;
  const sort =
    isReviews && shows(context, "show_sorting", true)
      ? createSort(context)
      : undefined;
  const rating =
    isReviews &&
    shows(context, "review_stars", true) &&
    shows(context, "show_rating_filter", true)
      ? createRating(context)
      : undefined;
  const variant = isReviews ? createVariant(context, options) : undefined;
  const media =
    isReviews &&
    tab !== "storeReviews" &&
    shows(context, "review_media", true) &&
    shows(context, "show_media_filter", true)
      ? createMedia(context)
      : undefined;
  const more = isReviews ? createMore(context, options) : undefined;
  const info = createInfo(context, isReviews);
  const controls = [search, sort, rating, variant, media, more].filter(
    (control) => control !== undefined
  );
  const node = element(
    "div",
    { "aria-controls": "reviewslist", role: "search" },
    division("filters", ...controls.map((control) => control.node)),
    more?.place,
    info.place
  );
  const update = () => {
    for (const control of controls) {
      control.update();
    }
    info.update(state, more?.state.isOpen ?? false);
  };
  update();
  filters.subscribe(signal, update);
  trackControls(context, options, [
    [
      search?.input,
      isReviews ? "click.reviewsSearchFilter" : "click.questionsSearchFilter",
    ],
    [sort?.select, "click.reviewsSortFilter"],
    [rating?.select, "click.reviewsRatingFilter"],
    [variant?.select, "click.reviewsVariantFilter"],
    [media?.button, "click.reviewsMediaFilter"],
  ]);
  return { node, update };
};
