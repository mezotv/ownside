import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { scoreGroup } from "./answers.js";
import type { Reply } from "./answers.js";
import type { SurveyLabels } from "./labels.js";
import { decorate } from "./look.js";
import type { Choice, Question } from "./model.js";

export interface ControlOptions {
  css: Fields;
  /** IDs of the elements that describe the question. */
  describedBy: string;
  /** A reply to start with. */
  draft?: Reply | undefined;
  labels: SurveyLabels;
  labelledBy: string;
  onChange: (reply: Reply, isValid: boolean) => void;
  onSubmit: () => void;
}
type Control = (question: Question, options: ControlOptions) => HTMLElement;

const address = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const submitsWith = ({ ctrlKey, key, metaKey }: KeyboardEvent) =>
  key === "Enter" && (ctrlKey || metaKey);

const writing: Control = (
  { required, type },
  { css, describedBy, draft, labelledBy, labels, onChange, onSubmit }
) => {
  const isEmail = type === "email";
  const shared = {
    "aria-describedby": describedBy,
    "aria-labelledby": labelledBy,
    class: "field",
    required,
  };
  const field =
    type === "single-open-ended-multiple-line"
      ? element("textarea", { ...shared, rows: 4 })
      : element("input", {
          ...shared,
          autocomplete: isEmail && "email",
          type: isEmail ? "email" : "text",
        });
  if (draft && !Array.isArray(draft)) {
    field.value = draft.text;
  }
  const problem = element("div", { role: "alert" });
  const isValid = () =>
    isEmail ? address.test(field.value) : field.validity.valid;
  field.addEventListener("input", () => {
    if (isValid()) {
      problem.textContent = "";
    }
    onChange({ index: null, text: field.value }, isValid());
  });
  field.addEventListener("blur", () => {
    problem.textContent =
      isEmail && field.value && !isValid() ? labels.invalidEmail : "";
  });
  const onKey = (event: KeyboardEvent) => {
    if (submitsWith(event) && isValid()) {
      event.preventDefault();
      onSubmit();
    }
  };
  field.addEventListener("keydown", (event) => {
    if (event instanceof KeyboardEvent) {
      onKey(event);
    }
  });
  return element(
    "div",
    { class: "fields" },
    decorate(field, css.answerBody),
    isEmail ? problem : null
  );
};

interface Chosen {
  choice: Choice;
  comment: string;
}
const choosing: Control = (
  { choices, required, type, uuid },
  { css, describedBy, draft, labelledBy, labels, onChange }
) => {
  const isMultiple = type === "multiple-close-ended";
  const replies = [draft ?? []].flat();
  let chosen: Chosen[] = [];
  const report = () =>
    onChange(
      chosen.map(({ choice, comment }) => ({
        comment,
        index: choice.index,
        text: choice.text,
      })),
      chosen.length > 0 &&
        chosen.every(({ choice, comment }) => !choice.hasComment || comment)
    );
  const rows = choices.map((choice) => {
    const earlier = replies.find(({ index }) => index === choice.index);
    const input = element("input", {
      checked: earlier !== undefined,
      name: uuid,
      type: isMultiple ? "checkbox" : "radio",
      value: String(choice.index),
    });
    const area = element("textarea", {
      class: "field",
      required: true,
      rows: 3,
    });
    const comment = element(
      "label",
      { class: "fields", hidden: !(earlier && choice.hasComment) },
      labels.comment,
      area
    );
    const entry: Chosen = { choice, comment: earlier?.comment ?? "" };
    area.value = entry.comment;
    if (earlier) {
      chosen.push(entry);
    }
    area.addEventListener("input", () => {
      entry.comment = area.value;
      report();
    });
    return { area, comment, entry, input };
  });
  const update = () => {
    for (const { comment, entry, input } of rows) {
      comment.hidden = !(input.checked && entry.choice.hasComment);
    }
    report();
  };
  const group = element("div", {
    "aria-describedby": describedBy,
    "aria-labelledby": labelledBy,
    "aria-required": isMultiple ? undefined : String(required),
    class: "fields",
    role: isMultiple ? "group" : "radiogroup",
  });
  const choose = (entry: Chosen, isChecked: boolean) => {
    const others = isMultiple ? chosen.filter((item) => item !== entry) : [];
    chosen = isChecked ? [...others, entry] : others;
    update();
  };
  for (const { comment, entry, input } of rows) {
    input.addEventListener("change", () => choose(entry, input.checked));
    const label = element(
      "label",
      { class: "option" },
      input,
      element("span", {}, entry.choice.text)
    );
    group.append(
      decorate(label, css.answerBody),
      ...(entry.choice.hasComment ? [comment] : [])
    );
  }
  return group;
};

const ranges = new Map<string, readonly [first: number, last: number]>([
  ["net-promoter-score", [0, 10]],
  ["rating-scale-5", [1, 5]],
  ["rating-scale-7", [1, 7]],
  ["reaction", [1, 5]],
]);
/** The first and the last score of a scale. */
export const scaleRange = ({ reaction, type }: Question) =>
  type === "reaction" && !reaction ? undefined : ranges.get(type);
const faces = ["😡", "🙁", "😐", "🙂", "😍"];
const scoring: Control = (
  question,
  { css, describedBy, draft, labelledBy, onChange }
) => {
  const range = scaleRange(question);
  if (!range) {
    return element("div");
  }
  const { labels, reaction, required, type, uuid } = question;
  const [first, last] = range;
  const isReaction = type === "reaction";
  const scores = Array.from(
    { length: last - first + 1 },
    (_, index) => first + index
  );
  const row = element("div", {
    "aria-describedby": describedBy,
    "aria-labelledby": labelledBy,
    "aria-required": String(required),
    class: "scale",
    role: "radiogroup",
  });
  const buttons = scores.map((score) => {
    const input = element("input", {
      "aria-label": String(score),
      checked: draft && !Array.isArray(draft) && draft.text === String(score),
      name: uuid,
      type: "radio",
      value: String(score),
    });
    const face = reaction === "star" ? "★" : faces[score - 1];
    const button = element(
      "label",
      { class: "score" },
      input,
      element(
        "span",
        { "aria-hidden": "true" },
        isReaction ? face : String(score)
      )
    );
    return { button: decorate(button, css.answerBody), input, score };
  });
  for (const { button, input, score } of buttons) {
    input.addEventListener("change", () => {
      for (const other of buttons) {
        other.button.classList.toggle("lit", other.score <= score);
      }
      onChange({ index: scoreGroup(type, score), text: String(score) }, true);
    });
    row.append(button);
  }
  const [low = "", high = ""] = labels;
  return element(
    "div",
    {
      class: `fields${isReaction ? " reaction" : ""}`,
      "data-look": isReaction && reaction,
    },
    row,
    low || high
      ? element(
          "div",
          { "aria-hidden": "true", class: "ends" },
          decorate(element("span", {}, low), css.scoreLabel),
          decorate(element("span", {}, high), css.scoreLabel)
        )
      : null
  );
};

const controls = new Map<string, Control>([
  ["email", writing],
  ["multiple-close-ended", choosing],
  ["net-promoter-score", scoring],
  ["rating-scale-5", scoring],
  ["rating-scale-7", scoring],
  ["reaction", scoring],
  ["single-close-ended", choosing],
  ["single-open-ended-multiple-line", writing],
  ["single-open-ended-single-line", writing],
  ["yes-no", choosing],
]);
/** Build the control of a question. Titles without a question have none. */
export const createControl: (
  ...parameters: Parameters<Control>
) => HTMLElement | undefined = (question, options) =>
  controls.get(question.type)?.(question, options);
