import { element } from "@ownside/widget/dom";

import { buildCarousel } from "../carousel.js";
import { cartOf } from "../cart.js";
import type { Hub, PageContext } from "../context.js";
import { buildGoods, linkTo } from "../goods.js";
import {
  box,
  button,
  chip,
  cover,
  emptyPage,
  heading,
  iconButton,
  paragraph,
  picture,
} from "../parts.js";
import type { Query } from "../queries.js";
import { readRecommendations } from "../shelves.js";
import type { Cart, CartLine } from "../shops/shop.js";
import { startShopping } from "./orders.js";

const pause = 300;
const cents = 100;
const extras = 3;

/** Changes the number of pieces of one line, a moment after the last press. */
const buildStepper = (
  hub: Hub,
  signal: AbortSignal,
  query: Query<Cart>,
  line: CartLine
) => {
  const { say, shop } = hub;
  let count = line.quantity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const field = element("input", {
    "aria-label": say("quantityLabel"),
    class: "k-count",
    inputmode: "numeric",
    pattern: "[0-9]*",
    type: "text",
    value: count,
  });
  const node = box("k-stepper");
  const send = async () => {
    if (count === line.quantity) {
      return;
    }
    node.toggleAttribute("inert", true);
    try {
      query.set(await shop.changeLine(line.id, count));
      void query.refresh();
    } catch {
      count = line.quantity;
      // oxlint-disable-next-line no-use-before-define -- The two call each other.
      write();
      node.toggleAttribute("inert", false);
    }
  };
  const wait = (isNow = false) => {
    clearTimeout(timer);
    if (isNow) {
      void send();
    } else {
      timer = setTimeout(() => {
        void send();
      }, pause);
    }
  };
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  const less = () => {
    if (count <= 1) {
      count = 0;
      wait(true);
    } else {
      count -= 1;
      wait();
    }
    // oxlint-disable-next-line no-use-before-define -- The two call each other.
    write();
  };
  const more = () => {
    count += 1;
    // oxlint-disable-next-line no-use-before-define -- The two call each other.
    write();
    wait();
  };
  const write = () => {
    field.value = String(count);
    const isLast = count <= 1;
    node.replaceChildren(
      iconButton(
        isLast ? "trash" : "minus",
        say(isLast ? "quantityDelete" : "quantityRemove"),
        less,
        { size: "small" }
      ),
      field,
      iconButton("plus", say("quantityAdd"), more, { size: "small" })
    );
  };
  field.addEventListener("input", () => {
    if (/^\d+$/u.test(field.value)) {
      count = Number(field.value);
    } else if (field.value) {
      field.value = String(count);
    }
  });
  field.addEventListener("focus", () => clearTimeout(timer));
  field.addEventListener("blur", () => {
    count = field.value ? count : 0;
    wait();
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      count = Math.max(1, count + (event.key === "ArrowUp" ? 1 : -1));
      field.value = String(count);
    }
  });
  write();
  return node;
};

const drawPrices = (
  hub: Hub,
  { currency, now, before }: { before: number; currency: string; now: number }
) => {
  const isReduced = before > now;
  return box(
    "k-row k-gap-8 k-wrap",
    paragraph("normal", hub.formatMoney(now / cents, currency), {
      className: isReduced ? "k-sale" : "",
    }),
    isReduced
      ? paragraph("normal", hub.formatMoney(before / cents, currency), {
          className: "k-struck k-secondary",
        })
      : undefined
  );
};
const drawOffers = (offers: string[]) =>
  offers.length > 0
    ? box(
        "k-row k-gap-8 k-wrap k-chips",
        ...offers.map((offer) => chip(offer, "coupon"))
      )
    : undefined;

const buildLine = (
  hub: Hub,
  signal: AbortSignal,
  query: Query<Cart>,
  currency: string,
  line: CartLine
) =>
  box(
    "k-row k-gap-16 k-cart-line",
    linkTo(line.link, [picture(line.image, "", "k-cart-image")], {
      class: "kl-hub-unstyled-button",
    }),
    box(
      "k-stack",
      box(
        "k-grow",
        paragraph(
          "normal",
          linkTo(line.link, [line.title], {
            class: "kl-hub-link k-quiet",
            tabindex: -1,
          }),
          { className: "k-bold" }
        ),
        ...line.options.map((option) =>
          paragraph("normal", option, { className: "k-secondary" })
        ),
        drawPrices(hub, {
          before: line.originalPrice,
          currency,
          now: line.price,
        }),
        drawOffers(line.offers)
      ),
      buildStepper(hub, signal, query, line)
    )
  );

