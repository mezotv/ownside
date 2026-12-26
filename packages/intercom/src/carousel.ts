import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { MessageCard } from "@ownside/widget/chat";

import { idOf, partsOf, rowsOf } from "./data.js";
import type { Services } from "./services.js";
import { cartToken } from "./shop-cart.js";

const place = ["messenger", "in_conversation"] as const;
/** A larger set stays in one row that scrolls. */
const gridSize = 6;
const buyAction = "buy";
export const carouselAction = "carousel";

export type Selection = Record<string, string>;

/** Products that a part shows. */
export const itemsOf = (part: Fields) => [
  ...rowsOf(part.carousel_content),
  ...rowsOf(part.segments ?? part.composable_search_content).flatMap(
    (segment) => rowsOf(segment.items)
  ),
];
/** Options that the visitor can choose. Shopify gives every product a dummy one. */
export const optionsOf = (item: Fields) =>
  rowsOf(item.options).flatMap((option) => {
    const name = textOf(option.name) ?? "";
    const values = listOf(option.values).map(idOf);
    const dummy =
      name === "Title" && values.length === 1 && values[0] === "Default Title";
    return dummy ? [] : [{ name, values }];
  });
/** The variant that has all chosen options. */
export const variantOf = (item: Fields, selection: Selection) => {
  const variants = rowsOf(item.variants);
  const options = optionsOf(item);
  if (options.length) {
    return variants.find((variant) =>
      options.every(
        ({ name }) => fieldsOf(variant.options)[name] === selection[name]
      )
    );
  }
  return (
    variants.find(({ id }) => id === item.selected_variant_id) ??
    (variants.length === 1 ? variants[0] : undefined)
  );
};
/** The variant that a card stands for. */
const ownVariant = (item: Fields) => {
  const variants = rowsOf(item.variants);
  return (
    textOf(item.selected_variant_id) ??
    (variants.length === 1 ? textOf(variants[0]?.id) : undefined)
  );
};
/** ID of the variant to buy, or undefined while the choice is incomplete. */
export const variantId = (item: Fields, selection: Selection) => {
  const variant = variantOf(item, selection);
  if (variant) {
    return textOf(variant.id);
  }
  return optionsOf(item).some(({ values }) => values.length > 1)
    ? undefined
    : ownVariant(item);
};

export const itemFacts = (item: Fields): Fields => ({
  carousel_item_id: item.id,
  carousel_item_title: item.title,
  carousel_item_url: item.url,
});

/** What a reply about a product tells the bot. */
const contextOf = (item: Fields, selection: Selection) => {
  const product = textOf(item.product_id);
  if (!product) {
    return;
  }
  const variant = variantId(item, selection);
  const chosen = optionsOf(item).length
    ? { selected_options: selection }
    : undefined;
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  return {
    product_id: product,
    intent: "add_to_cart",
    ...(variant ? { variant_id: variant } : chosen),
  };
};

export interface Purchase {
  item: Fields;
  origin: "carousel_card" | "product_page";
  part: string;
  /** Options chosen on the product page. */
  selection?: Selection;
}
export interface CarouselHandlers {
  conversation: () => Fields;
  /** Ask the bot in words when the service cannot add the product itself. */
  ask: (id: string, text: string, context?: Fields) => void;
  /** Read the conversation again after the cart changed. */
  renew: (id: string) => void;
}

const layoutOf = (part: Fields) =>
  itemsOf(part).length <= gridSize ? "grid" : "carousel";

