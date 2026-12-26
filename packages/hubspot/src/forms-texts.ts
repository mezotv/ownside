import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** HubSpot's names of the texts, in the order of the lines in `forms-languages.ts`. */
const textNames = [
  "submitText",
  "defaultSelectOptionLabel",
  "notYou",
  "resetTheForm",
  "submissionValidation.REQUIRED_FIELD",
  "submissionErrors.MISSING_REQUIRED_FIELDS",
  "submissionValidation.INVALID_EMAIL_FORMAT",
  "submissionValidation.BLOCKED_EMAIL",
  "submissionValidation.INVALID_NUMBER",
  "submissionValidation.INVALID_DATE",
  "submissionValidation.INVALID_PHONE_FORMAT",
  "submissionValidation.FILE_TOO_LARGE",
  "submissionErrors.TOO_MANY_REQUESTS",
  "emailSuggestion",
  "resubscribeMessage",
  "emailOptIn",
  "unpublishedMessage",
];
const english =
  "en|Submit|Please select|Not you?|Click here to start over|Please fill in this field.|Please fill in all required fields.|Enter a valid email address.|Use another email address. Addresses from {{ domain }} are not accepted.|Enter a valid number.|Enter a valid date.|Enter a valid phone number.|This file is too large. The limit is 100 MB.|The form could not be sent. Wait a few seconds and try again.|Did you mean {{ email }}?|You have unsubscribed from our emails. Click here to receive an email with which you can subscribe again.|Check your inbox to subscribe again.|This form no longer accepts answers. Thank you for your interest.";
/** Texts that say more about another one, so that they need no translation. */
const derived = new Map([
  [
    "submissionErrors.BLOCKED_EMAIL",
    ["submissionValidation.INVALID_EMAIL_FORMAT", ""],
  ],
  ["submissionValidation.INPUT_TOO_LARGE", ["", "≤ {{ length }}"]],
  [
    "submissionValidation.INVALID_EMAIL",
    ["submissionValidation.INVALID_EMAIL_FORMAT", ""],
  ],
  [
    "submissionValidation.MAX_NUMBER",
    ["submissionValidation.INVALID_NUMBER", " (≤ {{ max }})"],
  ],
  [
    "submissionValidation.MIN_NUMBER",
    ["submissionValidation.INVALID_NUMBER", " (≥ {{ min }})"],
  ],
  [
    "submissionValidation.NUMBER_OUT_OF_RANGE",
    ["submissionValidation.INVALID_PHONE_FORMAT", ""],
  ],
]);
/** The names that HubSpot's server and translations use for problems. */
const serverNames = new Map([
  ["fileTooLarge", "FILE_TOO_LARGE"],
  ["forbiddenEmailDomain", "BLOCKED_EMAIL"],
  ["inputTooLarge", "INPUT_TOO_LARGE"],
  ["invalidDate", "INVALID_DATE"],
  ["invalidEmail", "INVALID_EMAIL"],
  ["invalidEmailFormat", "INVALID_EMAIL_FORMAT"],
  ["invalidNumber", "INVALID_NUMBER"],
  ["invalidNumberRangeTooLarge", "MAX_NUMBER"],
  ["invalidNumberRangeTooSmall", "MIN_NUMBER"],
  ["manuallyBlockedEmailDomain", "BLOCKED_EMAIL"],
  ["missingOptionSelection", "REQUIRED_FIELD"],
  ["missingSelect", "REQUIRED_FIELD"],
  ["numberOutOfRange", "NUMBER_OUT_OF_RANGE"],
  ["phoneInvalidCharacters", "INVALID_PHONE_FORMAT"],
  ["required", "REQUIRED_FIELD"],
  ["requiredField", "REQUIRED_FIELD"],
]);
/** The name of a problem in the browser, for a problem that the server found. */
export const problemOf = (serverName: string) =>
  [...serverNames].find(([, name]) => name === serverName)?.[0] ??
  (serverName === "PHONE_INVALID_CHARACTERS"
    ? "phoneInvalidCharacters"
    : serverName);

