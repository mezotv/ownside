import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { idOf } from "../forms/data.js";
import { readProduct, shownVariant } from "../recommendations/products.js";
import type { Product, Variant } from "../recommendations/products.js";
import { noteClick, putInCart } from "./basket.js";
import type { Origin } from "./basket.js";
import type { Hub } from "./context.js";
import { live } from "./live.js";
import {
  bone,
  box,
  button,
  card,
  iconButton,
  keepAddress,
  paragraph,
  picture,
} from "./parts.js";
import { buildPicker } from "./picker.js";
import { openPopover } from "./popover.js";
import type { Query } from "./queries.js";
import { quietly } from "./quietly.js";
import { buildRating } from "./rating.js";
import { listQuestions, notesOf, firstAnswers } from "./variants.js";

export type Layout = "horizontal" | "mini" | "vertical";
export interface GoodsOptions {
  className?: string;
  isCard?: boolean;
  isPrimary?: boolean;
  origin: Origin;
  /** Whether to read the product from the store before the visitor buys it. */
  reads?: boolean;
  layout: Layout;
  hides?: ReadonlySet<"cart" | "heart" | "name" | "price" | "rating">;
}

/** A link of the store as the page would write it. */
export const linkTo = (
  target: string | undefined,
  children: Child[],
  attributes: Record<string, string | number | undefined>,
  onClick?: () => void
) => {
  const node = element("a", { href: target, ...attributes }, ...children);
  keepAddress(node, target);
  if (onClick) {
    node.addEventListener("click", onClick);
  }
  return node;
};

/** What the store knows about a product, such as its variants and prices. */
export const readFully = (
  hub: Hub,
  { id, link }: Pick<Product, "id" | "link">
): Query =>
  hub.store.keyed(`product ${id}`, async () => {
    if (hub.session.token) {
      const reply = await hub.client.askAsMember(
        `hydrate-product/${encodeURIComponent(id)}`
      );
      return fieldsOf(reply).product;
    }
    return hub.shop.readProduct(link ?? "");
  });

/** Join what the service knows with what the store says now. */
const merge = (product: Product, fresh: Value): Product => {
  const data = fieldsOf(fresh);
  if (!data.id) {
    return product;
  }
  const shown = new Map(
    product.variants.map((variant) => [variant.id, variant.data.displayPrice])
  );
  const prices = [...new Set([...shown.values()].filter(Boolean))];
  const single = prices.length === 1 ? prices[0] : undefined;
  return readProduct({
    ...data,
    recommendationMetadata: product.data.recommendationMetadata,
    variantId: product.data.variantId,
    variants: listOf(data.variants)
      .map(fieldsOf)
      .map(({ priceString: _old, ...variant }) => ({
        ...variant,
        displayPrice:
          variant.displayPrice ??
          (shown.has(idOf(variant.id)) ? shown.get(idOf(variant.id)) : single),
      })),
  });
};

/** Some merchants keep the price to show in a field of their own. */
const ownPrice = (hub: Hub, variant: Variant) => {
  const display = hub.settings.section("priceDisplay");
  const text = textOf(variant.data.displayPrice)?.trim();
  if (display.source !== "SHOPIFY_METAFIELD" || !text) {
    return;
  }
  return Number.isFinite(Number(text))
    ? `${hub.formatMoney(Number(text), variant.currency)}${textOf(display.suffix) ?? ""}`
    : text;
};

const buildPrices = (hub: Hub, variant: Variant | undefined) => {
  if (!variant) {
    return box("k-row k-gap-8 k-wrap");
  }
  const { currency, data, price } = variant;
  const own = ownPrice(hub, variant);
  const before = numberOf(data.compareAtPrice);
  const isReduced = !own && before !== undefined && before > Number(price);
  const text =
    own ?? (textOf(data.priceString) || hub.formatMoney(price, currency));
  return box(
    "k-row k-gap-8 k-wrap",
    paragraph("normal", text, {
      className: `kl-hub-price${isReduced ? " k-sale" : ""}`,
    }),
    isReduced
      ? paragraph("normal", hub.formatMoney(before, currency), {
          className: "kl-hub-compare-at-price k-struck k-secondary",
        })
      : undefined
  );
};

