import type { AnswerMemory } from "./answer-memory.js";
import type { AutoAdvanceOptions } from "./auto-advance.js";
import { armAutoAdvance } from "./auto-advance.js";
import type { Config } from "./config.js";
import type { Mark } from "./guide-marks.js";
import {
  buttonNodes,
  byPoll,
  cutMark,
  elementOf,
  guideContainer,
  nodeId,
  pollOf,
  select,
  selectWith,
  submits,
} from "./guide-marks.js";
import { addNamedRules } from "./guide-styles.js";
import type { Step } from "./guide-types.js";
import {
  advancesAlone,
  choicePolls,
  chooseButton,
  chosenPolls,
  isSurvey,
  isYesNo,
  yesNo,
} from "./yes-no-polls.js";

const mark = "{required/}";
const notice = "Please complete all required questions.";
const disabledRules =
  "._pendo-button:disabled, ._pendo-buttons[disabled] { border: 1px solid #999999 !important; background-color: #cccccc !important; color: #666666 !important; pointer-events: none !important; }";
const polls = "[data-pendo-poll-id]";
const inputs = [
  "textarea",
  'input[type="text"]',
  "select",
  'input[type="radio"]:checked',
];
/** The questions with the mark, without elements that only surround them. */
const questionsIn = (step: Step) => {
  const parts = selectWith(step, polls, mark);
  const innermost = parts.filter(
    (part) => !parts.some((other) => other !== part && part.contains(other))
  );
  return [
    ...new Set([
      ...selectWith(step, '[class*="-poll-question"]', mark),
      ...innermost,
    ]),
  ].filter(
    ({ classList }) => !classList.contains("_pendo-yes-no-poll-question")
  );
};
const star = () => {
  const element = document.createElement("span");
  element.className = "_pendo-required-indicator";
  element.setAttribute("style", "color:red; font-style:italic;");
  element.title = "Question is required";
  element.textContent = " *";
  return element;
};
const holdsMark = (element: Element) =>
  [...element.childNodes].some(
    (child) => child instanceof Text && child.data.includes(mark)
  );
const addStar = (question: HTMLElement) => {
  const parts = [...select(question, "*"), question];
  const holder = parts.find((part) => holdsMark(part)) ?? question;
  for (const part of parts) {
    cutMark(part, mark);
  }
  if (!holder.querySelector("._pendo-required-indicator")) {
    (holder.querySelector("p") ?? holder).append(star());
  }
};
const answerOf = (step: Step, poll: string) =>
  step.view?.base.querySelector<HTMLInputElement>(
    inputs.map((input) => `${byPoll(poll)} ${input}`).join(",")
  )?.value;

interface RequiredMarksOptions extends AutoAdvanceOptions {
  config: Config;
  /** Whether polls outside of surveys go on by themselves. */
  isOn: boolean;
  memory: AnswerMemory;
  signal: AbortSignal;
}
/** The visitor cannot send a step before the questions with `{required/}` have answers. */
export const createRequiredMarks = ({
  config,
  isOn,
  memory,
  signal,
  ...options
}: RequiredMarksOptions): Mark => ({
  accepts: (step) =>
    selectWith(step, `[class*="-poll-question"],${polls}`, mark).length > 0,
  run(step, listen) {
    const base = step.view?.base;
    const senders = buttonNodes(step.content).filter((node) => submits(node));
    const choices = choicePolls(step, isOn);
    const buttons =
      choices.length > 0 ? senders.filter((node) => !isYesNo(node)) : senders;
    const setEnabled = (isEnabled: boolean) => {
      for (const node of buttons) {
        const button = elementOf(step, nodeId(node));
        if (button instanceof HTMLButtonElement) {
          button.disabled = !isEnabled;
          if (button.parentElement) {
            button.parentElement.title = isEnabled ? "" : notice;
          }
        }
      }
    };
    const questions = questionsIn(step);
    for (const question of questions) {
      addStar(question);
    }
    const required = questions.map((question) => pollOf(question) ?? "");
    if (required.length > 0) {
      const remove = addNamedRules(
        "_pendo-guide-required-disabled",
        disabledRules,
        config
      );
      signal.addEventListener("abort", remove, { once: true });
      setEnabled(false);
    }
    let sender: ReturnType<typeof armAutoAdvance>;
    const check = () => {
      if (questions.length === 0) {
        return;
      }
      const chosen = new Set(chosenPolls(step));
      const isComplete =
        required.every((poll) => answerOf(step, poll)) &&
        choices.every((poll) => chosen.has(poll));
      setEnabled(isComplete);
      if (isComplete) {
        sender?.onAnswered();
      } else {
        sender?.cancel();
      }
    };
    for (const question of questions) {
      if (question.classList.contains("_pendo-open-text-poll-question")) {
        select(
          base,
          `${byPoll(pollOf(question) ?? "")}._pendo-open-text-poll-input`
        )[0]?.addEventListener("input", check, { capture: true });
      }
    }
    base?.querySelector(guideContainer)?.addEventListener(
      "click",
      ({ target }) => {
        if (
          !(target instanceof Element) ||
          !target.classList.contains("_pendo-button")
        ) {
          check();
        }
      },
      { capture: true }
    );
    if (choices.length > 0) {
      for (const button of select(base, yesNo)) {
        if (button.dataset.pendoSelected !== "true") {
          button.setAttribute("aria-pressed", "false");
        }
      }
      base?.addEventListener(
        "click",
        (event) => {
          const button =
            event.target instanceof Element && event.target.closest(yesNo);
          if (button) {
            // The button only chooses an answer here. Another one sends it.
            event.stopPropagation();
            chooseButton(step, button);
            check();
          }
        },
        { capture: true }
      );
    }
    const { guide } = step;
    const wasHere =
      guide.steps.some(({ attributes }) => attributes.autoAdvance === true) &&
      memory.wasHere(step);
    if (wasHere) {
      check();
    } else if (isSurvey(guide) || isOn) {
      listen("beforeUnmount", () => sender?.cancel());
      sender = armAutoAdvance(options, {
        buttons,
        choices,
        isSurvey: !advancesAlone(guide, isOn),
        required,
        step,
      });
    }
  },
});