const supported = new Set(
  "af ar-eg bg bn ca-es cs da de el en en-gb es es-mx fi fr fr-ca he-il hr hu id it ja ko lt ms nl no-no pl pt-br pt-pt ro ru sk sl sv th tl tr uk vi zh-cn zh-hk zh-tw".split(
    " "
  )
);
const renamed = new Map([
  ["ar", "ar-eg"],
  ["br", "pt-br"],
  ["ca", "ca-es"],
  ["nb", "no-no"],
  ["no", "no-no"],
  ["pt", "pt-br"],
]);
const supportedLocale = (name: string) =>
  renamed.get(name) ?? (supported.has(name) ? name : undefined);
/** HubSpot's name of a language, such as `pt-br` for `pt_BR`, `ptBR` and `pt`. */
const localeOf = (name: string | undefined) => {
  if (!name) {
    return;
  }
  const plain = name
    .replace(/(?<small>[a-z])(?<large>[A-Z])/u, "$<small>-$<large>")
    .replace("_", "-")
    .toLowerCase();
  return supportedLocale(plain) ?? supportedLocale(plain.split("-")[0] ?? "");
};
/** The page may choose a language that HubSpot does not know, with its own texts. */
export const chooseLocale = (wanted?: string, own?: string) =>
  localeOf(wanted) || wanted || localeOf(own) || "en";
export const isRightToLeft = (locale: string) =>
  locale === "ar-eg" || locale === "he-il";

const readLine = (line: string) => {
  const [, ...texts] = line.split("|");
  return new Map(texts.map((text, index) => [textNames[index] ?? "", text]));
};
const ready = new Map([["en", readLine(english)]]);
/** Tell whether nothing is left to load. Languages without texts here use English. */
export const hasTexts = (locale: string) =>
  !supported.has(locale) || ready.has(locale);
/** Load the texts of a language. English is always there. */
export const loadTexts = async (locale: string) => {
  if (!hasTexts(locale)) {
    const { languages } = await import("./forms-languages.js");
    for (const line of languages.trim().split("\n")) {
      ready.set(line.split("|")[0] ?? "", readLine(line));
    }
  }
};

const byPath = (values: Fields, path: string): Value => {
  let value: Value = values;
  for (const name of path.split(".")) {
    value = fieldsOf(value)[name];
  }
  return value;
};
/** Put values into the places of a text, such as `{{ email }}`. */
export const fill = (text: string, values: Record<string, string> = {}) =>
  text.replaceAll(
    /\{\{(?<name>[^{}]*)\}\}/gu,
    (_, name: string) => values[name.trim()] ?? ""
  );

/** The texts of a form: those of the page, then ours. */
export const createTexts = (locale: string, translations: Fields) => {
  const builtIn = ready.get(locale) ?? ready.get("en");
  const own = fieldsOf(translations[locale]);
  const ownText = (name: string) => {
    const text = byPath(own, name);
    return isText(text) && text ? text : undefined;
  };
  const text = (name: string): string | undefined => {
    const [base = "", more = ""] = derived.get(name) ?? [];
    const basic = base ? builtIn?.get(base) : "";
    return (
      ownText(name) ??
      builtIn?.get(name) ??
      (derived.has(name) ? `${basic}${more}` : undefined)
    );
  };
  return {
    isRightToLeft: isRightToLeft(locale),
    locale,
    ownText,
    /** The text of a problem. The message of the server covers unknown ones. */
    problem(key: string, message = "") {
      const name = `submissionValidation.${serverNames.get(key) ?? key}`;
      return ownText(key) ?? text(name) ?? message;
    },
    text: (name: string, message = "") => text(name) ?? message,
  };
};
export type FormTexts = ReturnType<typeof createTexts>;
