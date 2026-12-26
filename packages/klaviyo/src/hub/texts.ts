import type { Fields } from "@ownside/core/values";
import { isText, parseFields } from "@ownside/core/values";

import { readReply } from "../replies.js";
import { english } from "./english.js";
import type { TextName } from "./english.js";
import { formatMessage } from "./message.js";
import { readShop } from "./page.js";

const source = "https://static-app.klaviyo.com/translations";
const native = "en-US";
/** The languages of the hub. The first one of a language is its usual region. */
export const locales = [
  "da-DK",
  "de-DE",
  "en-US",
  "en-AU",
  "en-GB",
  "es-ES",
  "fi-FI",
  "fr-FR",
  "hu-HU",
  "is-IS",
  "it-IT",
  "nl-NL",
  "nb-NO",
  "pt-BR",
  "sv-SE",
  "ko-KR",
  "pt-PT",
  "es-MX",
  "pl-PL",
  "ja-JP",
  "th-TH",
];
/** Languages whose merchants write texts per region. */
const regional = new Set(["es-MX", "pt-PT"]);

/** The supported locale that comes closest to the one of the page. */
export const findLocale = () => {
  const { country, locale } = readShop();
  const wanted = locale
    ? [locale, country].filter(Boolean).join("-")
    : document.documentElement.lang;
  const [language = ""] = (locale ?? wanted).split("-");
  return (
    [wanted, locale].find((name) => name && locales.includes(name)) ??
    locales.find((name) => name.startsWith(`${language}-`) && language) ??
    native
  );
};
export const merchantLanguage = (locale: string) =>
  regional.has(locale) ? locale : (locale.split("-")[0] ?? "en");

/** Read the texts in the language of the visitor. English stands in for missing ones. */
export const readTexts = async (
  signal: AbortSignal,
  locale: string
): Promise<Fields> => {
  if (locale === native) {
    return {};
  }
  try {
    const response = await fetch(
      `${source}/${locale}/onsite-atlas/latest.json`,
      { signal }
    );
    return response.ok ? (parseFields(await readReply(response)) ?? {}) : {};
  } catch {
    return {};
  }
};

export type Say = (name: TextName, values?: Fields) => string;
export const createSay =
  (locale: string, texts: Fields, shared: Fields): Say =>
  (name, values = {}) => {
    const own = texts[name];
    return formatMessage(
      isText(own) ? own : english[name],
      { ...shared, ...values },
      isText(own) ? locale : native
    );
  };
