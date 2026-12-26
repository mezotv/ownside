import { element } from "@ownside/widget/dom";

import type { Category, Entry, Group, Item } from "./kc-content.js";
import { isCategory, unseenIn } from "./kc-content.js";
import { drawing, iconOf } from "./kc-drawings.js";
import type { Screen, Stage } from "./kc-stage.js";
import {
  accountBody,
  headerOf,
  onPress,
  subtitleOf,
  titleOf,
} from "./kc-stage.js";

interface Layout {
  /** How many items the home screen shows. */
  limit: number;
  /** Items that show at once, when the others are reached with arrows. */
  page?: number;
}
const list: Layout = { limit: 5 };
const layouts = new Map<string, Layout>(
  Object.entries({
    CARD: { limit: 6, page: 3 },
    GRID: { limit: 4 },
    LIST: list,
    THUMBNAIL: { limit: 3, page: 1 },
    TILE: { limit: 6 },
    WHOLE: { limit: Number.POSITIVE_INFINITY },
  })
);
const nameOnly = new Set(["CARD", "TILE"]);
const pictured = new Set(["CARD", "THUMBNAIL", "TILE"]);

export const emptyOf = (text: string) => element("p", { class: "empty" }, text);
/** The button to a screen with everything that a part of the home screen lists. */
export const viewAll = (text: string, count: number, onOpen: () => void) => {
  const button = element(
    "button",
    { class: "more", type: "button" },
    element("span", {}, text),
    count > 0 ? element("span", {}, `(${count})`) : null
  );
  onPress(button, onOpen);
  return button;
};
/** Notifications can be off for the whole knowledge center. */
export const countOf = ({ config }: Stage, items: readonly Item[]) =>
  config.notifications ? unseenIn(items) : 0;

const countMark = (stage: Stage, items: readonly Item[]) => {
  const count = countOf(stage, items);
  return count > 0 ? element("span", { class: "count" }, String(count)) : null;
};
const pictureOf = (item: Item, layout: string, { config }: Stage) => {
  const address = isCategory(item) ? undefined : item.image;
  if (address && pictured.has(layout)) {
    return element("img", { alt: "", class: "drawing", src: address });
  }
  return iconOf(isCategory(item) ? "category" : item.type, config.icons);
};
/** An article that shows in the list itself. */
const articleCard = ({ article }: Entry, { settings }: Stage) =>
  element(
    "article",
    { class: "item article" },
    element(
      "div",
      { class: "words" },
      accountBody(String(article.titleHtml ?? ""), settings),
      accountBody(String(article.bodyHtml ?? ""), settings)
    )
  );
const itemButton = (
  item: Item,
  layout: string,
  showsImages: boolean,
  stage: Stage,
  onOpen: (item: Item) => void
) => {
  if (!isCategory(item) && item.article.isCard) {
    const card = articleCard(item, stage);
    stage.watchCard(item, card);
    return element("li", {}, card);
  }
  const description = nameOnly.has(layout) ? "" : item.description;
  const button = element(
    "button",
    { class: "item", type: "button" },
    showsImages ? pictureOf(item, layout, stage) : null,
    element(
      "span",
      { class: "words" },
      element("strong", {}, item.name),
      description ? element("p", {}, description) : null
    ),
    stage.config.isFirst && isCategory(item) ? countMark(stage, [item]) : null
  );
  onPress(button, () => onOpen(item));
  return element("li", {}, button);
};
/** Draw items side by side or below each other. */
export const itemList = (
  items: readonly Item[],
  layout: string,
  showsImages: boolean,
  stage: Stage,
  onOpen: (item: Item) => void
) =>
  element(
    "ul",
    { class: `items ${layout}` },
    ...items.map((item) => itemButton(item, layout, showsImages, stage, onOpen))
  );

