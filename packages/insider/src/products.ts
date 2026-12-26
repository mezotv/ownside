import { isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { PageFacts } from "./page-facts.js";
import type { UserAttribute } from "./settings.js";
import type { Site } from "./site.js";
import { leadingNumber } from "./text.js";
import { isRightType, isValidAttribute, readAttribute } from "./user-data.js";

const extras = [
  "description",
  "color",
  "gtin",
  "identifier_exists",
  "brand",
  "size",
  "sku",
  "locale",
  "google_title",
  "gender",
  "groupcode",
  "omnibus_price",
  "product_type",
  "rating",
  "translated_content",
  "stock_count",
  "omnibus_discount",
  "custom_score",
];
const dates = ["updateDate", "startDate", "endDate"];
/** `isNaN` for page data: text is converted first. */
const isNumeric = (value: Value) =>
  value !== undefined && !Number.isNaN(Number(value));
export const decodeName = (name: Value) => {
  try {
    return decodeURIComponent(String(name));
  } catch {
    return String(name);
  }
};

const attributeType = (type: string, value: Value) =>
  type === "image" || (type === "date" && isRightType("date", value))
    ? "string"
    : type;
/** Read the product attributes that the account defines. */
export const productAttributes = (
  attributes: UserAttribute[],
  report: (error: Error) => void
) =>
  Object.fromEntries(
    attributes.flatMap((attribute): [string, Value][] => {
      const value = readAttribute(attribute, report);
      const type = attributeType(attribute.attributeType.toLowerCase(), value);
      return value !== undefined && isValidAttribute(type, value)
        ? [[attribute.attributeName, value]]
        : [];
    })
  );

/** Describe products the way the hit service expects them. */
export const createProducts = (
  { currencies, data, reporter, rules, settings }: Site,
  facts: PageFacts
) => {
  const { preferred } = currencies;
  const describe = (product: Fields): Fields => {
    const currency = String(rules("getCurrency") || preferred);
    const sale = leadingNumber(product.price) || 0;
    const original = leadingNumber(product.originalPrice);
    const hasOriginal =
      Boolean(product.originalPrice) && !Number.isNaN(original);
    return Object.fromEntries([
      ["id", product.id || ""],
      ["category", product.cats || product.category],
      ["imgUrl", product.img],
      [
        "name",
        facts.pageType === "wishlist" ? product.name : decodeName(product.name),
      ],
      ["url", product.url],
      [
        "price",
        Object.fromEntries([
          ["value", sale],
          ["currency", preferred],
          ...(hasOriginal
            ? [
                [
                  "originalValue",
                  currencies.convert(original, currency, preferred),
                ],
              ]
            : []),
        ]),
      ],
      [
        "displayedPrice",
        Object.fromEntries([
          ["value", leadingNumber(product.notConvertedPrice) || sale],
          ["currency", currency],
          ...(hasOriginal ? [["originalValue", original]] : []),
        ]),
      ],
      ["customAttributes", product.customAttributes],
      ["quantity", product.quantity || 1],
      ["size", product.size],
      ["color", product.color],
      ...(isNumber(product.stock) ? [["stock_count", product.stock]] : []),
      ...(settings.predictive.isExcludeVariantEnabled && product.groupcode
        ? [["groupcode", product.groupcode]]
        : []),
    ]);
  };
  return {
    list: () => facts.products.map((product) => describe(product)),
    /** The product page sends everything that is known about the product. */
    viewed(): Fields {
      const current: Fields = { ...rules("getCurrentProduct") };
      const [seen = {}] = facts.products;
      const parent = seen.parentItemId;
      const variants = Array.isArray(seen.variants) ? seen.variants : [];
      return {
        ...describe({
          ...current,
          customAttributes: data.get("product", "custom", {}),
        }),
        productAttributes: productAttributes(
          settings.predictive.customProductAttributes,
          reporter.report
        ),
        ...Object.fromEntries(
          extras.flatMap((name) =>
            current[name] ? [[name, current[name]]] : []
          )
        ),
        ...Object.fromEntries(
          dates.flatMap((name) =>
            isNumeric(seen[name])
              ? [[name, Math.floor(Number(seen[name]) / 1000)]]
              : []
          )
        ),
        ...((isText(parent) || isNumber(parent)) && { parentItemId: parent }),
        ...(variants.length > 0 && { variants }),
        ...(isNumeric(seen.quantity) && { quantity: seen.quantity }),
      };
    },
  };
};
