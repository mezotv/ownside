import { isFields, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isEmptyValue, isValidId, keyOf } from "./catalog.js";
import type { Catalog, CatalogOptions, Entry } from "./catalog.js";

export interface UpdateOptions extends CatalogOptions {
  /** How many percent of the calls to send, from 0 to 100. Defaults to 100. */
  sample_rate?: number;
}
/** What changed about a product. The names are those of Insider's catalog. */
export interface ProductPatch {
  category?: string[];
  currency?: string;
  image_url?: string;
  in_stock?: boolean;
  item_id: number | string;
  /** For example "en_US". */
  locale: string;
  name?: string;
  omnibus_price?: number;
  original_price?: number;
  price?: number;
  product_attributes?: Fields;
  stock_count?: number;
  url?: string;
}
/** An article or another item that is not a product. */
export interface ContentItem extends Fields {
  id: number | string;
}

const productFields = [
  "item_id",
  "locale",
  "currency",
  "name",
  "url",
  "image_url",
  "category",
  "price",
  "original_price",
  "omnibus_price",
  "in_stock",
  "stock_count",
  "product_attributes",
];
const identity = new Set(["item_id", "locale", "currency"]);
const prices = ["price", "original_price", "omnibus_price"];

const isKept = (value: Value, limit: number) =>
  !isEmptyValue(value) &&
  !(isNumber(value) && !Number.isFinite(value)) &&
  !(isText(value) && value.length > limit);
const keep = (item: Fields, names: string[], limit: number) =>
  names.flatMap((name): [string, Value][] =>
    isKept(item[name], limit) ? [[name, item[name]]] : []
  );

const patchOf = (item: ProductPatch): Entry[] => {
  if (!item || !isValidId(item.item_id) || !isKept(item.locale, 512)) {
    return [];
  }
  const { product_attributes: attributes, ...facts } = item;
  const kept = keep(
    {
      ...facts,
      ...(isFields(attributes) && {
        product_attributes: Object.fromEntries(
          keep(attributes, Object.keys(attributes), 512)
        ),
      }),
    },
    productFields,
    512
  );
  const names = new Set(kept.map(([name]) => name));
  const hasChange = kept.some(([name]) => !identity.has(name));
  // A price means nothing without its currency.
  const lacksCurrency =
    !names.has("currency") && prices.some((name) => names.has(name));
  if (!hasChange || lacksCurrency) {
    return [];
  }
  return [
    {
      item: Object.fromEntries(kept),
      key: keyOf([
        item.item_id,
        item.locale,
        item.currency,
        JSON.stringify(kept),
      ]),
    },
  ];
};
const contentOf = (item: ContentItem): Entry[] => {
  if (!item || !isValidId(item.id)) {
    return [];
  }
  const others = Object.keys(item).filter((name) => name !== "id");
  const kept = keep(item, ["id", ...others], 1024).slice(0, 50);
  return kept.length > 1
    ? [
        {
          item: Object.fromEntries(kept),
          key: keyOf([item.id, JSON.stringify(kept)]),
        },
      ]
    : [];
};

const rateOf = (options?: UpdateOptions) => {
  const rate = options?.sample_rate;
  return isNumber(rate) && rate >= 0 && rate <= 100 ? rate : 100;
};

/**
 * Send changes of products and contents. Both of Insider's files that we could read
 * leave this part out and only name its limits, so nothing here was compared.
 */
export const createCatalogUpdates = ({ submit, warn }: Catalog) => {
  const send = <Item>(
    items: Item[],
    options: UpdateOptions | undefined,
    hit: {
      event: string;
      itemsPerHit: number;
      listKey: string;
      read: (item: Item) => Entry[];
      storageName: string;
    }
  ) => {
    const { event, itemsPerHit, listKey, read, storageName } = hit;
    if (!Array.isArray(items)) {
      warn("expects an array of items.", event);
      return false;
    }
    const entries = items.flatMap((item) => {
      const found = read(item);
      if (found.length === 0) {
        warn("dropped an invalid item.", event);
      }
      return found;
    });
    const sampleRate = rateOf(options);
    return (
      Math.random() * 100 < sampleRate &&
      submit({
        entries,
        event,
        itemsPerHit,
        listKey,
        location: options?.location || "unknown",
        sampleRate,
        storageName,
      })
    );
  };
  return {
    patch: (items: ProductPatch[], options?: UpdateOptions) =>
      send(items, options, {
        event: "product_patch",
        itemsPerHit: 50,
        listKey: "products",
        read: patchOf,
        storageName: "ins-product-patch-sent",
      }),
    upsert: (items: ContentItem[], options?: UpdateOptions) =>
      send(items, options, {
        event: "content_upsert",
        itemsPerHit: 5,
        listKey: "items",
        read: contentOf,
        storageName: "ins-content-upsert-sent",
      }),
  };
};
