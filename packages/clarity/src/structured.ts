import { fieldsOf, isFields, isText, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { Dimension, Metric } from "./codes.js";
import type { Tally } from "./tally.js";

/** Read the leading number of a price such as "$1,299.00". */
const parseNumber = (text: string) => {
  const digits = text.replaceAll(/[^0-9.]/gu, "");
  return Number(/^(?:\d+\.?\d*|\.\d+)/u.exec(digits)?.[0] ?? Number.NaN);
};
const toNumber = (value: Value, scale = 1) => {
  if (value === undefined || value === null) {
    return;
  }
  return Math.round(
    (isText(value) ? parseNumber(value) : Number(value)) * scale
  );
};
const label = (value: Value) =>
  isFields(value) ? "[object Object]" : (value && String(value)) || undefined;

const describe = (tally: Tally, type: string, item: Fields) => {
  const kind = type.toLowerCase();
  if (/article|posting|^recipe$/u.test(kind)) {
    tally.label(Dimension.SchemaType, type);
    tally.label(Dimension.Creator, label(item.creator));
    tally.label(Dimension.Headline, label(item.headline));
  } else if (kind === "product") {
    tally.label(Dimension.SchemaType, type);
    tally.label(Dimension.ProductName, label(item.name));
    tally.label(Dimension.ProductSku, label(item.sku));
    tally.label(Dimension.ProductBrand, label(fieldsOf(item.brand).name));
  } else if (kind === "aggregaterating") {
    if (item.ratingValue) {
      tally.max(Metric.RatingValue, toNumber(item.ratingValue, 100));
      tally.max(Metric.BestRating, toNumber(item.bestRating));
      tally.max(Metric.WorstRating, toNumber(item.worstRating));
    }
    tally.max(Metric.RatingCount, toNumber(item.ratingCount));
    tally.max(Metric.ReviewCount, toNumber(item.reviewCount));
  } else if (kind === "offer") {
    tally.label(Dimension.Availability, label(item.availability));
    tally.label(Dimension.Condition, label(item.itemCondition));
    tally.label(Dimension.Currency, label(item.priceCurrency));
    tally.label(Dimension.ProductSku, label(item.sku));
    tally.max(Metric.Price, toNumber(item.price));
  } else if (kind === "brand") {
    tally.label(Dimension.ProductBrand, label(item.name));
  }
};

const walk = (tally: Tally, value: Value) => {
  if (Array.isArray(value)) {
    for (const item of value) {
      walk(tally, item);
    }
  } else if (isFields(value)) {
    for (const [name, item] of Object.entries(value)) {
      if (name === "@type" && isText(item)) {
        describe(tally, item, value);
      }
      walk(tally, item);
    }
  }
};

/** Summarize product, offer, rating and article data from a JSON-LD script. */
export const readStructuredData = (tally: Tally, text: string) =>
  walk(tally, parseValue(text.replaceAll(/[\r\n]+/gu, "")));

const metaNames = new Map<string, number>([
  ["generator", Dimension.Generator],
  ["og:title", Dimension.PageTitle],
  ["og:type", Dimension.PageType],
]);
export const readMeta = (
  tally: Tally,
  attributes: Readonly<Record<string, string | undefined>>
) => {
  const dimension = metaNames.get(attributes.property ?? attributes.name ?? "");
  if (dimension !== undefined) {
    tally.label(dimension, attributes.content);
  }
};
