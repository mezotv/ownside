import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const digits = 10;
const entities = new Map<string, string>(
  Object.entries<string>({
    '"': "&quot;",
    "&": "&amp;",
    "'": "&#39;",
    "<": "&lt;",
    ">": "&gt;",
  })
);
const numeric = (value: Value) => {
  const number = Number(value);
  return Number.isNaN(number) ? 0 : number;
};
const onText = (value: Value, change: (text: string) => string) =>
  isText(value) && value ? change(value) : value;
type Filter = (value: Value, argument: Value) => Value;
const filters = new Map<string, Filter>(
  Object.entries<Filter>({
    capitalize: (value) =>
      onText(
        value,
        (text) => text.slice(0, 1).toUpperCase() + text.slice(1).toLowerCase()
      ),
    default: (value, argument) =>
      value === undefined || value === null || value === false || value === ""
        ? argument
        : value,
    downcase: (value) => onText(value, (text) => text.toLowerCase()),
    escape: (value) =>
      onText(value, (text) =>
        text.replaceAll(/[&<>"']/gu, (char) => entities.get(char) ?? char)
      ),
    minus: (value, argument) =>
      Number((numeric(value) - numeric(argument)).toFixed(digits)),
    plus: (value, argument) =>
      Number((numeric(value) + numeric(argument)).toFixed(digits)),
    round(value, argument) {
      if (Number.isNaN(Number(value))) {
        return value;
      }
      const places = Number(argument);
      const valid = Number.isInteger(places) && places >= 0;
      return Number(value).toFixed(valid ? Math.min(places, digits) : 0);
    },
    upcase: (value) => onText(value, (text) => text.toUpperCase()),
    url_encode: (value) => value && encodeURIComponent(String(value)),
  })
);
const lookUp = (source: Value, path: string[]): Value => {
  let current = source;
  for (const key of path) {
    if (Array.isArray(current)) {
      current = current[Number(key)];
    } else if (isFields(current)) {
      current = current[key];
    } else if (isText(current) || isNumber(current) || isFlag(current)) {
      return;
    }
  }
  return current ?? undefined;
};
/** A number, a quoted text or the path of a property. */
const evaluate = (expression: string, properties: Fields): Value => {
  const text = expression.trim();
  if (Number.isFinite(Number(text))) {
    return Number(text);
  }
  const [quote = ""] = text;
  if (quote === '"' || quote === "'") {
    return text.replaceAll(`\\${quote}`, quote).slice(1, -1);
  }
  const path = text.split(".");
  return (
    lookUp(fieldsOf(properties.custom), path) ?? lookUp(properties, path) ?? ""
  );
};
const placeholder = /\{\{(?<expression>[\s\S]*?)\}\}/gu;
const fill = (text: string, properties: Fields) =>
  text.replaceAll(placeholder, (_, expression: string) => {
    const [path = "", ...steps] = expression.split("|");
    let value = evaluate(path, properties);
    for (const step of steps) {
      const [name = "", argument = ""] = step.split(":");
      const filter = filters.get(name.trim());
      value = filter ? filter(value, evaluate(argument, properties)) : value;
    }
    return String(value);
  });

/** Put the properties of the page into every text of a value. */
export const personalize = (value: Value, properties: Fields): Value => {
  if (isText(value)) {
    return fill(value, properties);
  }
  if (Array.isArray(value)) {
    return value.map((item) => personalize(item, properties));
  }
  return isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          personalize(item, properties),
        ])
      )
    : value;
};

const tagsOf = (value: Value) =>
  isText(value)
    ? value
        .split(",")
        .filter(Boolean)
        .map((entry) => entry.trim())
    : value;
/** The names that texts can use, including the shorter ones for Shopify data. */
export const templateProperties = (custom: Fields, klaviyo?: string) => {
  const base: Fields = { custom, kx: klaviyo ?? null };
  if (!custom.cart && !custom.customer && !custom.product) {
    return base;
  }
  const customer = fieldsOf(custom.customer);
  const cart = fieldsOf(custom.cart);
  const product = fieldsOf(custom.product);
  return {
    ...base,
    accepts_marketing: customer.accepts_marketing,
    cart: { ...cart, value: cart.total_price },
    customer: { ...customer, tags: tagsOf(customer.tags) },
    product: { ...product, tags: tagsOf(product.tags) },
  };
};
