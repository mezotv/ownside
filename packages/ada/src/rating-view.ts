import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { isRated } from "./messages.js";
import type { ContentOf, Message } from "./messages.js";
import { localize, moods, renderSection } from "./survey-view.js";
import { moodOf } from "./survey.js";
import type {
  Section,
  SurveyAnswers,
  SurveySettings,
  SurveyStyle,
} from "./survey.js";
import { action, setText } from "./ui.js";
import type { Ui } from "./ui.js";

const styles = new Map<string, SurveyStyle>([
  ["emoji", "EMOJI"],
  ["thumbs", "THUMBS"],
]);
const scoreName = (
  { text }: Ui,
  { scale: kind }: ContentOf<"csat">,
  score: number
) => {
  const isThumbs = styles.get(kind) === "THUMBS";
  const mood = isThumbs ? moods[score <= 1 ? 1 : 3] : moods[score - 1];
  const isPlain = kind === "1-7" || kind === "0-10";
  return mood && !isPlain ? text(mood) : String(score);
};

const efforts = [
  "CES_VERY_DIFFICULT",
  "CES_DIFFICULT",
  "CES_SOMEWHAT_DIFFICULT",
  "CES_OKAY",
  "CES_SOMEWHAT_EASY",
  "CES_EASY",
  "CES_VERY_EASY",
] as const;
/** Five steps leave out the texts that say "somewhat". */
const fiveSteps = [0, 1, 3, 5, 6];
const likelihoods = [
  "NPS_NOT_AT_ALL_LIKELY",
  "NPS_VERY_UNLIKELY",
  "NPS_UNLIKELY",
  "NPS_SOMEWHAT_UNLIKELY",
  "NPS_NEUTRAL",
  "NPS_SOMEWHAT_LIKELY",
  "NPS_LIKELY",
  "NPS_VERY_LIKELY",
  "NPS_EXTREMELY_LIKELY",
  "NPS_DEFINITELY_WOULD_RECOMMEND",
] as const;

const isEmptyList = (value: SurveyAnswers[keyof SurveyAnswers]) =>
  Array.isArray(value) && value.length === 0;

const effortName = ({ text }: Ui, value: number, range: number) => {
  const step = range === 7 ? value - 1 : fiveSteps[value - 1];
  const key = step === undefined ? undefined : efforts[step];
  return key ? text(key) : String(value);
};
const likelihoodName = ({ text }: Ui, value: number) => {
  const key = likelihoods[Math.max(value, 1) - 1];
  return key ? text(key) : String(value);
};

const reasonsName = (
  ui: Ui,
  score: number | undefined,
  settings: SurveySettings | undefined
) => {
  const mood =
    settings && score !== undefined ? moodOf(settings, score) : "positive";
  const label =
    mood === "neutral" && settings
      ? localize(ui, settings.reasons.neutral.label)
      : "";
  return (
    label || ui.text(mood === "positive" ? "WHAT_WENT_WELL" : "WHAT_WENT_WRONG")
  );
};

/** Every answer that the service kept, with its question. */
const detailsOf = (
  ui: Ui,
  content: ContentOf<"csat">,
  score: number | undefined,
  settings: SurveySettings | undefined
) => {
  const { text } = ui;
  const { answers } = content;
  const own = (section: Section) =>
    settings ? localize(ui, settings.labels[section]) : "";
  const rows: [string, string][] = [];
  const all = Object.values(settings?.reasons ?? {}).flatMap(
    ({ options }) => options
  );
  const reasons = answers.reasons.flatMap((id) => {
    const reason = all.find((option) => option.id === id);
    return reason ? [localize(ui, reason.label)] : [];
  });
  if (score !== undefined) {
    rows.push([text("SATISFACTION_RATING"), scoreName(ui, content, score)]);
  }
  if (answers.effort !== undefined) {
    rows.push([
      own("customer_effort_score") || text("CES_QUESTION"),
      effortName(ui, answers.effort, settings?.effortRange ?? 5),
    ]);
  }
  if (answers.recommendation !== undefined) {
    rows.push([
      own("net_promoter_score") || text("NPS_QUESTION"),
      likelihoodName(ui, answers.recommendation),
    ]);
  }
  if (reasons.length > 0) {
    rows.push([reasonsName(ui, score, settings), reasons.join(", ")]);
  }
  if (answers.resolved !== undefined) {
    rows.push([
      own("resolution") || text("RESOLUTION"),
      text(answers.resolved ? "YES" : "NO"),
    ]);
  }
  if (answers.comment) {
    rows.push([text("ADDITIONAL_FEEDBACK"), answers.comment]);
  }
  return rows;
};

const renderAnswers = (
  { text }: Ui,
  summary: string,
  rows: readonly [string, string][]
): Child[] => {
  const line = element("div", {}, summary);
  const list = element(
    "div",
    { class: "answers", hidden: true },
    ...rows.map(([name, value]) =>
      element(
        "div",
        {},
        element("div", { class: "strong" }, name),
        element("div", {}, value)
      )
    )
  );
  const toggle = action(
    {
      className: "link more",
      onClick() {
        const isOpen = list.hidden;
        list.hidden = !isOpen;
        line.hidden = isOpen;
        toggle.setAttribute("aria-expanded", String(isOpen));
        setText(toggle, text(isOpen ? "SHOW_LESS" : "SHOW_MORE"));
        toggle.scrollIntoView({ block: "nearest" });
      },
    },
    text("SHOW_MORE")
  );
  toggle.setAttribute("aria-expanded", "false");
  return [line, toggle, list];
};

/** A rating between the messages, or the rating that was given. */
export const renderRating = (
  ui: Ui,
  message: Message,
  content: ContentOf<"csat">
): Child[] => {
  const { engine, text } = ui;
  const { state } = engine;
  const { score } = content;
  const { surveys } = engine.context;
  const settings =
    content.surveyType === "live_chat" ? surveys.agent : surveys.bot;
  const hasAnswers = Object.values(content.answers).some(
    (value) => value !== undefined && value !== "" && !isEmptyList(value)
  );
  if (isRated(content) || hasAnswers) {
    const summary =
      score === undefined
        ? text("THANKS_FOR_FEEDBACK.")
        : text("YOU_RATED_CHAT_AS_", { label: scoreName(ui, content, score) });
    return hasAnswers
      ? renderAnswers(ui, summary, detailsOf(ui, content, score, settings))
      : [element("div", {}, summary)];
  }
  if (!settings) {
    return [];
  }
  return renderSection(ui, "satisfaction", {
    answers: {
      comment: "",
      reasons: [],
      score: state.scores.get(message.key),
    },
    change({ score: chosen }) {
      if (chosen !== undefined) {
        engine.ratings.rate(message, content, chosen);
      }
    },
    settings,
  });
};
