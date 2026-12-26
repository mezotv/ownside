import { element } from "@ownside/widget/dom";

import { drawn } from "../reviews/icons.js";
import { addToCart } from "./cart.js";
import type { Favorites } from "./favorites.js";
import { formatPrice, shownVariant } from "./products.js";
import type { Product, Variant } from "./products.js";
import type { RecommendationReport } from "./report.js";
import type { Design } from "./settings.js";

const name = "klaviyo-product-recs";

export interface CardContext {
  design: Design;
  /** Only accounts with the Customer Hub have favorites. */
  favorites: Favorites | undefined;
  /** Missing in the theme editor, where nothing works. */
  report: RecommendationReport | undefined;
  signal: AbortSignal;
}

const buildHeart = (
  { report }: CardContext,
  favorites: Favorites,
  product: Product
) => {
  const mark = drawn("path", {
    d: "M12 20C5 15 3 12 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20Z",
    stroke: "currentColor",
    "stroke-linejoin": "round",
    "stroke-width": 2,
  });
  const drawing = drawn(
    "svg",
    { "aria-hidden": "true", height: 14, viewBox: "0 0 24 24", width: 14 },
    mark
  );
  const node = element("button", {
    class: `${name}-favorites-btn`,
    type: "button",
  });
  node.append(drawing);
  const update = () => {
    const isFavorite = favorites.has(product.id);
    mark.setAttribute("fill", isFavorite ? "currentColor" : "none");
    node.setAttribute("aria-pressed", String(isFavorite));
    node.setAttribute(
      "aria-label",
      isFavorite ? "Remove from favorites" : "Add to favorites"
    );
  };
  update();
  favorites.subscribe(update);
  node.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (report) {
      void favorites.toggle(product);
    }
  });
  return node;
};

const buildPicture = (product: Product, shown: Variant | undefined) => {
  const source = shown?.data.imageUrl || product.image;
  return source
    ? element("img", {
        alt: product.name,
        loading: "lazy",
        src: String(source),
      })
    : undefined;
};

/** One product. A product with several variants asks for one before it goes to the cart. */
export const buildCard = (context: CardContext, product: Product) => {
  const { design, favorites, report, signal } = context;
  const { variants } = product;
  const shown = shownVariant(product);
  const available = variants.filter(({ isAvailable }) => isAvailable);
  const isSoldOut = variants.length > 0 && available.length === 0;
  const card = element("a", { class: `${name}-card`, href: product.link });
  let isPicking = false;
  let isBusy = false;
  let chosen =
    (shown?.isAvailable ? shown.id : undefined) ??
    available[0]?.id ??
    shown?.id ??
    "";

  const place = element("div", { class: `${name}-atc-container` });
  const add = element(
    "button",
    { class: `${name}-atc-btn`, disabled: isSoldOut, type: "button" },
    isSoldOut ? design.labels.soldOut : design.labels.addToCart
  );
  const picker = element(
    "select",
    { "aria-label": "Variant", class: `${name}-atc-variant-select` },
    ...variants.map(({ id, isAvailable, title }) =>
      element("option", { disabled: !isAvailable, value: id }, title)
    )
  );
  const confirm = element(
    "button",
    {
      "aria-label": design.labels.addToCart,
      class: `${name}-atc-confirm-btn`,
      type: "button",
    },
    "+"
  );
  const row = element(
    "div",
    { class: `${name}-atc-picker-row` },
    picker,
    confirm
  );
  const pick = (isOpen: boolean) => {
    isPicking = isOpen;
    card.classList.toggle(`${name}-card--picker`, isOpen);
    place.classList.toggle(`${name}-atc-container--picker`, isOpen);
    place.replaceChildren(isOpen ? row : add);
    if (isOpen) {
      picker.value = chosen;
    }
  };
  const buy = async (variant: Variant) => {
    isBusy = true;
    add.disabled = true;
    confirm.disabled = true;
    try {
      await addToCart(signal, variant.id);
      report?.added(product, variant);
    } catch {
      // The store keeps its cart, and the visitor can try again.
    }
    isBusy = false;
    add.disabled = false;
    confirm.disabled = false;
  };
  const press = (button: HTMLElement, action: () => void) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (report && !isBusy) {
        action();
      }
    });
  };
  press(add, () => {
    if (variants.length === 1 && shown) {
      void buy(shown);
    } else {
      pick(true);
    }
  });
  press(confirm, async () => {
    const variant = variants.find(({ id }) => id === chosen);
    if (variant?.isAvailable) {
      await buy(variant);
      pick(false);
    }
  });
  picker.addEventListener("change", () => {
    chosen = picker.value;
  });
  const leave = ({ target }: Event) => {
    if (isPicking && target instanceof Node && !card.contains(target)) {
      pick(false);
    }
  };
  document.addEventListener("click", leave, { signal });
  document.addEventListener("touchstart", leave, { signal });
  pick(false);
  card.addEventListener("click", (event) => {
    if (!report || isPicking) {
      event.preventDefault();
      return;
    }
    report.clicked(product, variants.find(({ id }) => id === chosen) ?? shown);
  });

  const image = element(
    "div",
    { class: `${name}-card-image` },
    buildPicture(product, shown),
    favorites ? buildHeart(context, favorites, product) : undefined,
    design.showsCart ? place : undefined
  );
  const price = shown ? formatPrice(shown) : "";
  const parts = new Map([
    ["image", image],
    [
      "price",
      design.showsPrice && price
        ? element("div", { class: `${name}-card-price` }, price)
        : undefined,
    ],
    [
      "product-name",
      element("div", { class: `${name}-card-name` }, product.name),
    ],
  ]);
  card.append(
    ...design.order
      .map((part) => parts.get(part))
      .filter((part) => part !== undefined)
  );
  return card;
};
