import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { accountMarkup } from "@ownside/widget/markup";

import type { MuseSlot } from "./muse-api.js";
import { drawIcon } from "./muse-icons.js";
import { createGridTile } from "./muse-products.js";
import type { ProductActions } from "./muse-products.js";
import type { MuseSettings } from "./muse-settings.js";
import { onPress } from "./muse-view.js";
import type { MuseView } from "./muse-view.js";

const headerHeight = 60;
const inputMargin = 29;
const skeletonLength = 20;
/** Where the suggested questions go between the products. */
const suggestionPlaces = [2, 9, 11, 18];
const desktopOrder = [3, 10, 12, 19];
const mobileOrder = [2, 6, 7, 11];
const visibleRows = 4;

export interface GridPlace {
  column: string;
  isHidden: boolean;
  order: number;
  row: number;
}
/** Where each suggestion and each product goes. */
export const gridPlaces = (
  suggestions: number,
  products: number,
  isMobile: boolean
) => {
  const columns = isMobile ? 4 : 6;
  const perRow = isMobile ? 2 : 4;
  const orders = isMobile ? mobileOrder : desktopOrder;
  const taken = new Set(orders.slice(0, suggestions));
  const free = Array.from(
    { length: products + taken.size },
    (_item, index) => index + 1
  ).filter((order) => !taken.has(order));
  return {
    products: Array.from({ length: products }, (_item, index): GridPlace => {
      const row = Math.ceil((index + 1) / perRow);
      return {
        column: "auto",
        isHidden: row > visibleRows,
        order: free[index] ?? index + 1,
        row,
      };
    }),
    suggestions: Array.from(
      { length: Math.min(suggestions, orders.length) },
      (_item, index): GridPlace => {
        const left = products - index * perRow;
        const span = Math.min(Math.max(columns - left, 2), columns);
        return {
          column: `span ${span}`,
          isHidden: false,
          order: orders[index] ?? 0,
          row: index + 1,
        };
      }
    ),
  };
};
/** Take some texts in any order, each of them once. */
const pickSome = (texts: string[], count: number) => {
  const left = [...texts];
  return Array.from({ length: Math.min(count, texts.length) }, () => {
    const index = Math.floor(Math.random() * left.length);
    return left.splice(index, 1)[0] ?? "";
  });
};

