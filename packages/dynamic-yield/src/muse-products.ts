import { listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import type { MuseSlot, MuseWidget } from "./muse-api.js";
import { drawIcon, missingPicture } from "./muse-icons.js";
import { priceText } from "./muse-settings.js";
import type { MuseSettings } from "./muse-settings.js";
import { onPress, setPicture } from "./muse-view.js";

const itemsWithoutButtons = 4;
const scrollStep = 900;

export interface ProductActions {
  open: (item: Fields) => void;
  similar: (item: Fields) => void;
}
const box = (className: string, ...children: Child[]) =>
  element("div", { class: className }, ...children);
const known = (value: Value) =>
  value === undefined || value === null ? undefined : String(value);
export const productText = (item: Fields, field: string) =>
  known(item[field]) ?? "";

/** The picture of a product with the button for similar products. */
const createPicture = (item: Fields, { open, similar }: ProductActions) => {
  const picture = element("img", {
    alt: productText(item, "name"),
    draggable: "false",
  });
  const button = element(
    "div",
    {
      "aria-label": `Show similar to ${productText(item, "name")}`,
      class: "dy-muse-show-similiar-container",
      role: "button",
      tabindex: 0,
    },
    drawIcon("similar")
  );
  onPress(button, (event) => {
    event.stopPropagation();
    similar(item);
  });
  picture.addEventListener("click", () => open(item));
  return {
    picture,
    root: box("dy-muse-message-gallery-item-image", picture, button),
  };
};
/** Run a task once the picture is there, or once its stand-in is. */
const loadPicture = (
  picture: HTMLImageElement,
  item: Fields,
  done: () => void
) => {
  picture.addEventListener("load", done, { once: true });
  picture.addEventListener(
    "error",
    () => {
      picture.src = missingPicture;
    },
    { once: true }
  );
  const address = productText(item, "image_url");
  setPicture(picture, address);
  if (!picture.hasAttribute("src")) {
    picture.src = missingPicture;
  }
};
const createTile = (
  { item, strategy }: MuseSlot,
  className: string,
  label: string,
  { open }: ProductActions,
  ...children: Child[]
) => {
  const root = element(
    "li",
    {
      "aria-label": label,
      class: className,
      "data-dy-group-id": known(item.group_id),
      "data-dy-product-id": known(item.sku),
      "data-dy-product-url": known(item.url),
      // The original also writes "undefined" for a product without a strategy.
      "data-dy-strategy-id": String(strategy),
      tabindex: 0,
    },
    ...children
  );
  root.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      open(item);
    }
  });
  return root;
};

/** A product on the first screen. */
export const createGridTile = (slot: MuseSlot, actions: ProductActions) => {
  const { picture, root } = createPicture(slot.item, actions);
  const tile = createTile(
    slot,
    "dy-muse-message-gallery-item dy-muse-grid-item dy-muse-grid-skeleton product",
    productText(slot.item, "name"),
    actions,
    root
  );
  loadPicture(picture, slot.item, () =>
    tile.classList.remove("dy-muse-grid-skeleton")
  );
  return tile;
};

const createPrices = (item: Fields, settings: MuseSettings) => {
  const { previousPriceField, priceField } = settings;
  const price = item[priceField];
  const previous = item[previousPriceField];
  const prices = box("dy-muse-message-gallery-item-prices");
  if (previousPriceField && Number(previous) > Number(price)) {
    prices.append(
      box(
        "dy-muse-message-gallery-item-original-price",
        priceText(previous, settings)
      )
    );
  }
  prices.append(
    box("dy-muse-message-gallery-item-price", priceText(price, settings))
  );
  return prices;
};
/** A product in the conversation. */
const createItem = (
  slot: MuseSlot,
  settings: MuseSettings,
  actions: ProductActions,
  loaded: () => void
) => {
  const { item } = slot;
  const { picture, root } = createPicture(item, actions);
  const { secondaryText, titleField } = settings;
  const tile = createTile(
    slot,
    "dy-muse-message-gallery-item",
    `${productText(item, "name")}, ${priceText(item.price, settings)} - Click to view product`,
    actions,
    root,
    box("dy-muse-message-gallery-item-name", productText(item, titleField)),
    secondaryText
      ? box(
          "dy-muse-message-gallery-item-secondary-text",
          productText(item, secondaryText)
        )
      : null,
    createPrices(item, settings)
  );
  loadPicture(picture, item, loaded);
  return tile;
};

const scrollButton = (className: string, label: string, gallery: string) =>
  element(
    "div",
    {
      "aria-label": label,
      class: `dy-muse-message-gallery-btn ${className}`,
      "data-gallery-id": gallery,
      role: "button",
    },
    drawIcon(className === "dy-prev" ? "previous" : "next")
  );

interface GalleryOptions {
  actions: ProductActions;
  feedId: Value;
  /** Position in the conversation. */
  index: number;
  loaded: () => void;
  settings: MuseSettings;
  widgetId: string | undefined;
}
/** A row of products. It stays hidden until all of its pictures are there. */
export const createGallery = (
  { slots, title }: MuseWidget,
  { actions, feedId, index, loaded, settings, widgetId }: GalleryOptions
) => {
  const gallery = String(index);
  let missing = slots.length;
  const list = element(
    "ul",
    {
      class: "dy-muse-message-gallery-container",
      "data-dy-feed-id": known(feedId),
      "data-dy-widget-id": widgetId,
      "data-gallery-id": gallery,
    },
    ...slots.map((slot) =>
      createItem(slot, settings, actions, () => {
        missing -= 1;
        if (missing === 0) {
          loaded();
        }
      })
    )
  );
  list.style.overflowX = "auto";
  const previous = scrollButton("dy-prev", "Scroll left", gallery);
  const following = scrollButton("dy-next", "Scroll right", gallery);
  previous.style.display = "none";
  if (slots.length > itemsWithoutButtons) {
    const update = () => {
      const { clientWidth, scrollLeft, scrollWidth } = list;
      previous.style.display = scrollLeft > 0 ? "flex" : "none";
      following.style.display =
        clientWidth + Math.round(scrollLeft) < scrollWidth ? "flex" : "none";
    };
    list.addEventListener("scroll", update);
    for (const [button, left] of [
      [previous, -scrollStep],
      [following, scrollStep],
    ] as const) {
      button.addEventListener("click", () =>
        list.scrollBy({ behavior: "smooth", left })
      );
    }
  } else {
    following.style.display = "none";
  }
  const row = box(
    "dy-muse-message-gallery",
    box("dy-muse-message-gallery-title", title),
    previous,
    list,
    following
  );
  row.dataset.galleryId = gallery;
  const root = element(
    "li",
    {
      class: "dy-muse-message-item left gallery dy-muse-hidden",
      "data-gallery-id": gallery,
    },
    row
  );
  return root;
};

/** The question that asks for products that go with one in the cart. */
export const lookQuestion = (item: Fields, field: string) => {
  const { categories } = item;
  const groups = Array.isArray(categories)
    ? listOf(categories).map(String).join(",")
    : (textOf(categories) ?? "");
  return `Complete the look to ${productText(item, field)}, the item is from category ${groups}`;
};
