import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { InsiderEvent } from "./events-api.js";
import type { InsiderObject } from "./insider-object.js";
import { recordsOf } from "./insider-object.js";
import { hasFields } from "./text.js";
import type { InsiderUser } from "./user-data.js";

/** A product as the Insider Web SDK describes it. */
export interface QueueProduct extends Fields {
  color?: string;
  currency?: string;
  custom?: Fields;
  groupcode?: string;
  id: string;
  name: string;
  product_image_url?: string;
  quantity?: number;
  size?: string;
  stock?: number;
  /** The category path, from general to specific. */
  taxonomy?: string[];
  /** The price without a discount. */
  unit_price: number;
  unit_sale_price: number;
  url?: string;
}
interface CustomPart extends Fields {
  custom?: Fields;
}
interface CartValue extends Fields, CustomPart {
  items: QueueProduct[];
  shipping_cost?: number;
  /** The price of everything, with shipping and taxes. */
  total: number;
}
/** One command for `window.InsiderQueue`. */
export type InsiderCommand =
  | { type: "init" }
  | { type: "add_to_cart" | "remove_from_cart"; value: QueueProduct }
  | { type: "cart"; value: CartValue }
  | { type: "category"; value: CustomPart & { breadcrumb: string[] } }
  | { type: "checkout" | "home"; value?: CustomPart }
  | { type: "currency" | "language" | "page_type"; value: string }
  | { type: "custom_event"; value: QueueEvent | QueueEvent[] }
  | { type: "other"; value?: CustomPart & { name?: string } }
  | { type: "product"; value: QueueProduct }
  | { type: "purchase"; value: CartValue & { order_id: string } }
  | {
      type: "set_custom_identifier" | "set_identifier";
      value: Record<string, string>;
    }
  | { type: "user"; value: InsiderUser };
export interface QueueEvent extends Fields {
  event_name: string;
  event_parameters?: Fields;
}

export type QueueLevel = "ERROR" | "WARNING";
export interface QueueActions {
  /** The visitor added a product to the cart or removed one. */
  changeCart: (product: Fields, isAdded: boolean) => void;
  /** Report the page. It tells whether the page described the cart since the last time. */
  init: (hasCart: boolean) => void;
  report: (message: string, level: QueueLevel) => void;
  track: (events: InsiderEvent[]) => void;
}

const longestText = 50_000;
const aliases = new Map([
  ["addToCart", "add_to_cart"],
  ["customEvent", "custom_event"],
  ["pageType", "page_type"],
  ["removeFromCart", "remove_from_cart"],
  ["setCustomIdentifier", "set_custom_identifier"],
  ["setIdentifier", "set_identifier"],
]);
const texts = new Set([
  "birthday",
  "city",
  "country",
  "email",
  "email_md5",
  "email_sha256",
  "gender",
  "language",
  "name",
  "phone_number",
  "surname",
  "username",
  "uuid",
]);
const flags = new Set([
  "email_optin",
  "email_pixel_tracking_optin",
  "gdpr_optin",
  "has_transacted",
  "returning",
  "sms_optin",
  "whatsapp_optin",
]);

const nameOf = (type: string) => aliases.get(type) ?? type;
/** Commands that tell what the visitor did. The others describe the page. */
const reports = new Set(["add_to_cart", "custom_event", "remove_from_cart"]);
/** Drop what happened while consent was denied. The page's description stays. */
export const skipReports = (commands: readonly Value[]) => {
  for (const command of commands) {
    if (
      isFields(command) &&
      isText(command.type) &&
      reports.has(nameOf(command.type))
    ) {
      command.processed = true;
    }
  }
};
const isTooLong = (value: Value): boolean => {
  if (isText(value)) {
    return value.length > longestText;
  }
  return Array.isArray(value)
    ? value.some((item) => isTooLong(item))
    : isFields(value) && Object.values(value).some((item) => isTooLong(item));
};

