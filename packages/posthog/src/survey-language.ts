import { readSurvey } from "./survey-model.js";
import type { Survey } from "./survey-model.js";
import { isBlank, isText, listOf, recordOf } from "./values.js";
import type { Properties, Value } from "./values.js";

const appearanceTexts = [
  "thankYouMessageHeader",
  "thankYouMessageDescription",
  "thankYouMessageCloseButtonText",
  "introScreenHeader",
  "introScreenDescription",
  "introScreenButtonText",
  "submitButtonText",
  "backButtonText",
  "skipButtonText",
];
const questionTexts = ["question", "description", "buttonText"];
/** Only questions that have these texts can have them translated. */
const optionalTexts = ["link", "lowerBoundLabel", "upperBoundLabel"];

const trimmed = (value: Value) =>
  isText(value) && !isBlank(value) ? value.trim() : undefined;

/** The page's choice wins, then the person's language, then the browser's. */
export const surveyLanguage = (
  override: string | undefined,
  person: Value,
  browser = navigator.language
) =>
  trimmed(override) ?? trimmed(recordOf(person).language) ?? trimmed(browser);

const findTranslation = (source: Properties, language: string) => {
  const translations = recordOf(source.translations);
  const find = (wanted: string) =>
    Object.keys(translations).find((key) => key.toLowerCase() === wanted);
  const wanted = language.toLowerCase();
  const [base = ""] = wanted.split("-");
  const key = find(wanted) ?? (wanted.includes("-") ? find(base) : undefined);
  return key && { key, texts: recordOf(translations[key]) };
};
const pick = (source: Properties, names: readonly string[]) =>
  Object.fromEntries(
    names
      .filter((name) => source[name] !== undefined)
      .map((name) => [name, source[name]])
  );

const translateQuestion = (question: Properties, language: string) => {
  const found = findTranslation(question, language);
  if (!found) {
    return { key: undefined, question };
  }
  const { key, texts } = found;
  const changes = pick(texts, [
    ...questionTexts,
    ...optionalTexts.filter((name) => name in question),
    ...("choices" in question && Array.isArray(texts.choices)
      ? ["choices"]
      : []),
  ]);
  return Object.keys(changes).length > 0
    ? { key, question: { ...question, ...changes } }
    : { key: undefined, question };
};

export interface TranslatedSurvey {
  /** The translation that was used. Absent when the survey keeps its own texts. */
  language: string | undefined;
  survey: Survey;
}

/** Show a survey in the visitor's language when the project translated it. */
export const translateSurvey = (
  original: Survey,
  language: string | undefined
): TranslatedSurvey => {
  if (!language) {
    return { language: undefined, survey: original };
  }
  const { raw } = original;
  const found = findTranslation(raw, language);
  const name = found ? pick(found.texts, ["name"]) : {};
  const appearance = found ? pick(found.texts, appearanceTexts) : {};
  const questions = listOf(raw.questions).map((question) =>
    translateQuestion(recordOf(question), language)
  );
  const questionKey = questions.find(({ key }) => key)?.key;
  const ownTexts = Object.keys({ ...name, ...appearance }).length;
  if (!questionKey && ownTexts === 0) {
    return { language: undefined, survey: original };
  }
  const translated: Properties = { ...raw, ...name };
  if (raw.appearance) {
    translated.appearance = { ...recordOf(raw.appearance), ...appearance };
  }
  if (questionKey) {
    translated.questions = questions.map(({ question }) => question);
  }
  return {
    language: found ? found.key : questionKey,
    survey: readSurvey(translated),
  };
};
