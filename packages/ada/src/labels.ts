import { fieldsOf, isText, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { english } from "./english.js";
import type { LabelKey } from "./english.js";
import { languageCode, matchLanguage, textFilesOf } from "./languages.js";

type Texts = Record<string, string>;
const release = "72b3fed7a3d01b7ed0c73b1838b3bf3fcb5d8f71";
const files = `https://messaging-assets.ada.support/${release}/core/locales/`;
const slot = /<%=\s*(?<name>\w+)\s*%>/gu;

export const textsOf = (value: Fields[string]): Texts => {
  const texts = new Map<string, string>();
  for (const [key, text] of Object.entries(fieldsOf(value))) {
    if (isText(text)) {
      texts.set(key, text);
    }
  }
  return Object.fromEntries(texts);
};

/** Choose a text for a language, then for the default language and for English. */
export const localized = (
  texts: Texts | undefined,
  language: string,
  fallback = "en"
) =>
  texts?.[language] ??
  texts?.[languageCode(language)] ??
  texts?.[fallback] ??
  texts?.en ??
  undefined;

export const createLabels = (options: {
  load?: ((url: string) => Promise<string>) | undefined;
  /** The languages of the account. */
  offered: readonly string[];
  /** Texts that the account changed, by key and language. */
  overrides: Record<string, Texts>;
  translations?: Record<string, Texts> | undefined;
}) => {
  const known = new Map<string, Texts>(
    Object.entries(options.translations ?? {})
  );
  let language = "en";
  let latest = language;
  let texts: Texts = {};
  const read = async (code: string) => {
    const stored = known.get(code);
    if (stored || code === "en" || !options.load) {
      return stored ?? {};
    }
    try {
      const body = parseFields(await options.load(`${files}${code}.json`));
      const loaded = textsOf(body?.translations);
      known.set(code, loaded);
      return loaded;
    } catch {
      console.warn(`[Ada] The texts for "${code}" could not be read.`);
    }
  };
  return {
    get language() {
      return language;
    },
    text(key: LabelKey, values: Record<string, number | string> = {}) {
      const template =
        options.overrides[key]?.[language] ?? texts[key] ?? english[key];
      return template.replaceAll(slot, (_match, name: string) =>
        String(values[name] ?? "")
      );
    },
    /** Read the closest language of the account. The English texts stay when that fails. */
    async use(wanted: string) {
      const next = matchLanguage(wanted, options.offered);
      latest = next;
      const [first = "en", second] = textFilesOf(next);
      const loaded =
        known.get(languageCode(next)) ??
        (await read(first)) ??
        (second ? await read(second) : undefined);
      // The visitor may have chosen another language while the texts were on their way.
      if (latest === next) {
        language = next;
        texts = loaded ?? {};
      }
    },
  };
};

export type Labels = ReturnType<typeof createLabels>;
export type Text = Labels["text"];

const rightToLeft = new Set([
  "Adlm",
  "Arab",
  "Hebr",
  "Mand",
  "Nkoo",
  "Rohg",
  "Syrc",
  "Thaa",
]);
/** The script of a language decides its direction. */
export const directionOf = (language: string) => {
  try {
    const { script = "" } = new Intl.Locale(languageCode(language)).maximize();
    return rightToLeft.has(script) ? "rtl" : "ltr";
  } catch {
    return "ltr";
  }
};

/** The name of a language in that language. */
export const languageName = (language: string) => {
  const code = languageCode(language);
  const name =
    new Intl.DisplayNames([code], { type: "language" }).of(code) ?? language;
  return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
};
