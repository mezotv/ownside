import { isFormToken } from "@ownside/core/forms";
import { isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const secrets =
  /password|secret|token|(?:api|private|secret|access|stripe|signing|encryption)[_-]?key|auth|credential|ssn|credit.?card|cvv|cvc/iu;
const passwords = /(?:^|[^a-z])(?:pass(?:code|phrase|wd)?|pwd)(?:$|[^a-z])/iu;
const tracking =
  /^(?:utm_|place_|hsa_|gclid$|fbclid$|msclkid$|gbraid$|wbraid$)/iu;
const objectPrefix = /^\d+-\d+\//u;
const emailNames = [
  "email",
  "Email",
  "work_email",
  "Work_email",
  "workEmail",
  "WorkEmail",
];
const plainEmailNames = new Set(emailNames.map((name) => name.toLowerCase()));

/** Fields of form services that do not belong to the visitor's answers. */
export const isTechnical = (name: string) =>
  name === "hs_context" || /^g-recaptcha-response(?:-\d+)?$/u.test(name);
/** Fields with login or payment data are never sent. */
export const isCollectable = (name: string, type?: string) =>
  !isTechnical(name) &&
  !secrets.test(name) &&
  !passwords.test(name) &&
  type !== "password";
/** Whether a submission may contain a field. The catalog names more of them, without values. */
export const isAnswer = (name: string, type = "") =>
  isCollectable(name, type) && !isFormToken({ name, type });
export const isTracking = (name: string) => tracking.test(name);
export const trackingNames = (names: string[]) => {
  const unique = new Map<string, string>();
  for (const name of names.filter(isTracking)) {
    if (!unique.has(name.toLowerCase())) {
      unique.set(name.toLowerCase(), name);
    }
  }
  return [...unique.keys()].toSorted().map((key) => unique.get(key) ?? key);
};
/** HubSpot puts the type of its object before the name, as in `0-1/email`. */
export const plainName = (name: string) =>
  name.replace(objectPrefix, "") || name;
export const isPrefixed = (name: string) => objectPrefix.test(name);
export const isEmailName = (name: string) =>
  plainEmailNames.has(name.toLowerCase());

export const parseEmail = (value: Value) => {
  const text = isText(value) ? value.trim().toLowerCase() : "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(text) ? text : undefined;
};
const pairs = new Map(
  ["''", "‘’", "“”", '""', "``", "<>", "()", "[]"].map(
    (pair) => [pair.charAt(0), pair.charAt(1)] as const
  )
);
/** Read an address that quotes or punctuation may surround. */
const looseEmail = (value: Value) => {
  let text = parseEmail(value)?.replace(/[!,.:;?]+$/u, "");
  while (text) {
    const end = pairs.get(text.charAt(0));
    if (!end) {
      break;
    }
    if (text.length < 2 || !text.endsWith(end)) {
      return;
    }
    text = text.slice(1, -1);
  }
  return parseEmail(text);
};

export interface EmailField {
  isEmail: boolean;
  name: string;
}
const rankOf = (name: string) => {
  const kind = emailNames.findIndex(
    (known) => known.toLowerCase() === name.toLowerCase()
  );
  const exact = emailNames.indexOf(name);
  return kind * emailNames.length + (exact === -1 ? emailNames.length : exact);
};
/** Find the visitor's address among a form's answers. */
export const findEmail = (responses: Fields, field?: EmailField) => {
  if (field?.isEmail) {
    return parseEmail(responses[field.name]);
  }
  const names = emailNames.filter((name) => Object.hasOwn(responses, name));
  if (field && isEmailName(field.name) && !names.includes(field.name)) {
    names.push(field.name);
  }
  if (names.length > 0) {
    const [first] = names
      .filter((name) => Object.hasOwn(responses, name))
      .toSorted((left, right) => rankOf(left) - rankOf(right));
    return first === undefined ? undefined : parseEmail(responses[first]);
  }
  return Object.entries(responses)
    .filter(([name]) => name.toLowerCase().includes("email"))
    .map(([, value]) => looseEmail(value))
    .find(Boolean);
};
