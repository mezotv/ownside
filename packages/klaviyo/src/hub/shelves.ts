import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";

import type { Product } from "../recommendations/products.js";
import { readProduct } from "../recommendations/products.js";
import type { Selection } from "./basket.js";
import { buildCarousel } from "./carousel.js";
import type { Hub, PageContext } from "./context.js";
import { withoutExcluded } from "./excluded.js";
import type { GoodsOptions, Layout } from "./goods.js";
import { buildGoods, goodsBone } from "./goods.js";
import type { IconName } from "./icons.js";
import { box, emptyNote, section, sectionHeader } from "./parts.js";
import { viewedProducts } from "./viewed.js";

const bones = 3;
export type Part = "cart" | "heart" | "name" | "price" | "rating";
const flags: [setting: string, part: Part][] = [
  ["showAddToCart", "cart"],
  ["showFavorites", "heart"],
  ["showPrice", "price"],
  ["showProductName", "name"],
  ["showRating", "rating"],
];

/** What the merchant leaves out of recommended products. */
export const hiddenParts = ({ settings }: Hub): ReadonlySet<Part> => {
  const chosen = settings.section("hubProductRecs");
  return new Set(
    Object.keys(chosen).length === 0
      ? []
      : flags.filter(([name]) => chosen[name] !== true).map(([, part]) => part)
  );
};

export const readRecommendations = ({ settings, store }: Hub) => {
  const query = store.get("recommendations");
  const reply = fieldsOf(query.data);
  const metadata = fieldsOf(reply.metadata);
  const products = withoutExcluded(
    settings,
    listOf(reply.recommendations).map(fieldsOf)
  ).map(readProduct);
  const selection: Selection = {
    request: textOf(metadata.requestId) ?? null,
    shown: products.map(({ id }) => id),
    source: textOf(metadata.recommendationSource) ?? null,
  };
  return { products, query, selection };
};

const served = new WeakMap<Hub, Set<string>>();
/** Report recommendations once, however often the hub draws them. */
export const noteServed = (
  hub: Hub,
  { request, shown, source }: Selection,
  {
    key = request ?? shown.join(","),
    surface = "customer_hub",
  }: { key?: string; surface?: string } = {}
) => {
  if (shown.length === 0) {
    return;
  }
  const known = served.get(hub) ?? new Set();
  served.set(hub, known);
  if (known.has(key)) {
    return;
  }
  known.add(key);
  hub.reporter.track("Served Product Recommendations", {
    __platform__: true,
    event_type: "served",
    recommendation_source: source,
    request_id: request,
    shown_product_ids: shown,
    surface,
    timestamp: new Date().toISOString(),
  });
};

export const readViewed = ({ settings, store }: Hub) =>
  viewedProducts(store, settings).map((item: Fields) => readProduct(item));

interface Shelf {
  empty: { icon: IconName; text: string };
  isLoading: boolean;
  label: string;
  name: string;
  options: Omit<GoodsOptions, "layout">;
  path: string;
  products: Product[];
  layout: Layout;
  title: string;
}

const buildShelf = (
  hub: Hub,
  signal: AbortSignal,
  shelf: Shelf
): HTMLElement => {
  const { empty, isLoading, options, products, layout } = shelf;
  const head = (controls?: Child) =>
    box(
      "k-section-bar",
      sectionHeader(shelf.title, () => hub.go(shelf.path)),
      controls
    );
  const wrap = (...children: Child[]) =>
    section(shelf.name, children, shelf.label);
  if (isLoading) {
    return wrap(
      head(),
      box(
        "k-carousel k-bleed k-still",
        ...Array.from({ length: bones }, () =>
          box(`k-goods-slot k-slot-${layout}`, goodsBone(layout))
        )
      )
    );
  }
  if (products.length === 0) {
    return wrap(head(), emptyNote(empty.icon, empty.text));
  }
  const { controls, track } = buildCarousel(
    hub.say,
    signal,
    products.map((product) =>
      buildGoods(hub, signal, product, {
        ...options,
        isCard: layout !== "vertical",
        layout,
      })
    )
  );
  return wrap(head(controls), track);
};

export const buildViewedShelf = ({ hub, live }: PageContext) => {
  const { say, session, store } = hub;
  const query = store.get("recentlyViewed");
  return live([query], (signal) => [
    buildShelf(hub, signal, {
      empty: {
        icon: "bag",
        text: say("customerHub.products.recentlyViewed.empty_jkSAF"),
      },
      isLoading: session.standing !== "guest" && query.status === "loading",
      label: say("customerHub.aria.label.recentlyViewedCarousel_Tz8bK"),
      layout: "mini",
      name: "recently-viewed",
      options: {
        hides: new Set(["cart", "heart"]),
        origin: { place: "Recently viewed" },
        reads: true,
      },
      path: "/recently-viewed",
      products: readViewed(hub),
      title: say("customerHub.forYou.recentlyViewed"),
    }),
  ]);
};

export const buildFavoritesShelf = ({ hub, live }: PageContext) => {
  const { favorites, say, session } = hub;
  const { query } = favorites;
  return live([query], (signal) =>
    query.status === "error"
      ? []
      : [
          buildShelf(hub, signal, {
            empty: {
              icon: "heart",
              text: say("customerHub.products.wishlist.empty_jDFjk"),
            },
            isLoading: query.status === "loading",
            label: say("customerHub.aria.label.favoritesCarousel_Hq4nW"),
            layout: "horizontal",
            name: "favorites",
            options: {
              origin: { place: "Favorites" },
              reads: session.standing !== "member",
            },
            path: "/favorites",
            products: favorites.products,
            title: say("customerHub.products.wishlist"),
          }),
        ]
  );
};

export const buildRecommendedShelf = ({ hub, live }: PageContext) => {
  const { say, store } = hub;
  return live([store.get("recommendations")], (signal) => {
    const { products, query, selection } = readRecommendations(hub);
    const isLoading = query.status === "loading";
    if (!isLoading && products.length === 0) {
      return [];
    }
    noteServed(hub, selection);
    return [
      buildShelf(hub, signal, {
        empty: {
          icon: "tag",
          text: say("customerHub.products.recommended.empty"),
        },
        isLoading,
        label: say("customerHub.aria.label.topPicksCarousel_Vd5rJ"),
        layout: "vertical",
        name: "recommended",
        options: {
          hides: hiddenParts(hub),
          origin: { place: "Recommended", selection },
        },
        path: "/recommended-products",
        products,
        title: say("customerHub.forYou.topPicksForYou"),
      }),
    ];
  });
};

/** All products of a shelf, one below the other. */
export const buildGoodsList = (
  hub: Hub,
  signal: AbortSignal,
  products: Product[],
  options: Omit<GoodsOptions, "layout">,
  head?: Child
) =>
  box(
    "k-goods-list",
    head,
    ...products.map((product) =>
      buildGoods(hub, signal, product, {
        ...options,
        className: "kl-hub-product-list-item",
        layout: "horizontal",
      })
    )
  );
export const goodsListBone = () =>
  box(
    "k-goods-list",
    ...Array.from({ length: bones }, () => goodsBone("horizontal"))
  );
