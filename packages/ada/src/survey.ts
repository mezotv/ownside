import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  numberOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { languagesOf } from "./account.js";
import { flagIn, listIn, read, textIn, unwrap } from "./fields.js";
import type { LocalizedText } from "./options.js";

export type SurveyStyle = "EMOJI" | "NUMERIC" | "NUMERIC_TEN" | "THUMBS";
export type Section =
  | "customer_effort_score"
  | "follow_up_feedback"
  | "net_promoter_score"
  | "open_feedback"
  | "resolution"
  | "satisfaction";
export interface Choice {
  id: string;
  label: LocalizedText;
}
export interface SurveySettings {
  effortRange: number;
  enabled: Record<Section, boolean>;
  hint: LocalizedText;
  labels: Record<Section, LocalizedText>;
  order: Section[];
  postChat: boolean;
  reasons: Record<
    "negative" | "neutral" | "positive",
    { label: LocalizedText; options: Choice[] }
  >;
  required: Set<string>;
  satisfiedFrom?: number | undefined;
  style: SurveyStyle;
  unsatisfiedTo?: number | undefined;
}
export interface SurveyAnswers {
  comment: string;
  effort?: number | undefined;
  reasons: string[];
  recommendation?: number | undefined;
  resolved?: boolean | undefined;
  score?: number | undefined;
}

const sections: Section[] = [
  "satisfaction",
  "follow_up_feedback",
  "resolution",
  "open_feedback",
  "customer_effort_score",
  "net_promoter_score",
];
const styles = new Map<Value, SurveyStyle>([
  ["1-10", "NUMERIC_TEN"],
  ["1-5", "NUMERIC"],
  ["emoji", "EMOJI"],
  ["thumbs", "THUMBS"],
]);

const choicesOf = (value: Value): Choice[] =>
  listOf(value).flatMap((item) => {
    if (isText(item)) {
      return item ? [{ id: item, label: { en: item } }] : [];
    }
    const id = textIn(fieldsOf(item), "id");
    return id ? [{ id, label: languagesOf(fieldsOf(item).label) }] : [];
  });

const reasonsOf = (source: Fields, kind: string) => ({
  label: languagesOf(source[`follow_up_feedback_${kind}_label`]),
  options: choicesOf(source[`follow_up_${kind}_feedback_options`]),
});

const byName = <Item>(value: (name: Section) => Item) => ({
  customer_effort_score: value("customer_effort_score"),
  follow_up_feedback: value("follow_up_feedback"),
  net_promoter_score: value("net_promoter_score"),
  open_feedback: value("open_feedback"),
  resolution: value("resolution"),
  satisfaction: value("satisfaction"),
});

/** Read how an account asks for a rating. */
export const readSurvey = (body: Value): SurveySettings | undefined => {
  if (!isFields(body)) {
    return;
  }
  const source = unwrap(body);
  const order = listIn(source, "order").flatMap(
    (name) => sections.find((section) => section === name) ?? []
  );
  const map = fieldsOf(source.csat_score_map);
  return {
    effortRange: numberOf(source.customer_effort_score_range) ?? 5,
    enabled: byName(
      (name) => flagIn(source, `${name}_is_enabled`) ?? name === "satisfaction"
    ),
    hint: languagesOf(source.open_feedback_hint),
    labels: byName((name) => languagesOf(source[`${name}_label`])),
    order: order.length > 0 ? order : sections,
    postChat: flagIn(source, "post_chat_survey_is_enabled") ?? true,
    reasons: {
      negative: reasonsOf(source, "negative"),
      neutral: reasonsOf(source, "neutral"),
      positive: reasonsOf(source, "positive"),
    },
    required: new Set(listIn(source, "required")),
    satisfiedFrom: numberOf(map.satisfied_from),
    style: styles.get(read(source, "satisfaction_style")) ?? "EMOJI",
    unsatisfiedTo: numberOf(map.unsatisfied_to),
  };
};

const lowestGood = { EMOJI: 4, NUMERIC: 4, NUMERIC_TEN: 7, THUMBS: 1 };
export const moodOf = (settings: SurveySettings, score: number) => {
  const { reasons, satisfiedFrom, style, unsatisfiedTo } = settings;
  if (satisfiedFrom !== undefined && score >= satisfiedFrom) {
    return "positive";
  }
  if (unsatisfiedTo !== undefined && score <= unsatisfiedTo) {
    return "negative";
  }
  if (satisfiedFrom !== undefined || unsatisfiedTo !== undefined) {
    return reasons.neutral.options.length > 0 ? "neutral" : "negative";
  }
  return score < lowestGood[style] ? "negative" : "positive";
};

/** The page always gets a score between one and five. */
export const publicScore = (style: SurveyStyle, score: number) => {
  if (style === "NUMERIC_TEN") {
    return score / 2;
  }
  return style === "THUMBS" ? score * 4 + 1 : score;
};

export const scoresOf = (style: SurveyStyle) => {
  if (style === "THUMBS") {
    return [1, 0];
  }
  const count = style === "NUMERIC_TEN" ? 10 : 5;
  return Array.from({ length: count }, (_item, index) => index + 1);
};

/** Whether a survey has questions besides the rating itself. */
export const hasMore = ({ enabled }: SurveySettings) =>
  sections.some((name) => name !== "satisfaction" && enabled[name]);

/** The choices that fit a rating. */
export const reasonsFor = (
  settings: SurveySettings,
  score: number | undefined
) =>
  settings.reasons[score === undefined ? "positive" : moodOf(settings, score)];

/** The questions in their order. The reasons need options to choose from. */
export const sectionsOf = (settings: SurveySettings, score?: number) =>
  settings.order.filter(
    (name) =>
      settings.enabled[name] &&
      (name !== "follow_up_feedback" ||
        reasonsFor(settings, score).options.length > 0)
  );

/** Whether every question that needs an answer has one. */
export const isComplete = (
  settings: SurveySettings,
  answers: SurveyAnswers
) => {
  const given: Record<Section, boolean> = {
    customer_effort_score: answers.effort !== undefined,
    follow_up_feedback: answers.reasons.length > 0,
    net_promoter_score: answers.recommendation !== undefined,
    open_feedback: answers.comment.trim() !== "",
    resolution: answers.resolved !== undefined,
    satisfaction: answers.score !== undefined,
  };
  return sectionsOf(settings, answers.score).every(
    (name) => !settings.required.has(name) || given[name]
  );
};