const arrowsOf = (items: HTMLElement) => {
  const move = (direction: number) =>
    items.scrollBy({
      behavior: "smooth",
      left: direction * items.clientWidth,
    });
  const previous = element("button", {
    "aria-label": "Previous",
    class: "tool",
    type: "button",
  });
  previous.append(drawing("back"));
  onPress(previous, () => move(-1));
  const next = element("button", {
    "aria-label": "Next",
    class: "tool",
    type: "button",
  });
  next.append(drawing("next"));
  onPress(next, () => move(1));
  return element("div", { class: "arrows" }, previous, next);
};

/** A screen that is drawn again whenever its content changes. */
const redrawn = (
  kind: string,
  draw: () => (Node | null)[] | undefined
): Screen => {
  const node = element("section", { class: "screen" });
  const update = () => {
    const parts = draw();
    if (parts) {
      node.replaceChildren(...parts.filter((part) => part !== null));
    }
  };
  update();
  return { kind, node, update };
};
const categoryScreen = (
  stage: Stage,
  read: () => Group | undefined,
  id: string
) =>
  redrawn("category", () => {
    const group = read();
    const category = group?.items.find(
      (item): item is Category => isCategory(item) && item.id === id
    );
    if (!group || !category) {
      return;
    }
    const { description, entries, name } = category;
    const items = itemList(
      entries,
      "LIST",
      group.showsImages,
      stage,
      (item) => {
        if (!isCategory(item)) {
          stage.openEntry(item);
        }
      }
    );
    items.classList.add("whole");
    return [
      headerOf(stage, titleOf(name, countOf(stage, entries))),
      element("div", { class: "scroll" }, subtitleOf(description), items),
    ];
  });
const openItem = (
  item: Category | Entry,
  stage: Stage,
  read: () => Group | undefined
) => {
  if (isCategory(item)) {
    stage.push(categoryScreen(stage, read, item.id));
  } else {
    stage.openEntry(item);
  }
};
const allScreen = (
  stage: Stage,
  usual: string,
  read: () => Group | undefined
) =>
  redrawn("all", () => {
    const group = read();
    if (!group) {
      return;
    }
    const { items: all, layout, showsImages, subtitle, title } = group;
    const items = itemList(all, layout, showsImages, stage, (item) =>
      openItem(item, stage, read)
    );
    items.classList.add("whole");
    return [
      headerOf(stage, titleOf(title || usual, countOf(stage, all))),
      element("div", { class: "scroll" }, subtitleOf(subtitle), items),
    ];
  });

/** Draw the first items of a group for the home screen. */
export const groupPart = (
  stage: Stage,
  viewAllText: string,
  usualTitle: string,
  read: () => Group | undefined
) => {
  const group = read();
  if (!group) {
    return [];
  }
  const { items: all, layout, showsImages, subtitle, title } = group;
  const { limit, page = all.length } = layouts.get(layout) ?? list;
  const shown = all.slice(0, limit);
  const heading =
    layout === "WHOLE"
      ? null
      : titleOf(title || usualTitle, countOf(stage, all));
  const items = itemList(shown, layout, showsImages, stage, (item) =>
    openItem(item, stage, read)
  );
  if (heading && shown.length > page) {
    heading.append(arrowsOf(items));
  }
  return [
    heading,
    subtitleOf(subtitle),
    items,
    all.length > shown.length
      ? viewAll(viewAllText, all.length, () =>
          stage.push(allScreen(stage, usualTitle, read))
        )
      : null,
  ].filter((part) => part !== null);
};
/** Links that show without counts. */
export const quickPart = (stage: Stage) => {
  const { items, subtitle, title } = stage.content.quickLinks;
  const entries = items.filter((item) => !isCategory(item));
  return [
    titleOf(title),
    subtitleOf(subtitle),
    itemList(
      entries.map((item) => ({ ...item, description: "" })),
      "GRID",
      true,
      stage,
      (item) => openItem(item, stage, () => stage.content.quickLinks)
    ),
  ].filter((part) => part !== null);
};
