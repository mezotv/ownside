import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import { camelize, idOf } from "../forms/data.js";
import { readShop } from "../hub/page.js";

export interface Variant {
  currency: string | undefined;
  data: Fields;
  id: string;
  isAvailable: boolean;
  price: Value;
  title: string;
}
export interface Product {
  /** The product as Klaviyo describes it. Reports carry it whole. */
  data: Fields;
  id: string;
  image: string | undefined;
  link: string | undefined;
  name: string;
  variantId: string;
  variants: Variant[];
}

const readVariant = (value: Value): Variant => {
  const data = fieldsOf(value);
  return {
    currency: textOf(data.currency) || undefined,
    data,
    id: idOf(data.id),
    isAvailable: data.availableForSale !== false,
    price: data.price,
    title: textOf(data.title) ?? "",
  };
};
export const readProduct = (value: Value): Product => {
  const data = fieldsOf(value);
  return {
    data,
    id: idOf(data.id),
    image: textOf(data.imageUrl) || undefined,
    link: textOf(data.link),
    name: textOf(data.name) ?? "",
    variantId: idOf(data.variantId),
    variants: listOf(data.variants).map(readVariant),
  };
};

/** Some IDs come as an address, such as "gid://shopify/ProductVariant/1". */
const shortId = (id: string) => id.split("/").at(-1);

/** The variant that a card shows. */
export const shownVariant = ({ variantId, variants }: Product) =>
  (variantId
    ? (variants.find(({ id }) => id === variantId) ??
      variants.find(({ id }) => shortId(id) === shortId(variantId)))
    : undefined) ??
  variants.find(({ isAvailable }) => isAvailable) ??
  variants[0];

const isCode = (part: Intl.NumberFormatPart, currency: string) =>
  part.type === "currency" &&
  part.value.toUpperCase() === currency.toUpperCase();

export const formatPrice = ({ currency: own, price }: Variant) => {
  const { currency: active, locale } = readShop();
  const currency = own ?? active;
  const plain = String(price);
  if (!currency) {
    return plain;
  }
  const format = (display: "narrowSymbol" | "symbol") =>
    new Intl.NumberFormat(locale, {
      currency,
      currencyDisplay: display,
      style: "currency",
    }).formatToParts(Number(price));
  try {
    const parts = format("symbol");
    // A sign such as "$" reads better than a code.
    const shown = parts.some((part) => isCode(part, currency))
      ? format("narrowSymbol")
      : parts;
    return shown.map(({ value }) => value).join("");
  } catch {
    return plain;
  }
};

/** The products of a Shopify store itself, for the theme editor. */
export const readShopProducts = (reply: Value, root: string) => {
  const currency = readShop().currency ?? "USD";
  return listOf(fieldsOf(camelize(reply)).products)
    .map(fieldsOf)
    .map((item) =>
      readProduct({
        id: idOf(item.id),
        imageUrl: fieldsOf(listOf(item.images)[0]).src,
        link: `${root}products/${textOf(item.handle) ?? ""}`,
        name: item.title,
        variants: listOf(item.variants)
          .map(fieldsOf)
          .map((variant) => ({
            availableForSale: variant.available,
            currency,
            id: idOf(variant.id),
            price: Number(variant.price),
            title: variant.title,
          })),
      })
    );
};
