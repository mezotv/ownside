import { isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { pageReferrer, withoutTokens } from "./addresses.js";
import type { Currencies } from "./currency.js";
import { productOf, recordsOf } from "./insider-object.js";
import type { ObjectPart, ObjectReader } from "./insider-object.js";
import type { ShopData } from "./shop.js";
import type { Rules } from "./system-rules.js";
import { isMissing, leadingNumber } from "./text.js";

export type PageType =
  | "cart"
  | "category"
  | "main"
  | "other"
  | "productDetail"
  | "register"
  | "success"
  | "wishlist";
export interface PageFacts {
  cartAmount: Value;
  pageType: PageType;
  products: Fields[];
  referrer: string;
  url: string;
}

const productExtras = [
  "quantity",
  "updateDate",
  "startDate",
  "endDate",
  "variants",
  "parentItemId",
  "brand",
  "color",
  "size",
  "description",
  "sku",
];
const isCategorized = (product: Fields) =>
  Array.isArray(product.category) && product.category.length > 0;

/** A name that is not encoded correctly keeps its percent signs. */
const readable = (name: Value) => {
  if (!isText(name)) {
    return name;
  }
  try {
    decodeURIComponent(name);
    return name;
  } catch {
    return name.replaceAll("%", "%25");
  }
};

/** Find out which page this is. The first rule that matches wins. */
export const pageTypeOf = (rules: Rules): PageType => {
  if (rules("isOnAfterPaymentPage")) {
    return "success";
  }
  if (rules("isOnCartPage")) {
    return "cart";
  }
  if (rules("isOnWishlistPage")) {
    return "wishlist";
  }
  if (rules("isOnProductPage")) {
    return "productDetail";
  }
  if (rules("isOnRegSuccessPage")) {
    return "register";
  }
  if (rules("isOnCategoryPage")) {
    return "category";
  }
  return rules("isOnMainPage") ? "main" : "other";
};

/** Describe the page and its products once, when the tag starts. */
export const readPageFacts = (options: {
  currencies: Currencies;
  data: ObjectReader;
  listsProducts: boolean;
  rules: Rules;
  shop: ShopData;
}): PageFacts => {
  const { currencies, data, rules, shop } = options;
  const pageType = pageTypeOf(rules);
  const facts: PageFacts = {
    cartAmount: shop.cartAmount,
    pageType,
    products: [],
    referrer: pageReferrer(),
    url: withoutTokens(location.href),
  };
  const convert = (price: number) =>
    currencies.convert(
      price,
      String(rules("getCurrency") ?? ""),
      currencies.preferred
    );

  /** An order that the shop did not store before is read from the Insider object. */
  const fromTransaction = (lines: Fields[]) =>
    lines.map((line) => {
      const product = productOf({ product: line.product });
      const sale = leadingNumber(product.unit_sale_price);
      const price = sale > 0 ? sale : leadingNumber(product.unit_price);
      const quantity = leadingNumber(line.quantity);
      const image = product.product_image_url;
      return {
        ...product,
        price: price > 0 ? convert(price) : product.unit_price,
        ...(price > 0 && { notConvertedPrice: price }),
        ...(isText(image) && !isMissing(image) && { img: image }),
        ...(!Number.isNaN(leadingNumber(product.unit_price)) && {
          originalPrice: product.unit_price,
        }),
        ...(Array.isArray(product.taxonomy) &&
          product.taxonomy.length > 0 && { category: product.taxonomy }),
        ...(quantity > 0 && { quantity }),
      };
    });
  const cartProducts = (part: ObjectPart) => {
    const named = recordsOf(data.raw(part, "line_items"));
    const lines = named.length > 0 ? named : recordsOf(data.raw(part, "items"));
    const { paid } = shop;
    const isFallback =
      part === "transaction" &&
      data.isLegacy &&
      !data.isQueue &&
      paid.length === 0;
    let products: Fields[] = paid;
    if (isFallback) {
      products = fromTransaction(lines);
      const total =
        convert(
          Number(data.get(part, "total", 0)) -
            Number(data.get(part, "shipping_cost", 0))
        ) || 0;
      facts.cartAmount = total || facts.cartAmount;
    } else if (paid.length === 0) {
      products = data.isLegacy
        ? lines.map((line) => {
            const product = productOf({ product: line.product });
            return { ...product, price: product.unit_price };
          })
        : lines;
    }
    return products.map((product) => {
      const categories = shop.productCategories.find(
        ({ name }) => name === encodeURIComponent(String(product.name))
      );
      const line = lines.find((item) => productOf(item).id === product.id);
      return {
        ...product,
        ...(!isCategorized(product) &&
          isText(categories?.cat) && { category: categories.cat.split("|") }),
        customAttributes: (line && productOf(line).custom) || {},
        ...(isFallback && { name: readable(product.name) }),
      };
    });
  };
  const listProducts = () => {
    const isWishlist = pageType === "wishlist";
    const listed = options.listsProducts
      ? recordsOf(data.raw("listing", "items"))
      : [];
    return (isWishlist ? shop.wishlist : listed).flatMap((product) =>
      product.custom !== undefined || isWishlist
        ? [
            {
              category: product.cats || product.taxonomy || [],
              customAttributes: product.custom || {},
              id: product.id,
              img: product.product_image_url || product.img,
              name: isWishlist
                ? product.name
                : encodeURIComponent(String(product.name)),
              originalPrice: product.unit_price,
              price: product.unit_sale_price,
              quantity: product.quantity || 0,
              url: product.url,
              ...(isWishlist && {
                notConvertedPrice: product.notConvertedPrice,
              }),
            },
          ]
        : []
    );
  };
  const viewedProduct = () => {
    const product: Fields = { ...rules("getCurrentProduct") };
    return {
      category: product.cats,
      customAttributes: data.get("product", "custom", {}),
      id: product.id,
      img: product.img,
      name: product.name,
      quantity: product.quantity || 0,
      url: product.url,
      ...Object.fromEntries(
        productExtras.flatMap((name) =>
          isMissing(product[name]) ? [] : [[name, product[name]]]
        )
      ),
    };
  };
  if (pageType === "success" || pageType === "cart") {
    facts.products = cartProducts(
      pageType === "cart" ? "basket" : "transaction"
    );
  } else if (pageType === "productDetail") {
    facts.products = [viewedProduct()];
  } else if (pageType === "wishlist" || pageType === "category") {
    facts.products = listProducts();
  }
  return facts;
};