const buildFooter = (hub: Hub, cart: Cart) =>
  box(
    "k-cart-bar k-row k-gap-8",
    box(
      "k-stack k-gap-4 k-half",
      drawPrices(hub, {
        before: cart.originalTotal,
        currency: cart.currency,
        now: cart.total,
      }),
      drawOffers(cart.offers)
    ),
    box(
      "k-half",
      (() => {
        const target = `/checkouts/cn/${cart.token}`;
        const node = button(hub.say("checkout"), {
          href: target,
          isFull: true,
        });
        node.setAttribute("href", target);
        return node;
      })()
    )
  );

/** Products that go with the cart. */
const buildExtras = (context: PageContext, cart: Cart) => {
  const { hub, live } = context;
  const { settings, store } = hub;
  const known = new Set(cart.lines.map(({ product }) => product));
  if (
    settings.section("cart").showRecommendations !== true ||
    settings.section("feedSettings").feedEnabled !== true
  ) {
    return;
  }
  return live([store.get("recommendations")], (signal) => {
    const products = readRecommendations(hub)
      .products.filter(
        ({ id, variants }) =>
          !known.has(id) && variants.some(({ isAvailable }) => isAvailable)
      )
      .slice(0, extras);
    return products.length === 0
      ? []
      : [
          box(
            "kl-hub-summary-section",
            heading(4, hub.say("cartRecommendationsHeader")),
            box(
              "k-stack k-gap-24 k-cart-lines-page",
              ...products.map((product) =>
                buildGoods(hub, signal, product, {
                  layout: "mini",
                  origin: { place: "Cart" },
                  reads: true,
                })
              )
            )
          ),
        ];
  });
};
const buildFavorites = (context: PageContext, cart: Cart) => {
  const { hub, live } = context;
  const { favorites, settings } = hub;
  const { enabled, visibility } = settings.section("wishlists");
  const known = new Set(cart.lines.map(({ product }) => product));
  if (
    settings.section("cart").showFavorites !== true ||
    enabled !== true ||
    !visibility ||
    visibility === "HIDE_ALL"
  ) {
    return;
  }
  return live([favorites.query], (signal) => {
    const products = favorites.products.filter(({ id }) => !known.has(id));
    if (products.length === 0) {
      return [];
    }
    const { track } = buildCarousel(
      hub.say,
      signal,
      products.map((product) =>
        buildGoods(hub, signal, product, {
          isCard: true,
          layout: "horizontal",
          origin: { place: "Cart" },
          reads: true,
        })
      )
    );
    return [
      box(
        "kl-hub-summary-section",
        heading(4, hub.say("cartFavoritesHeader")),
        track
      ),
    ];
  });
};

const emptyCart = (context: PageContext) => {
  const node = emptyPage(
    "cart",
    context.hub.say("yourCartIsEmpty"),
    undefined,
    startShopping(context)
  );
  node.classList.add("k-no-cart");
  return node;
};

/** The cart of the store. */
export const buildCart = (context: PageContext) => {
  const { hub, live } = context;
  const query = cartOf(hub);
  void query.refresh();
  void hub.store.get("recommendations").load();
  return live([query], (signal) => {
    const { data: cart } = query;
    if (query.status === "error") {
      return [box("kl-hub-summary-section", heading(4, hub.say("yourCart")))];
    }
    if (query.status === "loading" || !cart) {
      return [cover()];
    }
    if (cart.lines.length === 0) {
      return [emptyCart(context)];
    }
    return [
      box(
        "k-cart",
        box(
          "k-grow",
          box(
            "kl-hub-summary-section",
            heading(4, hub.say("yourCart")),
            box(
              "k-stack k-gap-24 k-cart-lines-page",
              ...cart.lines.map((line) =>
                buildLine(hub, signal, query, cart.currency, line)
              )
            )
          ),
          buildExtras(context, cart),
          buildFavorites(context, cart)
        ),
        buildFooter(hub, cart)
      ),
    ];
  });
};
