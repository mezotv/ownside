import { isFields, isPresent, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { textOfValue } from "./values.js";

const shortNames = new Map([
  ["item_id", "id"],
  ["item_name", "nm"],
  ["item_brand", "br"],
  ["item_category", "ca"],
  ["item_category2", "c2"],
  ["item_category3", "c3"],
  ["item_category4", "c4"],
  ["item_category5", "c5"],
  ["item_variant", "va"],
  ["price", "pr"],
  ["quantity", "qt"],
  ["coupon", "cp"],
  ["item_list_name", "ln"],
  ["index", "lp"],
  ["item_list_id", "li"],
  ["discount", "ds"],
  ["affiliation", "af"],
  ["promotion_id", "pi"],
  ["promotion_name", "pn"],
  ["creative_name", "cn"],
  ["creative_slot", "cs"],
  ["location_id", "lo"],
]);
// Universal Analytics names that the tag still understands.
const legacyNames = new Map([
  ["id", "id"],
  ["name", "nm"],
  ["brand", "br"],
  ["variant", "va"],
  ["list_name", "ln"],
  ["list_position", "lp"],
  ["list", "ln"],
  ["position", "lp"],
  ["creative", "cn"],
]);
const categoryNames = ["ca", "c2", "c3", "c4", "c5"];
const limit = 200;
// Custom fields are numbered with one character.
const positions = "0123456789ABCDEFGHIJKLMNOPQ";

const escape = (value: Value) => textOfValue(value).replaceAll("~", "~~");

const describeItem = (item: Fields, redact: (value: Value) => Value) => {
  const parts = new Map<string, string>();
  const addOlder = (name: string, text: string) => {
    if (!parts.has(name)) {
      parts.set(name, text);
    }
  };
  let count = 0;
  for (const [name, value] of Object.entries(item)) {
    if (!isPresent(value)) {
      continue;
    }
    const text = escape(redact(value));
    const short = shortNames.get(name);
    const older = legacyNames.get(name);
    if (short) {
      parts.set(short, text);
    } else if (older) {
      addOlder(older, text);
    } else if (name === "category") {
      const levels = text.split("/", categoryNames.length);
      for (const [index, level] of levels.entries()) {
        addOlder(categoryNames[index] ?? "", level);
      }
    } else if (count < positions.length) {
      parts.set(`k${positions.charAt(count)}`, escape(name));
      parts.set(`v${positions.charAt(count)}`, text);
      count += 1;
    }
  }
  return [...parts].map(([name, text]) => `${name}${text}`).join("~");
};

/** Products of a shopping event, as pr1, pr2 and so on. */
export const describeItems = (items: Value, redact: (value: Value) => Value) =>
  listOf(items)
    .slice(0, limit)
    .flatMap((item, index): [string, string][] =>
      isFields(item) ? [[`pr${index + 1}`, describeItem(item, redact)]] : []
    );
