import { fieldsOf, isFields, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

// Digits that a card number starts with, and how many digits it has.
const issuers: [ranges: string, lengths: string][] = [
  ["34 37", "15"],
  ["2205", "15"],
  ["31", "19"],
  ["62", "16-19"],
  ["5019 4571", "16"],
  ["36", "14-19"],
  ["55", "16"],
  ["622126-622925 6011 65 644-649", "16-19"],
  ["50 56 58 60-63", "16 18 19"],
  ["1946", "16 18 19"],
  ["9860", "16"],
  ["637-639", "16"],
  ["636", "16-19"],
  ["3528-3589", "16-19"],
  ["357111", "16"],
  ["5018 5020 5038 5893 6304 6759 6761 6762 6763", "12-19"],
  ["676770 676774", "12-19"],
  ["51-55 2221-2720", "16"],
  ["2200-2204", "16-19"],
  ["9704", "16 19"],
  ["60 65 81 82 508 353 356", "16"],
  ["9792", "16"],
  ["1", "15"],
  ["604001-604200", "16-19"],
  ["8600 5614", "16"],
  ["506099-506198 650002-650027 507865-507964", "16 18 19"],
  ["4", "16 19"],
  ["4026 417500 4508 4844 4913 4917", "16"],
];
const bounds = (range: string, width: number): [number, number] => {
  const [first = "", last = first] = range.split("-");
  return [Number(first.padEnd(width, "0")), Number(last.padEnd(width, "9"))];
};
const ranges = issuers.flatMap(([prefixes, lengths]) =>
  prefixes.split(" ").map((prefix) => ({
    lengths: lengths.split(" ").map((length) => bounds(length, 0)),
    prefix: bounds(prefix, 6),
  }))
);

const passesLuhn = (digits: string) => {
  let sum = 0;
  for (const [index, digit] of [...digits].toReversed().entries()) {
    const value = index % 2 ? Number(digit) * 2 : Number(digit);
    sum += value > 9 ? value - 9 : value;
  }
  return sum % 10 === 0;
};
const isCard = (digits: string) => {
  if (!/^\d{12,19}$/u.test(digits) || !passesLuhn(digits)) {
    return false;
  }
  const start = Number(digits.slice(0, 6));
  return ranges.some(
    ({ lengths, prefix: [low, high] }) =>
      start >= low &&
      start <= high &&
      lengths.some(
        ([shortest, longest]) =>
          digits.length >= shortest && digits.length <= longest
      )
  );
};

const withoutKeys = (value: Value, keys: ReadonlySet<string>): Value => {
  if (Array.isArray(value)) {
    return value.map((item) => withoutKeys(item, keys));
  }
  if (!isFields(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      keys.has(key) ? [] : [[key, withoutKeys(item, keys)]]
    )
  );
};
const asText = (value: Value) =>
  isText(value) ? value : (JSON.stringify(value) ?? "");

// Product numbers can look like card numbers.
const idKeys = new Set(["id", "last_visited_product_id", "productId", "sku"]);
const numbers = /\b\d{12,19}\b|\b\d+(?:[ -]\d+)+\b/gu;
// A number next to one of these is part of an address or a code.
const joiners = ["/", "?", "=", ".", "-", "_", "#"];
export const containsCard = (value: Value) => {
  const text = asText(withoutKeys(value, idKeys));
  return [...text.matchAll(numbers)].some(
    ([match]) =>
      match.length >= 12 &&
      !joiners.some(
        (joiner) =>
          text.includes(joiner + match) || text.includes(match + joiner)
      ) &&
      isCard(match.replaceAll(/\D/gu, ""))
  );
};

const email = /[\w.-]+@[a-z\d._-]+\.(?!png|jpe?g|svg|gif)[a-z\d]+/iu;
const octet = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)";
const ip = new RegExp(
  `(?:^|[^\\w/])${octet}(?:\\.${octet}){3}\\b(?![/\\w])`,
  "u"
);
export const containsEmail = (value: Value) => email.test(asText(value));
export const containsIp = (value: Value) => ip.test(asText(value));

const listKeys = new Set(["viewedProducts", "recommendedProducts"]);
const exempt = new Set([
  "spUID",
  "ins-landingPage",
  "ins-sourceUrl",
  "ins-session-source",
]);
/** Insider refuses to store personal data. A caller can vouch for card-like numbers. */
export const isStorable = (
  name: string,
  value: Value,
  allowNumbers = false
) => {
  if (exempt.has(name)) {
    return true;
  }
  const kept: Value = isFields(value)
    ? Object.fromEntries(
        Object.entries(fieldsOf(value)).filter(([key]) => !listKeys.has(key))
      )
    : value;
  return (
    !containsEmail(kept) &&
    !containsIp(kept) &&
    (allowNumbers || !containsCard(kept))
  );
};
