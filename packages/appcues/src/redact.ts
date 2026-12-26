import { isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const hidden = "[redacted]";
const month =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const medicareLetter = "[ACDEFGHJKMNPQRTUVWXY]";
const medicareMixed = "[ACDEFGHJKMNPQRTUVWXY0-9]";
const dates = [
  String.raw`\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}\b`,
  String.raw`\b\d{4}[\/\-]\d{2}[\/\-]\d{2}\b`,
  String.raw`\b${month}\s+\d{1,2},?\s+\d{4}\b`,
  String.raw`\b\d{1,2}\s+${month}\s+\d{4}\b`,
].join("|");

/**
 * What identifies a person: addresses, phone and card numbers, dates, and the numbers
 * that countries give to people. `before` stands for a character that stays.
 */
const personal: RegExp[] = [
  /(?<before>^|[^\w.%+-])[\w.%+-]+@[a-z\d.-]+\.[a-z]{2,}/giu,
  /\b[A-Z]{2} ?\d{2}(?: ?[A-Z\d]{4}){3,8}(?: ?[A-Z\d]{1,3})?\b/gu,
  /(?<before>^|[^\w/.-])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/gu,
  /(?<before>^|[^\d/])\d{3}[-\s]?\d{2}[-\s]?\d{4}\b(?!\/)/gu,
  /(?<before>^|[^\w/.-])(?:\d[ -]?){13,16}\b(?!\/)/gu,
  new RegExp(String.raw`(?<before>^|[^\/])(?:${dates})(?!\/)`, "giu"),
  new RegExp(
    String.raw`(?<before>^|[^\/])\b[1-9]${medicareLetter}${medicareMixed}\d${medicareLetter}${medicareMixed}\d${medicareLetter}{2}\d{2}\b(?!\/)`,
    "giu"
  ),
  /(?<before>^|[^/])\b\d{2}\.\d{2}\.\d{2}-\d{3}\.\d{2}\b(?!\/)/gu,
  /\b\d{2}(?:0[1-9]|1[0-2])\d{2}[+-]\d{4}\b/gu,
  /\b\d{2}\.?(?:0[1-9]|1[0-2])\.?\d{2}[+A-]\d{3}[A-Z]\b/giu,
  /\b\d{7}[A-W]W?\b/giu,
  /\b[A-Z]{6}\d{2}[A-EHLMPRST]\d{2}[A-Z\d]{5}\b/giu,
  /\b[\dXYZ]\d{7}[A-HJ-NP-TV-Z]\b/giu,
  /\b756\.?\d{4}\.?\d{4}\.?\d{2}\b/gu,
  /\b[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\d{6}[A-D]\b/gu,
];
const privateNames = new Set([
  "birth_date",
  "birthdate",
  "birthday",
  "card",
  "cc",
  "credit_card",
  "creditcard",
  "diagnosis",
  "dob",
  "email",
  "insurance_id",
  "medical_record",
  "mrn",
  "npi",
  "pass",
  "passwd",
  "password",
  "patient_id",
  "phone",
  "ssn",
]);
const checkedNames = new Set([
  "alt",
  "href",
  "id",
  "name",
  "path",
  "placeholder",
  "selector",
  "src",
  "text",
  "title",
  "value",
]);

export const redactText = (text: string) => {
  let result = text;
  for (const pattern of personal) {
    result = result.replaceAll(pattern, (...values) => {
      // The last value holds the named groups, when the pattern has any.
      const groups = values.at(-1);
      return `${Object(groups) === groups ? groups.before : ""}${hidden}`;
    });
  }
  return result;
};
const withoutQuery = (address: string) => {
  if (!URL.canParse(address)) {
    return address.replace(/\?[^#]*/u, "");
  }
  const { hash, origin, pathname, protocol } = new URL(address);
  return /^https?:$/u.test(protocol) ? `${origin}${pathname}${hash}` : address;
};
const clean = (key: string, value: Value): Value => {
  if (!isText(value) || !checkedNames.has(key)) {
    return value;
  }
  return redactText(
    key === "href" || key === "src" ? withoutQuery(value) : value
  );
};

/** Take personal data out of the description of an element. */
export const redact = (attributes: Fields): Fields => {
  const isPrivate = [attributes.name, attributes.id].some((name) =>
    privateNames.has(String(name ?? "").toLowerCase())
  );
  const result: Fields = Object.fromEntries(
    Object.entries(attributes).map(([key, value]): [string, Value] => [
      key,
      isPrivate && ["text", "value"].includes(key) ? hidden : clean(key, value),
    ])
  );
  return {
    ...result,
    identifier: `selector=${encodeURIComponent(String(result.selector))}`,
  };
};
