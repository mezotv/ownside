import {
  fieldsOf,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { App } from "./app.js";
import type { Campaign, Trigger } from "./campaign-model.js";
import { isMobile } from "./features.js";
import { createHours } from "./hours.js";
import { sessionKeys } from "./storage.js";
import type { StoreData } from "./store-data.js";

const customerTriggers = new Set([
  "amount_spent",
  "country_code",
  "customer_tags",
  "ordered_products",
  "orders_count",
]);
const cartTriggers = new Set(["cart_value", "product_tags"]);
const productTriggers = new Set([
  "current_product_tags",
  "out_of_stock_product_pages",
]);

export const needsCart = ({ triggers }: Campaign) =>
  triggers.some(({ type }) => cartTriggers.has(type));
export const needsProduct = ({ triggers }: Campaign) =>
  triggers.some(({ type }) => productTriggers.has(type));
export const onExit = ({ triggers }: Campaign) =>
  triggers.some(({ type }) => type === "exit_intent");

const firstOf = (value: Value) => {
  const first = Array.isArray(value) ? value[0] : value;
  return textOf(first) ?? numberOf(first)?.toString() ?? "";
};
const compare = (operator: string, actual: number, wanted: number) => {
  switch (operator) {
    case "gt": {
      return actual > wanted;
    }
    case "lt": {
      return actual < wanted;
    }
    case "eq": {
      return actual === wanted;
    }
    default: {
      return false;
    }
  }
};

const sameAddress = (wanted: string, address: string) => {
  if (wanted === address) {
    return true;
  }
  const whole = wanted.startsWith("/")
    ? new URL(address).origin + wanted
    : wanted;
  return URL.canParse(whole) && new URL(whole).href === new URL(address).href;
};
export const matchesAddress = ({ operator, value }: Trigger, href: string) => {
  const matches = (given: string) => {
    let address = href;
    let wanted = given;
    try {
      address = decodeURI(href);
      wanted = decodeURI(given);
    } catch {
      return false;
    }
    switch (operator) {
      case "eq": {
        return sameAddress(wanted, address);
      }
      case "neq": {
        return !sameAddress(wanted, address);
      }
      case "contains": {
        return address.includes(wanted);
      }
      case "notContains": {
        return !address.includes(wanted);
      }
      case "startsWith": {
        return address.startsWith(wanted);
      }
      case "endsWith": {
        return address.endsWith(wanted);
      }
      default: {
        return false;
      }
    }
  };
  const values = (Array.isArray(value) ? value : [value]).map(String);
  const negative = operator === "neq" || operator === "notContains";
  return values.length > 1 && !negative
    ? values.some(matches)
    : values.every(matches);
};

const clean = (text: string) => text.trim().toLowerCase();
const tagsOf = (product: Fields) =>
  listOf(product.tags).map((tag) => clean(textOf(tag) ?? ""));
/** Compare a comma-separated list with the tags of one or more products. */
export const matchesTags = (
  { operator, value }: Trigger,
  products: readonly Fields[]
) => {
  const wanted = firstOf(value).split(",").map(clean);
  if (products.length === 0) {
    return false;
  }
  if (operator === "notContains") {
    const all = new Set(products.flatMap(tagsOf));
    return wanted.every((tag) => !all.has(tag));
  }
  return products.some((product) => {
    const tags = tagsOf(product);
    if (operator === "eq") {
      return wanted.every((tag) => tags.includes(tag));
    }
    return operator === "contains" && wanted.some((tag) => tags.includes(tag));
  });
};

const duringHours = (operator: string, open: boolean) => {
  if (operator === "during") {
    return open;
  }
  return operator === "outside" ? !open : operator === "anytime";
};

const onSchedule = (app: App, schedule: Fields) => {
  switch (textOf(schedule.schedule_rule)) {
    case "during": {
      return app.availability.online;
    }
    case "outside": {
      return !app.availability.online;
    }
    case "custom": {
      return createHours({
        businessHours: listOf(schedule.custom_schedule)
          .map(fieldsOf)
          .map(({ days, from_time: fromTime, to_time: toTime }) => ({
            days,
            fromTime,
            toTime,
          })),
        timezone: app.availability.hours.zone,
      }).isOpen();
    }
    default: {
      return true;
    }
  }
};

/** Decide whether the page and the visitor meet every condition of a campaign. */
export const createRules = (app: App, store: StoreData) => {
  const { availability, identity, storage } = app;
  const quick = (trigger: Trigger): boolean | undefined => {
    const { operator, type, value } = trigger;
    switch (type) {
      case "business_hours": {
        return duringHours(operator, availability.hours.isOpen());
      }
      case "current_url": {
        return matchesAddress(trigger, window.location.href);
      }
      case "device_type": {
        if (operator === "desktop" || operator === "mobile") {
          return isMobile() === (operator === "mobile");
        }
        return true;
      }
      case "manual": {
        return false;
      }
      case "session_time": {
        return (
          operator === "gt" &&
          identity.visitTime() / 1000 > Number(firstOf(value))
        );
      }
      case "visit_count": {
        return compare(
          operator,
          identity.visits,
          Math.trunc(Number(firstOf(value)))
        );
      }
      default: {
        return undefined;
      }
    }
  };
  const slow = async ({ operator, type, value }: Trigger, landed: number) => {
    const trigger = { operator, type, value };
    switch (type) {
      case "cart_value": {
        const cart = await store.cart();
        const total = (numberOf(cart?.total_price) ?? 0) / 100;
        return (
          cart !== undefined && compare(operator, total, Number(firstOf(value)))
        );
      }
      case "current_product_tags": {
        const product = await store.currentProduct();
        return product !== undefined && matchesTags(trigger, [product]);
      }
      case "out_of_stock_product_pages": {
        const product = await store.currentProduct();
        return operator === "eq" && product?.available === false;
      }
      case "product_tags": {
        return matchesTags(trigger, await store.cartProducts());
      }
      case "time_spent_on_page": {
        const spent = Math.ceil((Date.now() - landed) / 1000);
        return operator === "gt" && spent >= Number(firstOf(value));
      }
      default: {
        return quick(trigger) ?? true;
      }
    }
  };
  return async ({ id, schedule, triggers }: Campaign, landed: number) => {
    if (schedule && !onSchedule(app, schedule)) {
      return false;
    }
    if (triggers.some(({ type }) => customerTriggers.has(type))) {
      // Only the store knows its customers. Convert leaves its verdict here.
      const verdicts = parseFields(storage.session.get(sessionKeys.evaluation));
      if (verdicts?.[id] !== true) {
        return false;
      }
    }
    if (triggers.some((trigger) => quick(trigger) === false)) {
      return false;
    }
    const results = await Promise.all(
      triggers.map((trigger) => slow(trigger, landed))
    );
    return results.every(Boolean);
  };
};
export type Rules = ReturnType<typeof createRules>;