/** Products that a bot shows in a conversation, and the way to the cart. */
export const createCarousel = (
  { data, labels, metrics, navigate, openLink, session }: Services,
  { ask, conversation, renew }: CarouselHandlers
) => {
  const pictures = new Map<string, string[]>();
  const loaded = new Map<string, Promise<void>>();
  const adding = new Set<string>();

  const shown = () =>
    partsOf(conversation()).filter((part) => itemsOf(part).length);
  const hasPages = () => data.features.carousel_product_view === true;

  const readPictures = async (id: string, part: string) => {
    const answer = await session.read("/ecommerce/carousel/images", {
      conversation_id: id,
      part_id: part,
    });
    for (const [product, urls] of Object.entries(fieldsOf(answer?.images))) {
      pictures.set(product, listOf(urls).map(idOf));
    }
  };
  /** Read all pictures of the products in a part, once. */
  const loadPictures = (id: string, part: string) => {
    const key = `${id}/${part}`;
    const known = loaded.get(key) ?? readPictures(id, part);
    loaded.set(key, known);
    return known;
  };

  const buy = async (
    id: string,
    { item, origin, part, selection }: Purchase
  ) => {
    const product = textOf(item.product_id);
    const variant = selection ? variantId(item, selection) : ownVariant(item);
    const question = () =>
      ask(
        id,
        labels.addToCartMessage(textOf(item.title) ?? ""),
        selection && contextOf(item, selection)
      );
    if (item.direct_add_to_cart !== true || !product || !variant) {
      question();
      return;
    }
    const key = idOf(item.id);
    if (adding.has(key)) {
      return;
    }
    adding.add(key);
    const token =
      data.features.fin_ecommerce_sync_cart === true ? cartToken() : undefined;
    const answer = await session.read("/ecommerce/cart/add", {
      conversation_id: id,
      origin,
      part_id: part,
      product_id: product,
      quantity: 1,
      variant_id: variant,
      ...(token ? { shopify_cart_token: token } : null),
    });
    adding.delete(key);
    if (!answer || answer.fallback) {
      question();
    } else if (answer.success) {
      renew(id);
    }
  };

  const facts = (part: Fields, item: Fields): Fields => ({
    conversation_id: conversation().id,
    part_id: part.id,
    ...itemFacts(item),
  });

  return {
    /** Handle a button on a card. */
    act(part: Fields, [index = "", kind = ""]: readonly string[]) {
      const item = itemsOf(part)[Number(index)];
      const id = idOf(conversation().id);
      if (!item) {
        return;
      }
      if (kind === buyAction) {
        metrics.add(["clicked", "carousel_card_cta", ...place], {
          ...facts(part, item),
          layout: layoutOf(part),
        });
        void buy(id, { item, origin: "carousel_card", part: idOf(part.id) });
        return;
      }
      const page = hasPages();
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      metrics.add(["clicked", "carousel_card", ...place], {
        ...facts(part, item),
        has_image: Boolean(item.image),
        layout: layoutOf(part),
        destination: page ? "product_page" : "store",
      });
      if (page) {
        navigate({
          conversation: id,
          item,
          part: idOf(part.id),
          view: "product",
        });
      } else {
        openLink(textOf(item.url) ?? "");
      }
    },
    buy,
    cards: (part: Fields): MessageCard[] =>
      itemsOf(part).map((item, index) => {
        const title = textOf(item.title) ?? "";
        const image = textOf(item.image);
        const description = labels.productFacts({
          before: textOf(item.compare_at_price),
          price: textOf(item.subtitle),
          rating: idOf(fieldsOf(item.rating).value),
          reviews: numberOf(fieldsOf(item.rating).reviewCount) ?? 0,
        });
        return {
          description,
          ...(image && { image }),
          open: { id: `${carouselAction}:${index}`, label: title },
          title,
          ...(item.add_to_cart_enabled === true && {
            actions: [
              {
                id: `${carouselAction}:${index}:${buyAction}`,
                label: labels.addToCart,
              },
            ],
          }),
        };
      }),
    has: (part: Fields) => itemsOf(part).length > 0,
    /** More pictures of a product than its card has. */
    async picturesOf(id: string, part: string, item: Fields) {
      const product = textOf(item.product_id);
      if (!product) {
        return [];
      }
      await loadPictures(id, part);
      return pictures.get(product) ?? [];
    },
    /** Load the pictures of the newest products before the visitor opens one. */
    prepare() {
      const part = shown().at(-1);
      if (part && hasPages()) {
        void loadPictures(idOf(conversation().id), idOf(part.id));
      }
    },
    /** Report the products in the open conversation. A grid has room for a few. */
    report(first: boolean) {
      for (const part of shown()) {
        const items = itemsOf(part);
        const layout = first ? "carousel" : layoutOf(part);
        if (first || layout === "grid") {
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          metrics.add(["viewed", "carousel_card", ...place], {
            conversation_id: conversation().id,
            part_id: part.id,
            carousel_item_count: items.length,
            carousel_item_ids: items.map((item) => item.id ?? null),
            layout,
          });
        }
      }
    },
    /** The open conversation needs a wider window. */
    get wide() {
      return shown().length > 0;
    },
  };
};

export type Carousel = ReturnType<typeof createCarousel>;
