import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { createCountdown } from "./countdown.js";
import { localized } from "./labels.js";
import type { LocalizedText } from "./options.js";
import { reasonsFor, scoresOf } from "./survey.js";
import type { Section, SurveyAnswers, SurveySettings } from "./survey.js";
import { action, moveWithArrows, status } from "./ui.js";
import type { Ui } from "./ui.js";

export type SurveyChange = Partial<SurveyAnswers>;
interface SurveyOptions {
  answers: SurveyAnswers;
  change: (change: SurveyChange) => void;
  settings: SurveySettings;
}
interface Scale {
  chosen: number | undefined;
  name: string;
  onChoose: (value: number) => void;
  options: { label: string; shown: Child; value: number }[];
}

const commentLimit = 320;
const faces = ["😠", "🙁", "😐", "🙂", "😍"];
export const moods = [
  "CSAT_TERRIBLE",
  "CSAT_BAD",
  "CSAT_OKAY",
  "CSAT_GOOD",
  "CSAT_EXCELLENT",
] as const;

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

const scale = ({ chosen, name, onChoose, options }: Scale) => {
  const group = element("div", {
    "aria-label": name,
    class: options.length > 6 ? "scale long" : "scale",
    role: "radiogroup",
  });
  for (const [index, { label, shown, value }] of options.entries()) {
    const isChosen = chosen === value;
    const button = action(
      {
        checked: isChosen,
        className: "score",
        focus: `${name}-${value}`,
        label,
        onClick: () => onChoose(value),
        role: "radio",
      },
      shown
    );
    const isFirst = chosen === undefined && index === 0;
    button.tabIndex = isChosen || isFirst ? 0 : -1;
    group.append(button);
  }
  moveWithArrows(group, "[role=radio]");
  return group;
};
const ends = (low: string, high: string) =>
  element(
    "div",
    { class: "ends" },
    element("span", {}, low),
    " ",
    element("span", {}, high)
  );

const satisfaction = (
  { text }: Ui,
  { answers, change, settings }: SurveyOptions,
  name: string
) => {
  const { style } = settings;
  const labelOf = (value: number) => {
    if (style === "THUMBS") {
      return text(value ? "CSAT_GOOD" : "CSAT_BAD");
    }
    const mood = moods[value - 1];
    return style === "EMOJI" && mood
      ? `${value} ${text(mood)}`
      : `${text("RATING")} ${value}`;
  };
  const shownOf = (value: number) => {
    if (style === "THUMBS") {
      return value ? "👍" : "👎";
    }
    return style === "EMOJI" ? (faces[value - 1] ?? "") : String(value);
  };
  const isNumeric = style === "NUMERIC" || style === "NUMERIC_TEN";
  return [
    scale({
      chosen: answers.score,
      name,
      onChoose: (score) => change({ score }),
      options: scoresOf(style).map((value) => ({
        label: labelOf(value),
        shown: shownOf(value),
        value,
      })),
    }),
    isNumeric
      ? ends(
          capitalize(text("CSAT_TERRIBLE")),
          capitalize(text("CSAT_EXCELLENT"))
        )
      : undefined,
  ];
};

const numbers = (
  name: string,
  from: number,
  to: number,
  chosen: number | undefined,
  onChoose: (value: number) => void
) =>
  scale({
    chosen,
    name,
    onChoose,
    options: Array.from({ length: to - from + 1 }, (_item, index) => ({
      label: `${name} ${from + index}`,
      shown: String(from + index),
      value: from + index,
    })),
  });

const comment = (
  { text }: Ui,
  { answers, change }: SurveyOptions,
  name: string,
  hint: string
) => {
  const limit = element(
    "span",
    { class: "sr", id: "comment-limit" },
    text("MAX_CHARACTER_COUNT", { maxCharCount: commentLimit })
  );
  const reached = status();
  const countdown = createCountdown(reached, text, [50, 20, 0]);
  const field = element("textarea", {
    "aria-describedby": "comment-limit",
    "aria-label": name,
    class: "comment",
    "data-focus": "comment",
    maxlength: commentLimit,
    placeholder: hint,
    rows: 3,
  });
  field.setAttribute("placeholder", hint);
  field.value = answers.comment;
  countdown(field.value.length, commentLimit);
  field.addEventListener("input", () => {
    change({ comment: field.value });
    countdown(field.value.length, commentLimit);
  });
  return [field, limit, reached];
};

export const localize = (ui: Ui, texts: LocalizedText) => {
  const { account, labels } = ui.engine.context;
  return localized(texts, labels.language, account.language) ?? "";
};

/** One question of a survey. */
export const renderSection = (
  ui: Ui,
  section: Section,
  options: SurveyOptions
): Child[] => {
  const { text } = ui;
  const { answers, change, settings } = options;
  const reasons = reasonsFor(settings, answers.score);
  const own = localize(
    ui,
    section === "follow_up_feedback" ? reasons.label : settings.labels[section]
  );
  const defaults: Record<Section, string> = {
    customer_effort_score: "",
    follow_up_feedback: text(
      reasons === settings.reasons.negative
        ? "WHAT_WENT_WRONG"
        : "WHAT_WENT_WELL"
    ),
    net_promoter_score: "",
    open_feedback: text("ADDITIONAL_FEEDBACK"),
    resolution: text("RESOLUTION"),
    satisfaction: text("RATE_YOUR_CHAT"),
  };
  const name = own || defaults[section];
  const body = (): Child[] => {
    switch (section) {
      case "customer_effort_score": {
        return [
          numbers(name, 1, settings.effortRange, answers.effort, (effort) =>
            change({ effort })
          ),
          ends(text("CES_VERY_DIFFICULT"), text("CES_VERY_EASY")),
        ];
      }
      case "follow_up_feedback": {
        return [
          element(
            "div",
            { "aria-label": name, class: "reasons", role: "toolbar" },
            ...reasons.options.map(({ id, label }) => {
              const isChosen = answers.reasons.includes(id);
              return action(
                {
                  className: "chip",
                  focus: `reason-${id}`,
                  onClick: () =>
                    change({
                      reasons: isChosen
                        ? answers.reasons.filter((reason) => reason !== id)
                        : [...answers.reasons, id],
                    }),
                  pressed: isChosen ? true : undefined,
                },
                localize(ui, label)
              );
            })
          ),
        ];
      }
      case "net_promoter_score": {
        return [
          numbers(name, 0, 10, answers.recommendation, (recommendation) =>
            change({ recommendation })
          ),
          ends(
            text("NPS_NOT_AT_ALL_LIKELY"),
            text("NPS_DEFINITELY_WOULD_RECOMMEND")
          ),
        ];
      }
      case "open_feedback": {
        return comment(ui, options, name, localize(ui, settings.hint));
      }
      case "resolution": {
        const chosen =
          answers.resolved === undefined ? undefined : Number(answers.resolved);
        return [
          scale({
            chosen,
            name,
            onChoose: (value) => change({ resolved: value === 1 }),
            options: [
              { label: text("YES"), shown: text("YES"), value: 1 },
              { label: text("NO"), shown: text("NO"), value: 0 },
            ],
          }),
        ];
      }
      default: {
        return satisfaction(ui, options, name);
      }
    }
  };
  return [element("h2", { class: "question" }, name), ...body()];
};