/** The button that puts a product into the cart. */
export const buildCartButton = (
  hub: Hub,
  signal: AbortSignal,
  product: Product,
  {
    isChosen = false,
    isFull = false,
    isPrimary = false,
    isReading = false,
    label,
    onDone,
    origin,
    variant,
  }: {
    /** Whether the visitor already chose the variant. */
    isChosen?: boolean;
    isFull?: boolean;
    isPrimary?: boolean;
    isReading?: boolean;
    label?: string | undefined;
    onDone?: () => void;
    origin: Origin;
    variant: Variant | undefined;
  }
) => {
  const { say, settings, shop } = hub;
  const looks = {
    className: "kl-hub-add-to-cart-button",
    isFull,
    size: "small",
    variant: isPrimary ? "primary" : "secondary",
  } as const;
  if (product.data.requiresPdpSelection === true) {
    return button(say("customerHub.product.actions.viewProduct"), {
      ...looks,
      href: shop.productLink(product.link ?? ""),
      onClick: () => noteClick(hub, product, variant, origin),
    });
  }
  if (!shop.hasCart) {
    return;
  }
  const usual =
    label ??
    settings.custom("addToCartButton") ??
    say("customerHub.product.actions.addToCart");
  const { variants } = product;
  const isSingle = variants.length <= 1;
  const isKnown = isSingle || isChosen;
  const canBuy =
    isChosen && variant
      ? variant.isAvailable
      : variants.some(({ isAvailable }) => isAvailable);
  const questions = listQuestions(product, settings.data.lineItemFields);
  const asks = questions.some(({ choices }) => choices.length > 1);
  let text = usual;
  if (isSingle && isReading) {
    text = say("customerHub.product.actions.loading");
  } else if (isSingle && !canBuy) {
    text = say("customerHub.product.actions.soldOut");
  }
  const node = button(text, {
    ...looks,
    disabled:
      !canBuy || (isReading && listOf(settings.data.lineItemFields).length > 0),
  });
  const words = node.querySelector("span:not(.kl-hub-icon)");
  let popover: ReturnType<typeof openPopover> | undefined;
  const add = async (chosen: Variant, notes: Fields) => {
    node.setAttribute("aria-busy", "true");
    const isAdded = await putInCart(
      hub,
      product,
      chosen,
      origin,
      notes,
      onDone
    );
    node.removeAttribute("aria-busy");
    if (isAdded) {
      popover?.close();
      if (isSingle && words) {
        words.textContent = say("customerHub.product.actions.added");
      }
    }
  };
  node.addEventListener("click", () => {
    if (popover?.isOpen()) {
      popover.close();
    } else if (isKnown && !asks && variant) {
      void add(variant, notesOf(questions, firstAnswers(questions)));
    } else {
      popover = openPopover(
        signal,
        node,
        buildPicker(hub, signal, product, {
          asks: true,
          label: usual,
          needsStock: true,
          onPick: (chosen, notes) => {
            void add(chosen, notes);
          },
          start: isKnown ? variant : undefined,
        })
      );
    }
  });
  return node;
};

/** The heart that marks a product as a favorite. */
export const buildHeart = (
  hub: Hub,
  signal: AbortSignal,
  product: Product,
  {
    asks = true,
    className = "",
    isQuiet = false,
    place,
    variant,
  }: {
    /** Whether the visitor chooses a variant first. */
    asks?: boolean;
    className?: string;
    isQuiet?: boolean;
    place: string;
    variant: Variant | undefined;
  }
) => {
  const { favorites, say, session, settings } = hub;
  const rules = settings.section("wishlists");
  if (!settings.isFor(rules.visibility, session.standing)) {
    return;
  }
  const kind = rules.iconStyle === "PLUS" ? "plus" : "heart";
  return live(signal, [favorites.query], (own) => {
    const isMarked = favorites.has(product.id);
    let popover: ReturnType<typeof openPopover> | undefined;
    const add = (chosen: Variant | undefined) => {
      void quietly(favorites.add(product, chosen?.id, place));
      if (!isQuiet) {
        hub.toast(say("customerHub.products.wishlist.added"), { icon: "good" });
      }
      hub.events.send({ isQuiet, product: product.data, type: "favorite" });
    };
    const node = iconButton(
      isMarked && kind === "plus" ? "check" : kind,
      say(
        isMarked
          ? "customerHub.product.actions.inWishlistClickToRemove"
          : "customerHub.product.actions.addToWishlist"
      ),
      () => {
        if (isMarked) {
          void quietly(favorites.remove(product, place));
        } else if (popover?.isOpen()) {
          popover.close();
        } else if (asks && product.variants.length > 1) {
          popover = openPopover(
            own,
            node,
            buildPicker(hub, own, product, {
              label: say("customerHub.product.actions.addToWishlist"),
              onPick: (chosen) => add(chosen),
            })
          );
        } else {
          add(variant);
        }
      },
      {
        className: `k-round k-heart ${className}`.trim(),
        isFilled: isMarked,
        size: "tiny",
      }
    );
    node.setAttribute("aria-expanded", "false");
    return [node];
  });
};

