import type { Fields } from "@ownside/core/values";

import { idOf } from "../forms/data.js";
import type { Product } from "./products.js";
import { shownVariant } from "./products.js";

const database = "kl-atlas";
const store = "atlas_wishlist";

const settle = <Result>(request: IDBRequest<Result>) => {
  const { promise, reject, resolve } = Promise.withResolvers<Result>();
  request.addEventListener("success", () => resolve(request.result));
  request.addEventListener("error", () => reject(request.error));
  return promise;
};
const open = async (mode: IDBTransactionMode, makesNew = true) => {
  const request = indexedDB.open(database, 1);
  request.addEventListener("upgradeneeded", () => {
    if (!makesNew) {
      // Without this the browser keeps an empty database.
      request.transaction?.abort();
    } else if (!request.result.objectStoreNames.contains(store)) {
      request.result.createObjectStore(store, { autoIncrement: true });
    }
  });
  const connection = await settle(request);
  return connection.transaction(store, mode).objectStore(store);
};

/** Favorites of a visitor whom Klaviyo does not know stay in this browser. */
export const readShelfItems = async () => {
  try {
    const shelf = await open("readonly", false);
    const items: Fields[] = await settle(shelf.getAll());
    return items;
  } catch {
    return [];
  }
};
export const readShelf = async () => {
  const items = await readShelfItems();
  return items.map(({ id }) => idOf(id)).filter(Boolean);
};

export const putItemOnShelf = async (id: string, item: Fields) => {
  try {
    const shelf = await open("readwrite");
    await settle(shelf.put(item, id));
  } catch {
    // Private windows can refuse a database.
  }
};

/** Forget all favorites. A browser without any gets no database for it. */
export const clearShelf = async () => {
  try {
    const shelf = await open("readwrite", false);
    await settle(shelf.clear());
  } catch {
    // There is no database, or a private window refuses it.
  }
};

export const putOnShelf = async (product: Product) => {
  const variant = shownVariant(product);
  await putItemOnShelf(product.id, {
    id: product.id,
    imageUrl: variant?.data.imageUrl || product.image,
    link: product.link,
    name: product.name,
    variantId: variant?.id,
    variants: product.variants.map(({ currency, id, price, title }) => ({
      currency,
      id,
      price,
      title,
    })),
  });
};

export const takeFromShelf = async (id: string) => {
  try {
    const shelf = await open("readwrite", false);
    await settle(shelf.delete(id));
  } catch {
    // Private windows can refuse a database.
  }
};
