import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { shows } from "./context.js";
import type { ListContext } from "./context.js";
import { isChoice, isRange, totalsOf } from "./data.js";
import { drawn } from "./icons.js";
import { division, span } from "./parts.js";

const labelOf = ({ label }: Fields) => textOf(label) ?? "";
const idOf = ({ id }: Fields) => String(id);

/** A line with a dot. The scale has five points, from zero to four. */
const buildScale = (point: number, name: string, isWide: boolean) => {
  const height = isWide ? 6 : 2;
  const svg = drawn(
    "svg",
    { height: 10, width: isWide ? "100%" : 300 },
    drawn("rect", {
      height,
      rx: height / 2,
      width: "100%",
      y: 5 - height / 2,
    }),
    drawn("circle", {
      cx: `${(point / 4) * 100}%`,
      cy: 5,
      r: 4.5,
      stroke: "white",
    })
  );
  return element("span", { "aria-label": name, role: "img" }, svg);
};

const buildEnds = (values: Fields, className: string) =>
  division(
    className,
    element("span", {}, textOf(values.min)),
    values.center ? element("span", {}, textOf(values.center)) : undefined,
    element("span", {}, textOf(values.max))
  );

/** The mean answer to a question with a scale. */
const buildMeanRange = ({ look }: ListContext, question: Fields) => {
  const { answer } = question;
  const values = fieldsOf(question.values);
  if (!isNumber(answer) || !isFields(question.values)) {
    return;
  }
  const name = look.say("ariaLabelForRangeAggregate", {
    answer: look.number(answer),
    label: labelOf(question),
    max_value: values.max,
    min_value: values.min,
  });
  return division(
    "summary__custom_question--range",
    element(
      "strong",
      { class: "kl_reviews__summary__custom_question__question--range" },
      labelOf(question)
    ),
    buildScale(answer, name, true),
    buildEnds(values, "summary__custom_question__answer--range")
  );
};

/** An answer that limits the list to customers who gave the same one. */
const makeFilter = (
  { filters, look }: ListContext,
  node: HTMLElement,
  question: Fields,
  answer: string
) => {
  if (look.has("show_custom_questions_filters")) {
    node.classList.add("kl_reviews__clickable_answer");
    node.addEventListener("click", () =>
      filters.toggleAnswer(idOf(question), answer)
    );
  }
};

const buildTotals = (context: ListContext, question: Fields) => {
  const totals = totalsOf(question);
  if (totals.length === 0 || isNumber(question.answer)) {
    return;
  }
  return division(
    "summary__custom_question--text",
    division("summary__custom_question__question--text", labelOf(question)),
    division(
      "summary__custom_question__answer--text",
      ...totals.map(([answer, total], index) => {
        const node = span(
          "summary__custom_question_response",
          answer,
          " (",
          String(total),
          ")",
          " ",
          index < totals.length - 1 ? "·" : "",
          " "
        );
        makeFilter(context, node, question, answer);
        return node;
      })
    )
  );
};

/** The questions of a product, with the scales first. */
export const summaryQuestions = (product: Fields | undefined) => {
  const questions = Object.values(fieldsOf(product?.question_answers)).map(
    fieldsOf
  );
  return [...questions.filter(isRange), ...questions.filter(isChoice)];
};

export const buildSummaryAnswer = (context: ListContext, question: Fields) =>
  isRange(question)
    ? buildMeanRange(context, question)
    : buildTotals(context, question);

const rangeTexts = ["Zero", "One", "Two", "Three", "Four"];

const describeRange = (
  { look }: ListContext,
  question: Fields,
  given: string
) => {
  const values = fieldsOf(question.values);
  const parts: Fields = {
    center_value: values.center,
    label: labelOf(question),
    max_value: values.max,
    min_value: values.min,
    value: given,
  };
  if (question.type === "range") {
    return look.say("ariaLabelForReviewRange", parts);
  }
  const name = /^[0-4]$/u.test(given) ? rangeTexts[Number(given)] : undefined;
  return name ? look.say(`ariaLabelForReviewCenteredRange${name}`, parts) : "";
};

/** What one customer chose on a scale. */
const buildRange = (context: ListContext, question: Fields) => {
  const [first] = listOf(question.answer);
  const given = String(first ?? "");
  const point = Number(given);
  // Klaviyo does not draw a scale for the answer zero either.
  if (!point || !isFields(question.values)) {
    return;
  }
  return division(
    "custom_question_answer",
    element(
      "strong",
      { class: "kl_reviews__custom_question__question--range" },
      labelOf(question)
    ),
    buildScale(point, describeRange(context, question, given), false),
    buildEnds(question.values, "custom_question__answer--range")
  );
};

const buildChoice = (context: ListContext, question: Fields) => {
  const answers = listOf(question.answer).filter((item) => isText(item));
  return division(
    "custom_question_answer",
    element(
      "strong",
      { class: "kl_reviews__custom_question__question--text" },
      labelOf(question)
    ),
    span(
      "custom_question__answer--text",
      ...answers.map((answer, index) => {
        const node = element(
          "span",
          context.look.has("show_custom_questions_filters")
            ? { role: "button", tabindex: 0 }
            : {},
          answer,
          index < answers.length - 1 ? ", " : ""
        );
        makeFilter(context, node, question, answer);
        return node;
      })
    )
  );
};

/** The answers of one customer: choices in one row and scales in another. */
export const buildAnswers = (context: ListContext, review: Fields) => {
  if (!shows(context, "review_custom_questions", false)) {
    return [];
  }
  const questions = Object.values(fieldsOf(review.question_answers)).map(
    fieldsOf
  );
  return [
    questions.filter(isChoice).map((item) => buildChoice(context, item)),
    questions.filter(isRange).map((item) => buildRange(context, item)),
  ]
    .filter((row) => row.length > 0)
    .map((row) => division("review__attributes", ...row));
};
