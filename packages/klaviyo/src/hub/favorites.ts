import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, numberOf, parseFields } from "@ownside/core/values";

import { idOf } from "../forms/data.js";
import type { Product, Variant } from "../recommendations/products.js";
import { readProduct, shownVariant } from "../recommendations/products.js";
import {
  clearShelf,
  putItemOnShelf,
  readShelfItems,
  takeFromShelf,
} from "../recommendations/shelf.js";
import type { HubClient } from "./client.js";
import type { HubReporter } from "./reporter.js";
import type { HubSession } from "./session.js";
import type { HubStore } from "./store.js";

const cacheKey = "customer_hub_identified_wishlist";
const cacheTime = 300_000;

const variantOf = ({ variants }: Product, id: string | undefined) =>
  variants.find((variant) => variant.id === id) ?? variants[0];
const facts = (
  product: Product,
  variant: Variant | undefined,
  place: string
) => ({
  $value: variant?.price,
  "Add to Favorites Source": place,
  "Image URL": product.image,
  Product: product.data,
  "Product ID": product.id,
  "Product Name": product.name,
  "Product URL": product.link,
  Variant: variant?.data,
  "Variant ID": variant?.id,
  "Variant Name": variant?.title,
});

/** The guest's favorites, as the service would answer. */
export const readGuestFavorites = async (): Promise<Value> => ({
  products: await readShelfItems(),
  wishlist: {},
});

/** The products that the visitor marked, as all parts of the hub show them. */
export class FavoriteList {
  /** Tells the rest of the page about a change. */
  onChange: ((product: Product, isFavorite: boolean) => void) | undefined;
  private readonly client: HubClient;
  private readonly reporter: HubReporter;
  private readonly session: HubSession;
  private readonly store: HubStore;

  constructor(parts: {
    client: HubClient;
    reporter: HubReporter;
    session: HubSession;
    store: HubStore;
  }) {
    this.client = parts.client;
    this.reporter = parts.reporter;
    this.session = parts.session;
    this.store = parts.store;
    this.store.readFavorites = () => this.read();
  }

  get query() {
    return this.store.get("favorites");
  }
  get products() {
    return listOf(fieldsOf(this.query.data).products).map(readProduct);
  }
  private get list() {
    return idOf(fieldsOf(fieldsOf(this.query.data).wishlist).id);
  }
  has(id: string) {
    return this.products.some((product) => product.id === id);
  }

  private get cacheName() {
    return `${this.client.account}|${this.session.fingerprint ?? ""}`;
  }

  /** Read the list. The one of a recognized visitor stays in the tab for a while. */
  async read(): Promise<Value> {
    const { client, session } = this;
    if (session.standing === "guest") {
      return readGuestFavorites();
    }
    if (session.standing === "member") {
      return client.mine("favorites");
    }
    const kept = parseFields(readStorage("sessionStorage", cacheKey));
    if (
      kept?.cacheKey === this.cacheName &&
      (numberOf(kept.expiresAt) ?? 0) > Date.now()
    ) {
      return kept.wishlist;
    }
    const wishlist = await client.mine("favorites");
    writeStorage(
      "sessionStorage",
      cacheKey,
      JSON.stringify({
        cacheKey: this.cacheName,
        expiresAt: Date.now() + cacheTime,
        wishlist,
      })
    );
    return wishlist;
  }

  /** Change the list at the service. Recognized visitors have another address. */
  private send(path: string, method: "DELETE" | "POST", body: Fields) {
    const call = { body, method };
    return this.session.token
      ? this.client.askAsMember(`favorites/${path}`, call)
      : this.client.askAsRecognized(
          `favorites/${this.client.account}/identified/${path}`,
          call
        );
  }

  private show(products: Product[]) {
    writeStorage("sessionStorage", cacheKey, null);
    this.query.set({
      ...fieldsOf(this.query.data),
      products: products.map(({ data }) => data),
    });
  }

  /** The first variant stands in for a product without a chosen one. */
  async add(product: Product, variantId: string | undefined, place: string) {
    const before = this.products;
    const { data, id } = product;
    const isGuest = this.session.standing === "guest";
    const marked = readProduct({ ...data, variantId });
    this.show([...before.filter((item) => item.id !== id), marked]);
    this.onChange?.(product, true);
    if (this.reporter.signal.aborted) {
      return;
    }
    try {
      await (isGuest
        ? putItemOnShelf(id, marked.data)
        : this.send("product/add", "POST", {
            product: marked.data,
            product_external_id: id,
            variant_external_id: variantId ?? null,
          }));
      this.reporter.track(
        "Customer Hub Add to Favorites",
        facts(product, variantOf(product, variantId), place)
      );
    } finally {
      await this.query.refresh();
    }
  }

  async remove(
    product: Product,
    place: string,
    variantId = shownVariant(product)?.id
  ) {
    const { list } = this;
    const { id } = product;
    const isGuest = this.session.standing === "guest";
    this.show(this.products.filter((item) => item.id !== id));
    this.onChange?.(product, false);
    if (this.reporter.signal.aborted) {
      return;
    }
    try {
      await (isGuest
        ? takeFromShelf(id)
        : this.send(`${list}/remove-product`, "DELETE", {
            product_external_id: id,
          }));
      this.reporter.track(
        "Customer Hub Remove from Favorites",
        facts(product, variantOf(product, variantId), place)
      );
    } finally {
      await this.query.refresh();
    }
  }

  /** Give the account of the customer what this browser kept for the guest. */
  async keepGuestList() {
    const kept = await readShelfItems();
    const items = kept.map(readProduct);
    if (items.length === 0 || this.session.standing === "guest") {
      return;
    }
    const products = items.map((product) => ({
      product_external_id: product.id,
      variant_external_id: shownVariant(product)?.id ?? null,
    }));
    const call = { body: products, method: "POST" as const };
    await (this.session.token
      ? this.client.askAsMember("favorites/product/add-multiple", call)
      : this.client.askAsRecognized(
          `favorites/${this.client.account}/identified/product/add-multiple`,
          call
        ));
    await clearShelf();
    writeStorage("sessionStorage", cacheKey, null);
    void this.query.refresh();
  }
}