interface WelcomeOptions {
  actions: ProductActions;
  ask: (question: string) => void;
  isMobile: () => boolean;
  signal: AbortSignal;
}
/** The first screen: products and suggested questions. */
export const createMuseWelcome = (
  { composers, welcome }: MuseView,
  { isNewLayout, suggestions }: MuseSettings,
  { actions, ask, isMobile, signal }: WelcomeOptions
) => {
  const { grid, list, mobileDisclaimer, root } = welcome;
  const [desktopList, mobileList] = welcome.suggestions;
  const content = grid?.parentElement;
  const wrappers = [composers[0], composers[1]].map((composer) =>
    composer?.root.closest<HTMLElement>(".dy-muse-welcome-input-wrapper")
  );
  const lastPart = root.lastElementChild;

  const place = () => {
    if (!grid) {
      return;
    }
    const tiles = [...grid.children].filter(
      (tile) => tile instanceof HTMLElement
    );
    const questions = tiles.filter((tile) =>
      tile.classList.contains("suggestion")
    );
    const products = tiles.filter(
      (tile) => !tile.classList.contains("suggestion")
    );
    const places = gridPlaces(questions.length, products.length, isMobile());
    for (const [items, spots] of [
      [questions, places.suggestions],
      [products, places.products],
    ] as const) {
      for (const [index, tile] of items.entries()) {
        const spot = spots[index];
        if (spot) {
          tile.style.gridRow = String(spot.row);
          tile.style.gridColumn = spot.column;
          tile.style.order = String(spot.order);
          if (items === products) {
            tile.style.display = spot.isHidden ? "none" : "";
          }
        }
      }
    }
  };
  /** Give the products the room that the other parts leave. */
  const fit = () => {
    const [desktop, mobile] = wrappers;
    const total = root.offsetHeight;
    if (!(grid && content && desktop && mobile && desktopList && total)) {
      return;
    }
    if (isMobile()) {
      const height = `${total - headerHeight - mobile.offsetHeight}px`;
      content.style.height = height;
      if (!mobileList?.classList.contains("show")) {
        grid.style.height = height;
      }
    } else {
      const disclaimer =
        lastPart instanceof HTMLElement ? lastPart.offsetHeight : 0;
      const input = desktop.offsetHeight;
      content.style.height = "";
      grid.style.height = `${total - headerHeight - input - disclaimer}px`;
      desktopList.style.top = `${input / 2 + inputMargin}px`;
    }
  };

  const createQuestion = (text: string) => {
    const question = element(
      "li",
      { class: "dy-muse-grid-item suggestion", tabindex: 0 },
      element(
        "div",
        { class: "suggestion-container" },
        element("div", {}, drawIcon("send")),
        accountMarkup(text)
      )
    );
    onPress(question, () => ask(text));
    return question;
  };
  const createDropdown = () =>
    element(
      "ul",
      { class: "dy-muse-suggestion-content" },
      element("li"),
      ...suggestions.map((text) => {
        const item = element(
          "li",
          { class: "dy-muse-suggestion-item", tabindex: 0 },
          drawIcon("send"),
          element("label", {}, accountMarkup(text))
        );
        // The field hides the list before a click arrives.
        item.addEventListener("mousedown", () => ask(text));
        item.addEventListener("keydown", ({ key }) => {
          if (key === "Enter") {
            ask(text);
          }
        });
        return item;
      })
    );

  return {
    /** Fill the list of the layout without products. */
    addQuestions() {
      list?.replaceChildren(
        ...suggestions.map((text) => {
          const item = element(
            "li",
            { class: "dy-muse-welcome-suggestions-item", tabindex: 0 },
            text
          );
          onPress(item, () => ask(text));
          return item;
        })
      );
    },
    /** Show products with suggestions between them. */
    showProducts(slots: MuseSlot[]) {
      if (!grid) {
        return;
      }
      const tiles = slots.map((slot) => createGridTile(slot, actions));
      for (const [index, text] of pickSome(
        suggestions,
        suggestionPlaces.length
      ).entries()) {
        tiles.splice(suggestionPlaces[index] ?? 0, 0, createQuestion(text));
      }
      grid.replaceChildren(...tiles);
      place();
      for (const target of welcome.suggestions) {
        target.replaceChildren(createDropdown());
      }
    },
    start() {
      if (!(isNewLayout && grid)) {
        return;
      }
      grid.replaceChildren(
        ...Array.from({ length: skeletonLength }, (_item, index) =>
          element("li", {
            class: `dy-muse-grid-item dy-muse-grid-skeleton${suggestionPlaces.includes(index) ? " suggestion" : ""}`,
          })
        )
      );
      const observer = new ResizeObserver(fit);
      for (const part of [root, ...wrappers, lastPart]) {
        if (part) {
          observer.observe(part);
        }
      }
      signal.addEventListener("abort", () => observer.disconnect());
      window.addEventListener("resize", place, { signal });
    },
    /** Show or hide the list below a field of the first screen. */
    suggest(index: number, isShown: boolean) {
      const target = welcome.suggestions[index];
      if (!target) {
        return;
      }
      target.classList.toggle("show", isShown);
      if (!isShown || target === mobileList) {
        mobileDisclaimer?.classList.toggle("disclaimer-hide", isShown);
      }
      fit();
    },
  };
};
export type MuseWelcome = ReturnType<typeof createMuseWelcome>;
/** The widget whose products the first screen shows. */
export const welcomeStrategy = (widgets: Fields, chosen: number) => {
  const entries = Object.entries(widgets);
  const general = entries.find(([, widget]) =>
    ["general", "homepage"].includes(String(fieldsOf(widget).context))
  );
  return chosen || Number((general ?? entries[0])?.[0]);
};
