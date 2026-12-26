import { isFields } from "./fields.js";
import type { UetFields, UetValue } from "./types.js";

/** Copies of the Google Tag Manager templates' event formats. */
type Draft = Map<string, UetValue>;

const move = (draft: Draft, from: string, to: string) => {
  if (draft.has(from)) {
    draft.set(to, draft.get(from));
    draft.delete(from);
  }
};
const objects = (value: UetValue): UetFields[] =>
  Array.isArray(value) ? value.filter(isFields) : [];
const records = (value: UetValue) => (isFields(value) ? value : undefined);

const products = (
  draft: Draft,
  list: UetValue,
  identify: (product: UetFields) => UetValue
) => {
  const ids: UetValue[] = [];
  const items = objects(list).map((product) => {
    const item = new Map<string, UetValue>();
    const id = identify(product);
    if (id !== undefined) {
      item.set("id", id);
      ids.push(id);
    }
    for (const name of ["price", "quantity"]) {
      if (Object.hasOwn(product, name)) {
        item.set(name, product[name]);
      }
    }
    return Object.fromEntries(item);
  });
  draft.set("ecomm_prodid", ids);
  draft.set("items", items);
};

const universalSnippet = (draft: Draft) => {
  move(draft, "transactionId", "transaction_id");
  move(draft, "transactionTotal", "ecomm_totalvalue");
  if (draft.has("ecomm_totalvalue")) {
    draft.set("ecomm_pagetype", "purchase");
    products(draft, draft.get("transactionProducts"), ({ sku }) => sku);
    draft.delete("transactionProducts");
  }
};

const actions = [
  ["purchase", "purchase"],
  ["add", "cart"],
  ["click", "product"],
  ["detail", "product"],
] as const;
const enhancedCommerce = (draft: Draft) => {
  const outer = records(draft.get("ecommerce"));
  if (!outer) {
    return;
  }
  draft.delete("ecommerce");
  const layer = records(outer.ecommerce) ?? outer;
  const match = actions.find(([name]) => records(layer[name]));
  const listed = Array.isArray(layer.impressions);
  const action: UetFields | undefined = match
    ? records(layer[match[0]])
    : records({ products: layer.impressions });
  if (!action || !(match || listed)) {
    return;
  }
  draft.set("ecomm_pagetype", match?.[1] ?? "other");
  if (Object.hasOwn(layer, "currencyCode")) {
    draft.set("currency", layer.currencyCode);
  }
  const summary = records(action.actionField);
  if (summary && Object.hasOwn(summary, "id")) {
    draft.set("transaction_id", summary.id);
  }
  if (summary && Object.hasOwn(summary, "revenue")) {
    draft.set("ecomm_totalvalue", summary.revenue);
  }
  if (Array.isArray(action.products)) {
    products(draft, action.products, ({ id }) => id);
  }
};

const pages = new Map([
  ["purchase", "purchase"],
  ["add_to_cart", "cart"],
  ["view_item_list", "category"],
  ["view_item", "product"],
  ["select_item", "product"],
]);
const analyticsFour = (draft: Draft) => {
  move(draft, "value", "event_value");
  const page = pages.get(String(draft.get("event_action")));
  if (page) {
    draft.set("ecomm_pagetype", page);
  }
  if (draft.has("ecomm_pagetype") && draft.has("event_value")) {
    draft.set("ecomm_totalvalue", draft.get("event_value"));
  }
  if (Array.isArray(draft.get("items"))) {
    products(
      draft,
      draft.get("items"),
      ({ id, item_id: item }) => item || id || undefined
    );
  }
};

export const googleFields = (input: UetFields): UetFields => {
  const draft: Draft = new Map(Object.entries(input));
  if (draft.get("event_value") === "") {
    draft.delete("event_value");
  }
  switch (draft.get("gtm_tag_source")) {
    case "ua_s": {
      universalSnippet(draft);
      break;
    }
    case "ua_e": {
      enhancedCommerce(draft);
      break;
    }
    case "ga4": {
      analyticsFour(draft);
      break;
    }
    default: {
      break;
    }
  }
  return Object.fromEntries(draft);
};