/** Collect the data that a page pushes into `window.InsiderQueue`. */
export const createQueue = (actions: QueueActions) => {
  let collected: InsiderObject = {};
  let hasCart = false;
  const missing = (name: string) =>
    actions.report(`expected key missing for: ${name}`, "WARNING");
  const setPage = (type: string, value: Fields, other: InsiderObject = {}) => {
    // The visitor and the cart outlive the page. Everything else describes it.
    collected = {
      ...(collected.user && { user: collected.user }),
      ...(collected.basket && { basket: collected.basket }),
      ...other,
      page: {
        type,
        ...(isText(value.name) && { name: value.name }),
        ...(hasFields(value.custom) && { custom: value.custom }),
        ...(Array.isArray(value.breadcrumb) && {
          breadcrumb: value.breadcrumb,
        }),
      },
    };
  };
  /** Drop values of the wrong type. One mistake must not lose the profile. */
  const userOf = (value: Fields) =>
    Object.fromEntries(
      Object.entries(value).filter(([name, item]) => {
        const isWrong =
          (texts.has(name) && !isText(item)) ||
          (flags.has(name) && item !== true && item !== false) ||
          (name === "age" && !isNumber(item)) ||
          (isText(item) && item.length > longestText);
        if (isWrong) {
          actions.report(`unexpected value for: user.${name}`, "WARNING");
        }
        return !isWrong;
      })
    );
  const cartOf = (value: Fields, part: string) => {
    for (const name of ["items", "total"]) {
      if (value[name] === undefined) {
        missing(`${part}.${name}`);
      }
    }
    return {
      shipping_cost: isNumber(value.shipping_cost) ? value.shipping_cost : 0,
      total: value.total,
    };
  };
  const identify = (value: Fields, isCustom: boolean) => {
    const user = collected.user ?? {};
    collected = {
      ...collected,
      user: isCustom
        ? {
            ...user,
            custom_identifiers: {
              ...fieldsOf(user.custom_identifiers),
              ...value,
            },
          }
        : { ...user, ...userOf(value) },
    };
  };
  const track = (value: Value) => {
    const events = recordsOf(Array.isArray(value) ? value : [value]);
    const named = events.flatMap(
      ({ event_name: name, event_parameters: parameters }): InsiderEvent[] => {
        if (!isText(name) || name === "") {
          missing("custom_event.event_name");
          return [];
        }
        if (isTooLong(parameters)) {
          actions.report(`too long value for: ${name}`, "WARNING");
          return [];
        }
        return [
          {
            event_name: name,
            ...(isFields(parameters) && { event_params: parameters }),
          },
        ];
      }
    );
    if (named.length > 0) {
      actions.track(named);
    }
  };

  const wrong = (expected: string) => actions.report(expected, "WARNING");
  const currencyOf = () => {
    const currency = collected.basket?.currency;
    return currency ? { currency } : {};
  };
  const changeCart = (isAdded: boolean) => (value: Value) => {
    const product = fieldsOf(value);
    if (product.id) {
      actions.changeCart(product, isAdded);
    } else {
      missing(`${isAdded ? "add_to_cart" : "remove_from_cart"}.id`);
    }
  };
  const handlers = new Map<string, (value: Value) => void>([
    ["add_to_cart", changeCart(true)],
    [
      "cart",
      (value) => {
        const fields = fieldsOf(value);
        const basket: Fields = {
          ...currencyOf(),
          ...cartOf(fields, "cart"),
          line_items: listOf(fields.items),
        };
        hasCart = Array.isArray(fields.items);
        setPage("Basket", fields, { basket });
      },
    ],
    [
      "category",
      (value) => {
        const fields = fieldsOf(value);
        if (!Array.isArray(fields.breadcrumb)) {
          missing("category.breadcrumb");
        }
        setPage("Category", fields, {
          listing: { items: listOf(fields.items ?? fields.products) },
        });
      },
    ],
    ["checkout", (value) => setPage("Checkout", fieldsOf(value))],
    [
      "currency",
      (value) => {
        if (isText(value)) {
          collected = {
            ...collected,
            basket: { ...collected.basket, currency: value },
          };
        } else {
          wrong("expected `string` for: currency");
        }
      },
    ],
    ["custom_event", track],
    ["home", (value) => setPage("Home", fieldsOf(value))],
    [
      "init",
      () => {
        const isDescribed = hasCart;
        hasCart = false;
        actions.init(isDescribed);
      },
    ],
    [
      "language",
      (value) => {
        if (isText(value)) {
          identify({ language: value }, false);
        } else {
          wrong("expected `string` for: language");
        }
      },
    ],
    ["other", (value) => setPage("Other", fieldsOf(value))],
    ["page_type", (value) => setPage(isText(value) ? value : "Other", {})],
    [
      "product",
      (value) => {
        const product = fieldsOf(value);
        if (!product.id) {
          missing("product.id");
        }
        setPage("Product", {}, { product });
      },
    ],
    [
      "purchase",
      (value) => {
        const fields = fieldsOf(value);
        const order = fields.order_id;
        if (!order) {
          missing("purchase.order_id");
        }
        hasCart = Array.isArray(fields.items);
        // The order empties the cart.
        setPage("Confirmation", fields, {
          basket: currencyOf(),
          transaction: {
            ...currencyOf(),
            ...cartOf(fields, "purchase"),
            items: listOf(fields.items),
            order_id: isNumber(order) ? String(order) : order,
          },
        });
      },
    ],
    ["remove_from_cart", changeCart(false)],
    ["set_custom_identifier", (value) => identify(fieldsOf(value), true)],
    ["set_identifier", (value) => identify(fieldsOf(value), false)],
    [
      "user",
      (value) => {
        if (hasFields(value)) {
          // Every push describes the visitor again, for example after a logout.
          collected = { ...collected, user: userOf(value) };
        } else {
          wrong("expected a non-empty object for: user");
        }
      },
    ],
  ]);
  return {
    get object(): InsiderObject {
      return collected;
    },
    push(command: Value) {
      if (!isFields(command) || !isText(command.type)) {
        actions.report("no rule found for: command", "ERROR");
        return;
      }
      if (command.processed) {
        return;
      }
      command.processed = true;
      const handle = handlers.get(nameOf(command.type));
      if (handle) {
        handle(command.value);
      } else {
        actions.report("There is no action for this type.", "ERROR");
      }
    },
  };
};
export type Queue = ReturnType<typeof createQueue>;
