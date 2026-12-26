import { memberOf } from "@ownside/core/forms";

import type { XPixelEvent } from "./parameters.js";

// The pinned X release disables automatic matching for these accounts.
export const excludedMatchingIds = new Set([
  "nve7z",
  "o9ezl",
  "nxcql",
  "o1oqd",
  "rcduz",
  "nvgnf",
  "rcdx3",
  "rd2g8",
  "o5sl8",
  "of6sy",
  "rd9rc",
  "nuhro",
  "rcqm2",
  "nwf4w",
  "nuoqf",
  "rd38e",
  "rdr3w",
  "o6q0r",
  "rc35s",
  "plut9",
  "r98yx",
  "oeq9n",
  "nxcrn",
  "rc37l",
  "on97f",
]);
const email =
  /^[\w!#$%&'*+/=?^`{|}~-]+(?:\.[\w!#$%&'*+/=?^`{|}~-]+)*@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?$/iu;
const phone = /^\+\d{7,15}$/u;
const nonDigits = /\D/gu;
const personalName = /^[^\d@<>/\\]{1,100}$/u;
const whitespace = /\s+/u;
const japanese = /^ja\b|-jp\b/iu;

const timeZone = () => {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "";
  }
};

// X keeps automatic matching off for visitors in Japan unless the pixel opts in.
export const restrictedLocale = (language: string, zone = timeZone()) =>
  zone === "Asia/Tokyo" || japanese.test(language);

const excludedFields =
  /pass|pwd|private|confidential|billing|card|secret|token|social|hidden|security[-_ ]?code|(?:^|[^a-z])(?:otp|cvc|cc|cvv|cvn|ssn|pin)(?:[^a-z]|$)/iu;

const normalizedPhone = (value: string) => {
  let digits = value.replaceAll(nonDigits, "");
  if (!value.startsWith("+")) {
    if (digits.startsWith("00")) {
      digits = digits.slice(2);
    }
    if (digits.length === 10 && !digits.startsWith("1")) {
      digits = `1${digits}`;
    }
  }
  const international = `+${digits}`;
  return phone.test(international) ? international : "";
};

const camelBoundary = /[a-z](?=[A-Z])/gu;
const acronymBoundary = /[A-Z](?=[A-Z][a-z])/gu;
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const fieldName = (input: Control) => {
  const hints = [
    input.name,
    input.id,
    input.getAttribute("placeholder"),
    input.getAttribute("autocomplete"),
  ].join(" ");
  const words = hints
    .replaceAll(camelBoundary, "$& ")
    .replaceAll(acronymBoundary, "$& ");
  if (excludedFields.test(hints) || excludedFields.test(words)) {
    return;
  }
  return hints.toLowerCase();
};
const firstName = /first[-_ ]?name|given[-_ ]?name|forename|\b(?:fn|fname)\b/u;
const lastName = /last[-_ ]?name|family[-_ ]?name|surname|\b(?:ln|lname)\b/u;
const fullName = /full[-_ ]?name|your[-_ ]?name|\bname\b/u;
const phoneHint = /(?:\b|_)tel(?:\b|_)|phone|mobile/u;
const genericContact = (name: string) =>
  name.includes("contact") &&
  !firstName.test(name) &&
  !lastName.test(name) &&
  !fullName.test(name);
const mailHint = /mail/u;
const nameExcluded =
  /user|nickname|company|business|login|organi[sz]ation|display|screen/u;

const matchName = (data: XPixelEvent, name: string, value: string) => {
  if (!personalName.test(value) || nameExcluded.test(name)) {
    return;
  }
  if (firstName.test(name)) {
    data.first_name ??= value;
  } else if (lastName.test(name)) {
    data.last_name ??= value;
  } else if (fullName.test(name) && !data.first_name && !data.last_name) {
    const [first, ...rest] = value.split(whitespace);
    if (first && rest.length > 0) {
      data.first_name = first;
      data.last_name = rest.join(" ");
    }
  }
};

// Only read explicitly identifiable contact fields in the caller's chosen scope.
export const matchContacts = (scope: ParentNode, fields: XPixelEvent) => {
  // SAFETY: The selector finds only these controls. `call` loses that type.
  const inputs = memberOf(scope, "querySelectorAll").call(
    scope,
    "input[type=email],input[type=tel],input[type=text],input:not([type]),select,textarea"
  ) as NodeListOf<Control>;
  for (const input of [...inputs].slice(0, 500)) {
    if (input.matches(":disabled") || input.closest("[hidden], [inert]")) {
      continue;
    }
    const name = fieldName(input);
    if (name === undefined) {
      continue;
    }
    const value = input.value.trim().toLowerCase();
    if (!value) {
      continue;
    }
    if ((input.type === "email" || mailHint.test(name)) && email.test(value)) {
      fields.email_address ??= value;
    } else if (
      input.type === "tel" ||
      phoneHint.test(name) ||
      genericContact(name)
    ) {
      const number = normalizedPhone(value);
      if (number) {
        fields.phone_number ??= number;
      }
    } else {
      matchName(fields, name, value);
    }
  }
};
