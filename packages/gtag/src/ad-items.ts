import { fieldsOf, isFields, isPresent, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { textOfValue } from "./values.js";

const idOf = (item: Fields) => item.item_id ?? item.id ?? item.item_name;
const vertical = "google_business_vertical";
const details = [
  "id",
  "origin",
  "destination",
  "start_date",
  "end_date",
  "location_id",
] as const;

const escape = (text: string) => text.replaceAll(/[,;=]/gu, String.raw`\$&`);
const isPlain = (value: Value) => isPresent(value) && !isFields(value);

/** Join parameters as name=value;name=value. Records have no text form. */
export const describeData = (fields: Fields) =>
  Object.entries(fields)
    .flatMap(([name, value]) => {
      if (!isPlain(value)) {
        return [];
      }
      const values = Array.isArray(value) ? value : [value];
      const text = values
        .filter((item) => isPlain(item))
        .map((item) => escape(textOfValue(item)))
        .join(",");
      return Array.isArray(value) && text === ""
        ? []
        : [`${escape(name)}=${text}`];
    })
    .join(";");

/** Dynamic remarketing sends one hit for each kind of business. */
export const groupItems = (items: Value): Fields[] => {
  const groups = new Map<string, Fields>();
  for (const item of listOf(items).filter((entry) => isFields(entry))) {
    const kind = item[vertical];
    const name = textOfValue(kind);
    const group = groups.get(name) ?? (kind ? { [vertical]: kind } : {});
    groups.set(name, group);
    const source: Fields = { ...item, id: idOf(item) };
    for (const detail of details) {
      group[detail] = [...listOf(group[detail]), source[detail]];
    }
  }
  return [...groups.values()];
};

/** Products of a purchase: (price*quantity*id*start*end) for each. */
export const describeCart = (items: Value) => {
  const list = listOf(items).map((item) => fieldsOf(item));
  if (list.length === 0) {
    return {};
  }
  const delivery = list
    .map((item) => textOfValue(item.estimated_delivery_date))
    .join(",");
  return {
    iedeld: delivery || undefined,
    item: list
      .map((item) => {
        const parts = [
          item.price,
          item.quantity,
          idOf(item),
          item.start_date,
          item.end_date,
        ];
        return `(${parts.map((part) => textOfValue(part)).join("*")})`;
      })
      .join(""),
  };
};
