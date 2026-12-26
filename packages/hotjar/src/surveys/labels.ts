import { translations } from "./translations.js";

const labelNames = [
  "next",
  "skip",
  "close",
  "closeSurvey",
  "hideSurvey",
  "showSurvey",
  "feedback",
  "comment",
  "invalidEmail",
  "openInTab",
  "secretWarning",
  "privacyPolicy",
  "moreInformation",
  "acceptConsent",
  "declineConsent",
  "consent",
  /** Describes a scale to screen readers. {min} and {max} stand for the ends. */
  "scale",
] as const;
export type SurveyLabels = Record<(typeof labelNames)[number], string>;
/** Replacements for the texts of one or more survey languages. */
export type LabelOptions = Record<string, Partial<SurveyLabels>>;

const rightToLeft = new Set(["ar", "fa", "he"]);
export const directionOf = (language: string) =>
  rightToLeft.has(language) ? "rtl" : "ltr";
/** Hotjar writes "mis" for Serbian in Latin letters. */
export const languageTag = (language: string) =>
  language === "mis" ? "sr" : language.replace("_", "-");

export const createLabels =
  (options: LabelOptions = {}) =>
  (language: string): SurveyLabels => {
    const name = language.replace("-", "_");
    const texts = translations.get(name) ?? translations.get("en") ?? [];
    const labels = Object.fromEntries(
      labelNames.map((label, index) => [label, texts[index] ?? ""])
    );
    // SAFETY: labelNames lists every label.
    return { ...(labels as SurveyLabels), ...options[name] };
  };
