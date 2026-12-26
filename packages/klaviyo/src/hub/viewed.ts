import { readStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isNumber,
  isText,
  listOf,
  parseValue,
  textOf,
} from "@ownside/core/values";

import { idOf } from "../forms/data.js";
import { withoutExcluded } from "./excluded.js";
import { readShop } from "./page.js";
import type { HubSettings } from "./settings.js";
import type { HubStore } from "./store.js";

const amountOf = (value: Value) => {
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- An empty text is no amount.
  const amount = isText(value) ? Number.parseFloat(value) : value;
  return isNumber(amount) && !Number.isNaN(amount) ? amount : undefined;
};

const readItem = (item: Fields): Fields | undefined => {
  const id = idOf(item.ItemId).trim();
  const name = textOf(item.Title)?.trim();
  const imageUrl = textOf(item.ImageUrl)?.trim();
  const link = textOf(item.Url)?.trim();
  if (
    !id ||
    !name ||
    !imageUrl ||
    !link ||
    name.toLowerCase() === "test product"
  ) {
    return;
  }
  const more = fieldsOf(item.Metadata);
  const price =
    amountOf(more.Value) ??
    amountOf(item.Value) ??
    (isNumber(more.Price) ? more.Price : 0);
  return {
    category: textOf(listOf(item.Categories)[0]),
    id,
    imageUrl,
    link,
    name,
    variants: [
      {
        color: null,
        currency: readShop().currency ?? "USD",
        id,
        imageUrl,
        price,
        priceString: textOf(more.Price) ?? textOf(item.Price),
        title: null,
      },
    ],
  };
};

/** The products that this browser remembers. */
const readOwn = () => {
  const items = new Map<string, Fields>();
  for (const entry of listOf(
    parseValue(readStorage("localStorage", "__kla_viewed"))
  )) {
    const item = readItem(fieldsOf(listOf(entry)[0]));
    if (item && !items.has(idOf(item.id))) {
      items.set(idOf(item.id), item);
    }
  }
  return [...items.values()];
};

const hasPrice = (product: Fields) =>
  listOf(product.variants)
    .map(fieldsOf)
    .some(({ price, priceString }) => Number(price) > 0 || priceString);

/** The products that the visitor looked at, from the service or from this browser. */
export const viewedProducts = (store: HubStore, settings: HubSettings) => {
  const own = readOwn();
  const known = listOf(fieldsOf(store.get("recentlyViewed").data).products).map(
    fieldsOf
  );
  const products =
    known.length === 0
      ? own
      : known.map((product) => {
          const twin = own.find(({ id }) => id === idOf(product.id));
          return twin && !hasPrice(product) && hasPrice(twin)
            ? { ...product, variants: twin.variants }
            : product;
        });
  return withoutExcluded(settings, products);
};
