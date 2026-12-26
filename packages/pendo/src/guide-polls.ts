import type { PollAnswer } from "./guide-events.js";
import type { Step } from "./guide-types.js";
import { leadingInteger } from "./lengths.js";

const pollOf = (element: HTMLElement) => element.dataset.pendoPollId ?? "";
const fields = [
  "textarea",
  'input[type="text"]',
  "input:not([type])",
  "select",
  'input[type="radio"]:checked',
].join(",");
const isField = (
  element: Element | null
): element is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
  element instanceof HTMLInputElement ||
  element instanceof HTMLSelectElement ||
  element instanceof HTMLTextAreaElement;
const yesNo = 'button[data-pendo-poll-type="yesNo"]';

/** Read what a visitor filled in. A yes or no button answers by being pressed. */
export const readAnswers = (step: Step, pressed?: Element): PollAnswer[] => {
  const base = step.view?.base;
  if (!base) {
    return [];
  }
  const isAnswer =
    pressed instanceof HTMLButtonElement && pressed.matches(yesNo);
  const buttons = isAnswer
    ? [pressed]
    : [
        ...base.querySelectorAll<HTMLButtonElement>(
          `${yesNo}[data-pendo-selected="true"]`
        ),
      ];
  const answers = buttons.map((button): PollAnswer => ({
    pollId: pollOf(button),
    value: leadingInteger(button.value),
  }));
  for (const element of base.querySelectorAll<HTMLElement>(
    "[data-pendo-poll-id]"
  )) {
    const field = element.querySelector(fields);
    if (isField(field) && field.value) {
      const id = pollOf(element);
      const poll = step.guide.polls.find((item) => item.id === id);
      answers.push({
        pollId: id,
        value: poll?.numericResponses
          ? leadingInteger(field.value)
          : field.value,
      });
    }
  }
  return answers;
};
/** The question that follows a rating names the field for its answer. */
export const nameFollowUp = (base: HTMLElement, pressed: Element) => {
  const value = pressed.getAttribute("value") ?? "";
  if (
    !pressed.parentElement?.className.includes(
      `_pendo-nps-poll-${value}-wrapper`
    )
  ) {
    return;
  }
  const field = base.querySelector("._pendo-nps-open-text-poll-input");
  for (const question of base.querySelectorAll<HTMLElement>(
    "._pendo-nps-open-text-poll-question"
  )) {
    if (question.style.display !== "none") {
      field?.setAttribute("aria-labelledby", question.id);
    }
  }
};
