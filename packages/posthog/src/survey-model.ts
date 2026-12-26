import type { SurveyRound } from "./survey-state.js";
import {
  isNumber,
  listOf,
  numberOf,
  recordOf,
  textOf,
  textsOf,
} from "./values.js";
import type { Properties } from "./values.js";

export interface LengthRule {
  limit: number;
  message: string | undefined;
}
export interface SurveyQuestion {
  branching: Properties;
  buttonText: string | undefined;
  choices: string[];
  description: string | undefined;
  /** The account can mark a description as plain text. */
  hasPlainDescription: boolean;
  display: string | undefined;
  hasOpenChoice: boolean;
  hidesButton: boolean;
  id: string | undefined;
  link: string | undefined;
  longest: LengthRule | undefined;
  lowerLabel: string;
  optional: boolean;
  originalIndex: number | undefined;
  scale: number;
  shortest: LengthRule | undefined;
  shuffles: boolean;
  skipsButton: boolean;
  text: string;
  type: string;
  upperLabel: string;
}

/** A survey that PostHog's project defines, with every field checked. */
export interface Survey extends SurveyRound {
  appearance: Properties;
  conditions: Properties;
  name: string | undefined;
  /** Send answers as soon as the visitor gives them. */
  partial: boolean;
  questions: SurveyQuestion[];
  raw: Properties;
  schedule: string | undefined;
  type: string;
}

const readRule = (rules: Properties[], type: string) => {
  const rule = rules.find((item) => item.type === type);
  return isNumber(rule?.value)
    ? { limit: rule.value, message: textOf(rule.errorMessage) }
    : undefined;
};
const readQuestion = (raw: Properties): SurveyQuestion => {
  const rules = listOf(raw.validation).map(recordOf);
  return {
    branching: recordOf(raw.branching),
    buttonText: textOf(raw.buttonText) || undefined,
    choices: textsOf(raw.choices),
    description: textOf(raw.description) || undefined,
    display: textOf(raw.display),
    hasOpenChoice: raw.hasOpenChoice === true,
    hasPlainDescription: raw.descriptionContentType === "text",
    hidesButton: raw.hideButton === true,
    id: textOf(raw.id) || undefined,
    link: textOf(raw.link) || undefined,
    longest: readRule(rules, "max_length"),
    lowerLabel: textOf(raw.lowerBoundLabel) ?? "",
    optional: raw.optional === true,
    originalIndex: numberOf(raw.originalQuestionIndex),
    scale: numberOf(raw.scale) || 10,
    shortest: readRule(rules, "min_length"),
    shuffles: raw.shuffleOptions === true,
    skipsButton: raw.skipSubmitButton === true,
    text: textOf(raw.question) ?? "",
    type: textOf(raw.type) ?? "",
    upperLabel: textOf(raw.upperBoundLabel) ?? "",
  };
};

export const readSurvey = (raw: Properties): Survey => ({
  appearance: recordOf(raw.appearance),
  conditions: recordOf(raw.conditions),
  id: textOf(raw.id) ?? "",
  iteration: numberOf(raw.current_iteration),
  name: textOf(raw.name),
  partial: raw.enable_partial_responses === true,
  questions: listOf(raw.questions).map(recordOf).map(readQuestion),
  raw,
  schedule: textOf(raw.schedule),
  type: textOf(raw.type) ?? "",
});

const rulesOf = (survey: Survey, kind: string) =>
  listOf(recordOf(survey.conditions[kind]).values).map(recordOf);
export const eventRules = (survey: Survey) => rulesOf(survey, "events");
export const cancelRules = (survey: Survey) => rulesOf(survey, "cancelEvents");
export const actionRules = (survey: Survey) => rulesOf(survey, "actions");

export const isRunning = ({ raw }: Survey) =>
  Boolean(raw.start_date) && !raw.end_date;
export const waitsForTrigger = (survey: Survey) =>
  eventRules(survey).length > 0 || actionRules(survey).length > 0;
/** Whether every trigger shows the survey again. */
export const repeats = (survey: Survey) =>
  (eventRules(survey).length > 0 &&
    recordOf(survey.conditions.events).repeatedActivation === true) ||
  survey.schedule === "always";
export const popupDelay = ({ appearance }: Survey) =>
  numberOf(appearance.surveyPopupDelaySeconds) ?? 0;

/** Change how a survey looks without changing the stored one. */
export const withAppearance = (survey: Survey, changes: Properties): Survey => {
  const appearance = { ...survey.appearance, ...changes };
  return { ...survey, appearance, raw: { ...survey.raw, appearance } };
};
export const sameRound = (first: SurveyRound, second: SurveyRound) =>
  first.id === second.id && first.iteration === second.iteration;
