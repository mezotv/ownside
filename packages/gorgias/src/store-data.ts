import {
  fieldsOf,
  isPresent,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Http } from "./http.js";
import { currentHandle, shopPage } from "./shop-page.js";

type RootWindow = Window & { Shopify?: { routes?: { root?: string } } };

/** Shops in several languages keep their pages below a language folder. */
const rootOf = () => {
  // SAFETY: Every member is optional, so a page without them has the same type.
  const page = window as RootWindow;
  return page.Shopify?.routes?.root ?? "/";
};
/** A subscription that is the only way to buy a product. */
const planOf = (variant: Fields, chosen?: number | null): Fields => {
  if (chosen !== undefined) {
    return chosen === null ? {} : { selling_plan: chosen };
  }
  const plans = listOf(variant.selling_plan_allocations).map(fieldsOf);
  return variant.requires_selling_plan === true && plans.length === 1
    ? { selling_plan: plans[0]?.selling_plan_id }
    : {};
};

const pathOf = (address: string) =>
  new URL(address, window.location.origin).pathname.replace(
    /\.js(?:on)?$/u,
    ""
  );

/** The cart and products of the storefront that this page belongs to. */
export const createStoreData = (
  http: Http,
  onCart: (cart: Fields) => void,
  signal: AbortSignal
) => {
  const products = new Map<string, Promise<Fields | undefined>>();
  let cart: Promise<Fields | undefined> | undefined;
  const read = async (url: string) => {
    const answer = await http.send({ url });
    return answer.ok ? fieldsOf(answer.value) : undefined;
  };
  /** Follow a product to its new page, as long as it is still the same product. */
  const readMoved = async (path: string, id: number) => {
    try {
      const { ok, url } = await fetch(path, { method: "HEAD", signal });
      const target = new URL(url);
      if (
        !ok ||
        target.origin !== window.location.origin ||
        target.pathname === path ||
        !/\/products\/[^/]+\/?$/u.test(target.pathname)
      ) {
        return;
      }
      const found = await read(
        `${target.origin}${target.pathname.replace(/\/$/u, "")}.js`
      );
      return found?.id === id ? found : undefined;
    } catch {
      // A page without an answer has no details.
    }
  };
  /** Shopify answers with the public details of a product at its address plus .js. */
  const product = (address: string, id?: number) => {
    const path = pathOf(address);
    const key = id === undefined ? path : `${path}#${id}`;
    const known = products.get(key);
    if (known) {
      return known;
    }
    const load = async () => {
      const answer = await http.send({
        url: new URL(`${path}.js`, window.location.origin).href,
      });
      if (answer.ok) {
        return fieldsOf(answer.value);
      }
      return answer.status === 404 && id !== undefined
        ? await readMoved(path, id)
        : undefined;
    };
    const found = load();
    products.set(key, found);
    return found;
  };
  const readCart = async () => {
    const { hasCart } = shopPage();
    const found = hasCart ? await read(`${rootOf()}cart.js`) : undefined;
    if (!isText(found?.token)) {
      return;
    }
    onCart(found);
    return found;
  };
  const freshCart = () => {
    cart = readCart();
    return cart;
  };
  /** The cart as the page last reported it. */
  const knownCart = () => cart ?? freshCart();
  return {
    /** Put a product in the cart. Returns the new cart, or the kind of failure. */
    async add(variant: Fields, quantity: number, plan?: number | null) {
      const id = numberOf(variant.id);
      if (id === undefined) {
        return { error: "sold-out" } as const;
      }
      const before = await freshCart();
      const present = listOf(before?.items)
        .map(fieldsOf)
        .find((item) => item.variant_id === id);
      const answer = await http.send({
        body: present
          ? {
              updates: { [id]: (numberOf(present.quantity) ?? 0) + quantity },
            }
          : { items: [{ id, quantity, ...planOf(variant, plan) }] },
        method: "POST",
        retry: false,
        url: `${rootOf()}cart/${present ? "update" : "add"}.js`,
      });
      if (answer.ok) {
        return {};
      }
      return {
        error: [404, 422].includes(answer.status) ? "sold-out" : "failed",
      } as const;
    },
    cart: knownCart,
    /** Products in the cart, with their tags. */
    async cartProducts() {
      const present = await knownCart();
      const items = listOf(present?.items).map(fieldsOf);
      const found = await Promise.all(
        items
          .map(({ url }) => textOf(url))
          .filter(isPresent)
          .map((url) => product(url))
      );
      return found.filter(isPresent);
    },
    async currentProduct() {
      const handle = currentHandle();
      if (handle && shopPage().hasCart) {
        return await product(`${rootOf()}products/${handle}`);
      }
    },
    /** Read the details again the next time. */
    forgetProduct(address: string) {
      const path = pathOf(address);
      for (const key of products.keys()) {
        if (key === path || key.startsWith(`${path}#`)) {
          products.delete(key);
        }
      }
    },
    freshCart,
    get isStorefront() {
      return shopPage().hasCart;
    },
    product,
    /** Public addresses of products, by their number. */
    async productPages(ids: readonly number[]) {
      if (ids.length === 0 || !shopPage().hasCart) {
        return new Map<number, string>();
      }
      const query = new URLSearchParams({
        q: ids.map((id) => `id:${id}`).join(" OR "),
        "resources[type]": "product",
      });
      const found = await read(`${rootOf()}search/suggest.json?${query}`);
      const { results } = fieldsOf(found?.resources);
      const pages = new Map(
        listOf(fieldsOf(results).products)
          .map(fieldsOf)
          .flatMap(({ id, url }) => {
            const page = textOf(url);
            const number = numberOf(id);
            return page && number !== undefined ? [[number, page]] : [];
          })
      );
      // The visitor may ask about these products next.
      for (const [id, page] of pages) {
        void product(page, id);
      }
      return pages;
    },
    root: rootOf,
  };
};
export type StoreData = ReturnType<typeof createStoreData>;
