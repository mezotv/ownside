import { isCallable } from "@ownside/core/callable";
import { every, later } from "@ownside/core/client";
import {
  compact,
  fieldsOf,
  isText,
  listOf,
  numberOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { App } from "./app.js";
import type { ConvertDatabase } from "./convert-database.js";
import { pageKind, shopPage } from "./shop-page.js";
import { sessionKeys } from "./storage.js";
import type { StoreData } from "./store-data.js";

const watchTime = 1000;
const settleTime = 350;
const shortestSearch = 4;
const shownProducts = 5;
const prefix = "com.gorgias.convert";
const cartKey = "shopify_cart";

type CartDrawer = Element & { open?: () => void };

/** A cart in the form of Shopify's Ajax API. */
export const isCart = (value: Value) => isText(fieldsOf(value).token);

const searchTerm = () => {
  const query = new URLSearchParams(window.location.search);
  return query.get("q") ?? query.get("query") ?? "";
};

interface CartLine {
  product_id: string;
  quantity: number;
  variant_id: string;
}
const linesOf = (cart: Value) =>
  new Map(
    listOf(fieldsOf(cart).items)
      .map(fieldsOf)
      .map((item): [string, CartLine] => [
        String(item.variant_id),
        {
          product_id: String(item.product_id),
          quantity: numberOf(item.quantity) ?? 0,
          variant_id: String(item.variant_id),
        },
      ])
  );
/** What the visitor added and removed between two carts. */
export const compareCarts = (before: Value, after: Value) => {
  const old = linesOf(before);
  const current = linesOf(after);
  const added: CartLine[] = [];
  const removed: CartLine[] = [];
  for (const [variant, line] of current) {
    const change = line.quantity - (old.get(variant)?.quantity ?? 0);
    if (change !== 0) {
      (change > 0 ? added : removed).push({
        ...line,
        quantity: Math.abs(change),
      });
    }
  }
  for (const [variant, line] of old) {
    if (!current.has(variant)) {
      removed.push(line);
    }
  }
  return { added, removed };
};

/** Report what happens on a Shopify storefront, and share its cart with the agents. */
export const createStorefront = (
  current: () => App,
  store: StoreData,
  database: ConvertDatabase,
  signal: AbortSignal
) => {
  let address = "";
  let checking = false;
  let count = 0;
  let probe: Promise<boolean> | undefined;
  let hasPage = false;

  const reportSearch = (term: string) => {
    if (term) {
      current().track(`${prefix}.product.searched`, {
        is_search_committed: true,
        page_url: window.location.href,
        search_query: term,
      });
    }
  };
  /** Remember the last products, for the recommendations of campaigns. */
  const noteProduct = (product: Fields) => {
    const { session } = current().storage;
    const others = listOf(parseValue(session.get(sessionKeys.products)))
      .map(fieldsOf)
      .filter(({ id }) => id !== product.id);
    session.set(
      sessionKeys.products,
      JSON.stringify([...others, product].slice(-shownProducts))
    );
  };
  const reportPage = () => {
    const { isHeadless, product, resourceId } = shopPage();
    const kind = pageKind();
    const page = { page_url: window.location.href };
    if (kind === "product" && product?.title) {
      const { id, title, variantId } = product;
      noteProduct({ id, title, variantId });
      current().track(`${prefix}.product.viewed`, {
        ...page,
        page_title: title,
        product: { id, title, variant_id: variantId },
      });
    } else if (kind === "collection" && resourceId !== undefined) {
      current().track(`${prefix}.collection.viewed`, {
        ...page,
        collection_id: resourceId,
        page_title: document.title,
      });
      reportSearch(searchTerm());
    } else if (
      kind === "searchresults" ||
      kind === "page" ||
      (isHeadless && window.location.pathname === "/search")
    ) {
      reportSearch(searchTerm());
    }
  };
  const setCount = (cart: Fields | undefined) => {
    count = numberOf(cart?.item_count) ?? 0;
    current().refresh();
  };
  /** Some stores have no page for their cart, so nothing would open. */
  const findPage = async () => {
    const url = `${store.root()}cart`;
    try {
      const answer = await fetch(url, { method: "HEAD", signal });
      return answer.ok && new URL(answer.url).pathname.startsWith(url);
    } catch {
      return false;
    }
  };
  /** Bring the cart button of the header up to date. */
  const showCart = async () => {
    probe ??= findPage();
    const [found, cart] = await Promise.all([probe, store.freshCart()]);
    if (!signal.aborted) {
      hasPage = found;
      setCount(cart);
    }
  };
  const checkCart = async () => {
    if (checking || !store.isStorefront) {
      return;
    }
    checking = true;
    const cart = await store.freshCart();
    checking = false;
    if (!cart || signal.aborted) {
      return;
    }
    setCount(cart);
    const { track } = current();
    const { added, removed } = compareCarts(await database.read(cartKey), cart);
    if (signal.aborted || (added.length === 0 && removed.length === 0)) {
      return;
    }
    const lines = listOf(cart.items).map(fieldsOf);
    track(`${prefix}.cart.updated`, {
      cart: {
        added: added.map((line) => ({ ...line })),
        currency: cart.currency,
        items: lines.map((item) => ({
          original_total: (numberOf(item.original_line_price) ?? 0) / 100,
          product_id: String(item.product_id),
          quantity: item.quantity,
          total: (numberOf(item.line_price) ?? 0) / 100,
          variant_id: String(item.variant_id),
        })),
        removed: removed.map((line) => ({ ...line })),
        token: textOf(cart.token)?.split("?")[0],
      },
    });
    await database.write(cartKey, {
      items: [...linesOf(cart).values()].map((line) => ({ ...line })),
    });
  };
  const domain = () => {
    const { account, settings: chosen } = current();
    if (account.shopType && account.shopType !== "shopify") {
      return "";
    }
    const given = chosen.shopDomain ?? shopPage().domain;
    return given || `${account.shopName}.myshopify.com`;
  };

  const report = () => {
    if (current().features.sales() && address !== window.location.href) {
      address = window.location.href;
      reportPage();
    }
  };
  window.addEventListener(
    "cart-updated",
    () => {
      void checkCart();
    },
    { signal }
  );
  window.addEventListener(
    "product-searched",
    (event) => {
      if (!(event instanceof CustomEvent)) {
        return;
      }
      // SAFETY: Both fields are checked below.
      const detail = fieldsOf(event.detail as Value);
      const term = textOf(detail.searchQuery) ?? "";
      const url = textOf(detail.url);
      if (url && term.length >= shortestSearch) {
        current().track(`${prefix}.product.searched`, {
          page_url: url,
          search_query: term,
        });
      }
    },
    { signal }
  );
  return {
    get count() {
      return count;
    },
    get offersCart() {
      return hasPage && current().features.assistant();
    },
    /** Show the cart as the page or the theme wants it, else its own page. */
    async openCart() {
      const app = current();
      app.track("header-product-cart-clicked");
      if (signal.aborted) {
        return;
      }
      const url = `${store.root()}cart`;
      if (app.settings.onCartButton) {
        await app.settings.onCartButton(url);
        return;
      }
      // SAFETY: The method is optional and checked before the call.
      const drawer = document.querySelector("cart-drawer") as CartDrawer | null;
      if (drawer && isCallable(drawer.open)) {
        drawer.open();
      } else {
        window.location.assign(url);
      }
      app.chat.close();
    },
    /** Read the cart for a page of the window, once that page settled. */
    readCart() {
      if (store.isStorefront) {
        later(signal, settleTime, () => {
          void showCart();
        });
      }
    },
    /** Give agents the cart. Without one, read it from the storefront. */
    async share(given?: Fields) {
      const { http, portal, session, setEmail } = current();
      const shop = domain();
      if (
        !shop.includes(".myshopify.com") ||
        (!given && !shopPage().isThemed)
      ) {
        return;
      }
      let cart = given;
      if (!cart) {
        const answer = await http.send({
          url: new URL("/cart.json", window.location.origin).href,
        });
        cart = fieldsOf(answer.value);
      }
      if (!isCart(cart) || signal.aborted) {
        return;
      }
      const customer = await portal.storeIdentity();
      if (signal.aborted) {
        return;
      }
      session.send("shopify-cart", {
        cart,
        customer: compact({ token: customer?.token }),
        shop: { myshopify_domain: shop },
      });
      if (customer?.email && !current().email) {
        setEmail(customer.email);
      }
    },
    /** Report the visit of this page. Headless stores change pages without loading. */
    start() {
      const { features, identity } = current();
      if (features.sales()) {
        identity.sessionId();
        report();
        void checkCart();
      }
      every(signal, watchTime, () => {
        if (shopPage().isHeadless) {
          report();
        }
      });
    },
  };
};
export type Storefront = ReturnType<typeof createStorefront>;
