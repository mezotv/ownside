import { fieldsOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { readProduct } from "../../recommendations/products.js";
import type { Product } from "../../recommendations/products.js";
import type { Hub } from "../context.js";
import { withoutExcluded } from "../excluded.js";
import { readFully } from "../goods.js";
import { drawIcon } from "../icons.js";
import { live } from "../live.js";
import { readShop } from "../page.js";
import { box } from "../parts.js";
import { quietly } from "../quietly.js";
import { activeProduct } from "../shops/shop.js";
import { fillElements, fillSlots } from "./elements.js";
import { fillForPerson, placeOf } from "./person.js";

const pageNames = ["klaviyo-wishlist-slot", "kl-hub-favorites-slot"];
const shelfName = "klaviyo-favorites-plp-slot";
const pageSlot = "div.klaviyo-wishlist-slot,div.kl-hub-favorites-slot";
const shelfSlot = `div.${shelfName}`;
const tag = "klaviyo-favorites-button";

interface Item {
  id: string;
  /** Whether it stands on the picture of a product in a list. */
  isIcon: boolean;
  /** Where to read the product. */
  link: string;
  variant?: string | undefined;
}

const pageLink = () => location.origin + location.pathname;
/** The address of a product in a list, without what the list adds to it. */
const shelfLink = (path: string) => {
  const { country } = readShop();
  const plain = path.replace(/\?.*$/su, "");
  return country === "US"
    ? `${readShop().shop ?? ""}${plain}`
    : location.host + plain;
};

const buildButton = (
  hub: Hub,
  { isIcon }: Item,
  isMarked: boolean,
  onClick: (button: HTMLButtonElement) => void
) => {
  const { alignment, iconStyle, visualStyle } = fieldsOf(
    hub.settings.section("wishlists").onsiteAppBlock
  );
  const text = hub.say(
    isMarked
      ? "customerHub.product.actions.removeFromWishlist"
      : "customerHub.product.actions.addToWishlist"
  );
  const hasIcon = isIcon || visualStyle !== "TEXT_ONLY";
  const hasText = !isIcon && visualStyle !== "ICON_ONLY";
  const plus = isMarked ? "check" : "plus";
  const icon = drawIcon(iconStyle === "PLUS" ? plus : "heart", 24, isMarked);
  icon.classList.add(
    "kl-hub-wishlist-icon",
    `kl-hub-wishlist-icon--${isMarked ? "active" : "inactive"}`
  );
  const isWide = !isIcon && placeOf(alignment) === "center";
  const button = element(
    "button",
    {
      "aria-label": hasText ? undefined : text,
      class: `kl-hub-button kl-hub-button-tertiary ${isIcon ? "kl-hub-favorites-icon-widget k-favorite-icon" : "kl-hub-favorites-widget k-favorite"}${isWide ? " k-full" : ""}`,
      type: "button",
    },
    hasIcon ? icon : undefined,
    hasText ? element("span", {}, text) : undefined
  );
  button.addEventListener("click", (event) => {
    // The button can stand inside the link of a product.
    event.stopPropagation();
    event.preventDefault();
    onClick(button);
  });
  return button;
};

/** The product of the page, or what the store tells about another one. */
const findProduct = async (
  hub: Hub,
  { id, link }: Item,
  button: HTMLButtonElement
): Promise<Product | undefined> => {
  const active = readProduct(activeProduct());
  if (active.id === id) {
    return active;
  }
  const query = readFully(hub, { id, link });
  button.toggleAttribute("disabled", true);
  await query.load();
  button.toggleAttribute("disabled", false);
  const product = readProduct(query.data);
  return product.id ? product : undefined;
};

const draw = (hub: Hub, signal: AbortSignal, item: Item) => {
  const { events, favorites, session, settings, shop } = hub;
  const place = fieldsOf(settings.section("wishlists").onsiteAppBlock);
  const change = async (button: HTMLButtonElement) => {
    const isMarked = favorites.has(item.id);
    const product = await findProduct(hub, item, button);
    if (!product || signal.aborted) {
      return;
    }
    const variant = item.variant || shop.chosenVariant;
    const source = activeProduct().id
      ? "Product details page"
      : "Product listing pages";
    if (isMarked) {
      await favorites.remove(product, source, variant);
    } else {
      const work = favorites.add(product, variant, source);
      events.send({ isQuiet: true, product: product.data, type: "favorite" });
      await work;
    }
  };
  return live(signal, [favorites.query], () => {
    if (
      favorites.query.status === "loading" ||
      !settings.isFor(place.visibility, session.standing)
    ) {
      return [];
    }
    const button = buildButton(hub, item, favorites.has(item.id), (node) => {
      if (!node.disabled) {
        void quietly(change(node));
      }
    });
    if (item.isIcon) {
      return [button];
    }
    const row = box("k-favorite-row", button);
    row.style.setProperty("justify-content", placeOf(place.alignment));
    return [row];
  });
};

/** The buttons that mark a product as a favorite outside of the hub. */
export const startFavoriteButtons = (hub: Hub) => {
  const { settings, signal } = hub;
  const { visibility } = fieldsOf(settings.section("wishlists").onsiteAppBlock);
  if (
    !settings.isPersonal ||
    !settings.replacesLinks ||
    visibility === "HIDE_ALL"
  ) {
    return;
  }
  const fill = (node: HTMLElement, own: AbortSignal, item: Item) => {
    if (withoutExcluded(settings, [{ id: item.id }]).length > 0) {
      fillForPerson(hub, node, own, (current) => draw(hub, current, item));
    }
  };
  const fillPage = (node: HTMLElement, own: AbortSignal, id: string) =>
    fill(node, own, {
      id,
      isIcon: false,
      link: pageLink(),
    });
  const fillShelf = (
    node: HTMLElement,
    own: AbortSignal,
    [id, variant, path]: (string | null | undefined)[]
  ) => {
    if (id && variant && path) {
      fill(node, own, { id, isIcon: true, link: shelfLink(path), variant });
    }
  };
  let shown: string | undefined;
  fillSlots(
    signal,
    () => [...document.querySelectorAll<HTMLElement>(pageSlot)].slice(0, 1),
    ({ dataset }) => dataset.productId || undefined,
    (node, own) => {
      const { productId: id = "" } = node.dataset;
      fillPage(node, own, id);
      if (shown && shown !== id && activeProduct().id !== id) {
        // The page moved on to another product, so its data is new.
        void readFully(hub, { id, link: pageLink() }).load();
      }
      shown = id;
    }
  );
  fillSlots(
    signal,
    () => document.querySelectorAll<HTMLElement>(shelfSlot),
    ({ dataset: { productId, productUrl, variantId } }) =>
      productId && productUrl && variantId ? "shelf" : undefined,
    (node, own) => {
      const { productId, productUrl, variantId } = node.dataset;
      fillShelf(node, own, [productId, variantId, productUrl]);
    }
  );
  fillElements(
    signal,
    tag,
    ["product-id", "variant-id", "product-url", "icon-only"],
    (node, own) => {
      const isIcon = node.hasAttribute("icon-only");
      node.classList.toggle(shelfName, isIcon);
      for (const name of pageNames) {
        node.classList.toggle(name, !isIcon);
      }
      const id = node.getAttribute("product-id");
      if (isIcon) {
        fillShelf(node, own, [
          id,
          node.getAttribute("variant-id"),
          node.getAttribute("product-url"),
        ]);
      } else if (id) {
        fillPage(node, own, id);
      }
    }
  );
};
