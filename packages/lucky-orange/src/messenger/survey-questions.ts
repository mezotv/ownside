import { fieldsOf, isFields, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Kit } from "./kit.js";

const mostStars = 5;

export interface QuestionParts {
  /** Remember an answer. The survey goes on when the answer is complete. */
  answer: (value: Value, isComplete: boolean) => void;
  question: Fields;
  value: Value;
}

const createStars = (
  { button, make }: Kit,
  { answer, value }: QuestionParts
) => {
  const stars = Array.from({ length: mostStars }, (_item, index) =>
    button(
      `${index + 1} of ${mostStars}`,
      () => {
        for (const [place, star] of stars.entries()) {
          star.setAttribute("aria-pressed", String(place <= index));
        }
        answer(index + 1, true);
      },
      {
        "aria-pressed": String(index < Number(value ?? 0)),
        class: "icon star",
        icon: "star",
      }
    )
  );
  return make("div", { class: "answers stars", role: "group" }, ...stars);
};
const createThumbs = (
  { button, make }: Kit,
  { answer, value }: QuestionParts
) => {
  const thumb = (choice: boolean) =>
    button(choice ? "Like" : "Dislike", () => answer(choice, true), {
      "aria-pressed": String(value === choice),
      class: choice ? "icon thumb like" : "icon thumb dislike",
      icon: choice ? "like" : "dislike",
    });
  return make(
    "div",
    { class: "answers thumbs", role: "group" },
    thumb(true),
    thumb(false)
  );
};
const createChoices = (
  { make }: Kit,
  { answer, question, value }: QuestionParts
) => {
  const { choices, multipleSelect } = fieldsOf(question.meta);
  const labels = listOf(choices)
    .filter(isFields)
    .map(({ name, preview }) => textOf(name) || textOf(preview) || "");
  const isMultiple = multipleSelect === true;
  let chosen = listOf(value).map(String);
  return make(
    "div",
    { class: "answers choices", role: "group" },
    ...labels.map((label) => {
      const input = make("input", {
        name: "choice",
        type: isMultiple ? "checkbox" : "radio",
        value: label,
      });
      input.checked = isMultiple ? chosen.includes(label) : value === label;
      input.addEventListener("change", () => {
        if (isMultiple) {
          chosen = input.checked
            ? [...chosen, label]
            : chosen.filter((item) => item !== label);
          answer(chosen, false);
        } else {
          answer(label, true);
        }
      });
      return make("label", {}, input, make("span", {}, label));
    })
  );
};
const createText = (
  { make }: Kit,
  { answer, question, value }: QuestionParts
) => {
  const { comment, commentPreview } = fieldsOf(question.meta);
  const placeholder = textOf(comment) || textOf(commentPreview) || "";
  const field = make("textarea", {
    "aria-label": placeholder || textOf(question.title),
    placeholder,
    rows: "3",
  });
  field.value = textOf(value) ?? "";
  field.addEventListener("input", () => answer(field.value, false));
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (field.value) {
        answer(field.value, true);
      }
    }
  });
  return make("div", { class: "answers" }, field);
};

/** The answers to a question. Unknown types have none. */
export const createAnswers = (kit: Kit, parts: QuestionParts) => {
  switch (parts.question.type) {
    case "rating": {
      return createStars(kit, parts);
    }
    case "likeDislike": {
      return createThumbs(kit, parts);
    }
    case "multipleChoice": {
      return createChoices(kit, parts);
    }
    case "longText": {
      return createText(kit, parts);
    }
    default: {
      return kit.make("div", { class: "answers" });
    }
  }
};
/** Low ratings get their own closing words. */
export const isLowRating = (question: Fields, value: Value) =>
  (question.type === "rating" && Number(value) <= 3) ||
  (question.type === "likeDislike" && !value);