type Part = "cart" | "heart" | "name" | "price" | "rating";

const drawWords = (
  hub: Hub,
  signal: AbortSignal,
  product: Product,
  {
    isMini,
    note,
    shows,
    target,
    variant,
  }: {
    isMini: boolean;
    note: () => void;
    shows: (part: Part) => boolean;
    target: string | undefined;
    variant: Variant | undefined;
  }
) =>
  box(
    "k-goods-text",
    shows("name")
      ? paragraph(
          "normal",
          linkTo(
            target,
            [product.name],
            { class: "kl-hub-link k-quiet", tabindex: -1 },
            note
          ),
          {
            className: `kl-hub-product-info__product-name ${isMini ? "k-clamp" : "k-clamp k-one"}`,
          }
        )
      : undefined,
    shows("rating") && hub.settings.isPersonal && !isMini
      ? buildRating(hub, signal, product)
      : undefined,
    shows("price") ? buildPrices(hub, variant) : undefined,
    product.variants.length > 1 && !isMini && variant?.title
      ? paragraph("tiny", variant.title, {
          className:
            "kl-hub-product-info__variant-name k-secondary k-clamp k-one",
        })
      : undefined
  );

const drawGoods = (
  hub: Hub,
  signal: AbortSignal,
  product: Product,
  { hides, isPrimary = false, origin, layout }: GoodsOptions,
  isReading: boolean
) => {
  const { say, settings, shop } = hub;
  const variant = shownVariant(product);
  const note = () => noteClick(hub, product, variant, origin);
  const target = product.link && shop.productLink(product.link);
  const isMini = layout === "mini";
  const shows = (part: Part) => !hides?.has(part);
  const cart =
    shows("cart") && settings.sells
      ? buildCartButton(hub, signal, product, {
          isPrimary,
          isReading,
          label: isMini ? say("addToCartButtonMiniLabel") : undefined,
          origin,
          variant,
        })
      : undefined;
  const words = drawWords(hub, signal, product, {
    isMini,
    note,
    shows,
    target,
    variant,
  });
  return [
    box(
      "k-goods-image",
      linkTo(
        target,
        [
          picture(
            textOf(variant?.data.imageUrl) || product.image,
            "",
            "kl-hub-product-info__thumbnail"
          ),
        ],
        {},
        note
      ),
      settings.isPersonal && shows("heart")
        ? buildHeart(hub, signal, product, { place: origin.place, variant })
        : undefined
    ),
    box("k-goods-main", words, isMini ? undefined : cart),
    isMini && cart ? box("k-row", cart) : undefined,
  ].filter(isPresent);
};

/** A product with its picture, price and buttons. */
export const buildGoods = (
  hub: Hub,
  signal: AbortSignal,
  product: Product,
  options: GoodsOptions
) => {
  const { className = "", isCard = false, reads = false, layout } = options;
  const root = box(
    `kl-hub-product-info k-goods k-goods-${layout}${isCard ? "" : ` ${className}`}`.trim()
  );
  const node = isCard
    ? card([box("k-pad", root)], {
        className: `k-goods-card ${className}`.trim(),
      })
    : root;
  const query = reads ? readFully(hub, product) : undefined;
  if (!query) {
    root.append(...drawGoods(hub, signal, product, options, false));
    return node;
  }
  root.append(
    live(signal, [query], (own) => {
      const isGone =
        (query.status === "ready" && !query.data) ||
        (query.status === "error" &&
          /Product not found|404/u.test(query.error?.message ?? ""));
      node.toggleAttribute("hidden", isGone);
      return isGone
        ? []
        : drawGoods(
            hub,
            own,
            merge(product, query.data),
            options,
            query.status === "loading"
          );
    })
  );
  return node;
};

/** Grey boxes in the place of a product. */
const boneHeights = {
  horizontal: 140,
  mini: 80,
  vertical: 210,
} satisfies Record<Layout, number>;
export const goodsBone = (layout: Layout) =>
  box(
    `kl-hub-product-info k-goods k-goods-${layout}`,
    box("k-goods-image", bone(boneHeights[layout])),
    box(
      "k-goods-main",
      box("k-stack k-gap-8", bone(20, "50%"), bone(16, "75%"), bone(20, "25%"))
    )
  );
