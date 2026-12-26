import {
  copyValue,
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { readRules } from "../settings.js";
import type { TargetingRule } from "../settings.js";

const local = ["popover", "full_screen", "inline", "button", "bubble"] as const;
const external = ["external_link", "mobile_popover"] as const;
export type DisplayType = (typeof local)[number] | (typeof external)[number];

const readDisplay = (value: Value) =>
  [...local, ...external].find((name) => name === value);
/** These surveys run on a page of their own, so they only appear in an embed. */
export const isExternal = (display: DisplayType) =>
  external.some((name) => name === display);

export interface Choice {
  hasComment: boolean;
  index: number;
  text: string;
}
export interface Picture {
  alt: string;
  path: string;
  thumbnail: string;
}
export interface Question {
  choices: Choice[];
  description: string;
  labels: string[];
  next: string | undefined;
  nextByAnswer: Value[];
  nextIfSkipped: string | undefined;
  picture: Picture | undefined;
  reaction: string | undefined;
  required: boolean;
  text: string;
  type: string;
  uuid: string;
}

const readPicture = (raw: Fields): Picture | undefined => {
  const path = textOf(raw.image_path);
  const thumbnail = textOf(raw.image_thumbnail_path);
  return path && thumbnail
    ? { alt: textOf(raw.image_alt) ?? "", path, thumbnail }
    : undefined;
};
const readQuestion = (raw: Fields): Question => ({
  choices: listOf(raw.answers)
    .filter(isFields)
    .map((answer) => ({
      hasComment: Boolean(answer.comments),
      index: numberOf(answer.index) ?? 0,
      text: textOf(answer.text) ?? "",
    })),
  description: textOf(raw.description) ?? "",
  labels: listOf(raw.labels).map((label) => textOf(fieldsOf(label).text) ?? ""),
  next: textOf(raw.next),
  nextByAnswer: listOf(raw.nextByAnswer),
  nextIfSkipped: textOf(raw.nextIfSkipped),
  picture: readPicture(raw),
  reaction: textOf(raw.reaction_style),
  required: Boolean(raw.required),
  text: textOf(raw.text) ?? "",
  type: textOf(raw.type) ?? "",
  uuid: textOf(raw.uuid) ?? "",
});

const shuffle = <Item>(items: readonly Item[]) => {
  const rest = [...items];
  const shuffled: Item[] = [];
  while (rest.length > 0) {
    shuffled.unshift(
      ...rest.splice(Math.floor(Math.random() * rest.length), 1)
    );
  }
  return shuffled;
};
/** Number the answers and then put them in the order that this visitor sees. */
const arrange = (question: Fields) => {
  if (!Array.isArray(question.answers)) {
    return;
  }
  const answers = question.answers
    .filter(isFields)
    .map((answer, index): Fields => ({ ...answer, index }));
  if (question.randomize_answer_order) {
    const kept = question.pin_last_to_bottom ? answers.splice(-1) : [];
    question.answers = [...shuffle(answers), ...kept];
  } else {
    question.answers = answers;
  }
};

/** What decides whether and when a survey or an invitation appears. */
export interface Candidate {
  condition: string | undefined;
  created: number;
  delay: number;
  display: DisplayType | undefined;
  id: string;
  logic: "and" | "or" | undefined;
  percentage: number | undefined;
  raw: Fields;
  rules: TargetingRule[];
}
const idOf = (raw: Fields) => textOf(raw.id) ?? String(numberOf(raw.id) ?? "");
const readCreated = (value: Value) =>
  numberOf(value) ?? (Number(textOf(value)) || 0);
export const readCandidate = (raw: Fields): Candidate => {
  const logic = raw.targeting_user_attribute_match_logic;
  return {
    condition: textOf(raw.display_condition),
    created: readCreated(raw.created_epoch_time),
    delay: Number(raw.display_delay ?? 0) || 0,
    display: readDisplay(raw.display_type),
    id: idOf(raw),
    logic: logic === "or" || logic === "and" ? logic : undefined,
    percentage: numberOf(raw.targeting_percentage),
    raw,
    rules: readRules(raw.targeting),
  };
};

/** Read one survey for one showing. Each showing shuffles the answers again. */
export const readPoll = (source: Fields, display: DisplayType) => {
  const raw = copyValue(source);
  const content = fieldsOf(raw.content);
  const rawQuestions = listOf(content.questions).filter(isFields);
  for (const question of rawQuestions) {
    arrange(question);
  }
  return {
    accent: textOf(raw.button_color) || "#324FBE",
    askForConsent: Boolean(raw.ask_for_consent),
    background: textOf(raw.background) || "#ffffff",
    buttonLabel: textOf(raw.button_survey_label),
    connect: textOf(raw.connect_visit_data),
    css: fieldsOf(raw.custom_css),
    display,
    /** Hotjar uses the ID as it is in the settings, which can be a number. */
    eventId: raw.id,
    id: idOf(raw),
    language: textOf(raw.language) ?? "en",
    logo: textOf(raw.logo_path) || textOf(raw.logo_url),
    parent: textOf(raw.parent_element_selector),
    persist: textOf(raw.persist_condition),
    picture: Boolean(raw.auto_screenshot) && !isExternal(display),
    position: textOf(raw.position) ?? "bottom_right",
    questions: rawQuestions.map(readQuestion),
    raw,
    rawQuestions,
    showLegal: Boolean(raw.show_legal),
    skin: raw.skin === "dark" ? ("dark" as const) : ("light" as const),
    submitted: false,
    thanks: textOf(content.thankyou) ?? "",
    tracksInteraction: Boolean(raw.etr_enabled),
  };
};
export type Poll = ReturnType<typeof readPoll>;

/** Pictures come from the page, from another address or from Hotjar. */
export const pictureUrl = (path: string, host: string) =>
  /^(?:data:image|blob:|http)/u.test(path) ? path : `https://${host}/${path}`;
