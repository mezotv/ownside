import type { Moment } from "./model.js";
import { isRecord, listOf, recordOf } from "./values.js";
import type { LayerRecord, LayerValue } from "./values.js";

/** Actions of the older format and the events that they became. */
const actions = new Map([
  ["add", "add_to_cart"],
  ["checkout", "begin_checkout"],
  ["checkout_option", "checkout_option"],
  ["click", "select_item"],
  ["detail", "view_item"],
  ["purchase", "purchase"],
  ["refund", "refund"],
  ["remove", "remove_from_cart"],
]);
const promotions = new Map([
  ["promoClick", "select_promotion"],
  ["promoView", "view_promotion"],
]);
const events = new Set([
  "add_payment_info",
  "add_shipping_info",
  "add_to_wishlist",
  "view_cart",
  "view_item_list",
  ...actions.values(),
  ...promotions.values(),
]);
const actionFields = new Map([
  ["id", "transaction_id"],
  ["list", "item_list_name"],
  ["revenue", "value"],
]);
const promotionFields = new Map([
  ["id", "promotion_id"],
  ["name", "promotion_name"],
]);

const renamed = (record: LayerRecord, names: ReadonlyMap<string, string>) =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => [names.get(key) ?? key, value])
  );

export interface Ecommerce {
  fields: LayerRecord;
  /** What Google's requests tell about the formats that a container reads. */
  usage: number[];
}
const usages = { ecommerce: 5, olderItems: 6 };

const readSource = (
  { ecommerceMacroData, getEcommerceDataFrom }: LayerRecord,
  moment: Moment
) => {
  if (getEcommerceDataFrom === "dataLayer") {
    return moment.get("eventModel") || moment.get("ecommerce");
  }
  const given = recordOf(ecommerceMacroData);
  return given.ecommerce && !given.items ? given.ecommerce : given;
};

/** Ecommerce data in the format of Google Analytics 4, from either format. */
export const readEcommerce = (
  event: string,
  settings: LayerRecord,
  moment: Moment
): Ecommerce => {
  const source = readSource(settings, moment);
  if (!events.has(event) || !isRecord(source)) {
    return { fields: {}, usage: [] };
  }
  const usage = new Set<number>();
  const fields = new Map<string, LayerValue>();
  const addMissing = (added: LayerRecord) => {
    for (const [key, value] of Object.entries(added)) {
      fields.set(key, fields.get(key) || value);
    }
  };
  const addOlder = (
    items: LayerValue,
    actionField?: LayerValue,
    names: ReadonlyMap<string, string> = new Map()
  ) => {
    usage.add(usages.olderItems);
    if (items) {
      fields.set("items", [
        ...listOf(fields.get("items")),
        ...listOf(items).map((item) => renamed(recordOf(item), names)),
      ]);
    }
    addMissing(renamed(recordOf(actionField), actionFields));
  };
  for (const [key, value] of Object.entries(source)) {
    const parts = recordOf(value);
    usage.add(usages.ecommerce);
    if (key === "currencyCode") {
      addMissing({ currency: value });
    } else if (key === "impressions" && event === "view_item_list") {
      addOlder(value);
    } else if (promotions.get(key) === event) {
      addOlder(parts.promotions, parts.actionField, promotionFields);
    } else if (actions.get(key) === event) {
      addOlder(parts.products, parts.actionField);
    } else if (!actions.has(key)) {
      fields.set(key, value);
    }
  }
  return { fields: Object.fromEntries(fields), usage: [...usage] };
};
