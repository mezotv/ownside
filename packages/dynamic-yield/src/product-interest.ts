import { fieldsOf, isFields, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** The server shortens names and hides counts between other digits. */
const names = new Map(
  Object.entries({
    c0x22: "city",
    ct0x4: "country",
    d0x22: "daily",
    dt0x4: "twoDays",
    m0x32: "monthly",
    p0x11: "purchase",
    s0x44: "state",
    v0x13: "view",
    w0x6: "weekly",
    wt0x4: "twoWeeks",
  })
);
const hiddenCount = /^.{4}(?<count>.*).{2}$/u;
const readCount = (text: string) =>
  Math.trunc(Number(hiddenCount.exec(text)?.groups?.count)) || 0;
const reveal = (value: Value): Fields =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).map(([key, item]) => [
      names.get(key) ?? key,
      isText(item) ? readCount(item) : reveal(item),
    ])
  );

/** How often the product of this page was viewed or bought in a period. */
export const productInterest = (
  state: Fields,
  action: "purchase" | "view",
  period: string,
  place?: Value
) => {
  const interest = reveal(state.pd2);
  const group =
    place === undefined || place === null || place === "anywhere"
      ? fieldsOf(interest[action])
      : fieldsOf(fieldsOf(interest[String(place)])[action]);
  const count = group[period];
  return isFields(count) ? 0 : Number(count) || 0;
};

const pastPeriods = new Map(
  Object.entries({
    day: "daily",
    hour: "hourly",
    month: "monthly",
    twodays: "twoDays",
    twoweeks: "twoWeeks",
    week: "weekly",
  })
);
/** The period that a rule on product interest names. */
export const periodOf = (method: Value, unit: Value) => {
  if (method === "RightNow") {
    return "5min";
  }
  return method === "InThePast" ? (pastPeriods.get(String(unit)) ?? "") : "";
};
