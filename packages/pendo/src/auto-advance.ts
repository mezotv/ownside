import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import {
  actionsOf,
  byPoll,
  elementOf,
  nodeId,
  pollOf,
  select,
  submits,
} from "./guide-marks.js";
import { readAnswers } from "./guide-polls.js";
import type { Step } from "./guide-types.js";
import { parameterOf } from "./paths.js";

const answerRest = 250;
const typedFields = 'textarea,input[type="text"],input[type="checkbox"],select';
export interface AutoAdvanceOptions {
  /** Do what a button of the step does. */
  act: (step: Step, action: Fields, button: HTMLElement) => void;
  /** Report the click that the visitor did not have to make. */
  report: (step: Step, buttonId: string, action: Fields) => void;
}
interface AdvanceRequest {
  buttons: Fields[];
  /** Polls that buttons of the step answer. */
  choices: string[];
  isSurvey: boolean;
  required: string[];
  step: Step;
}
/** Only steps with nothing to type and an answer to every poll can go on alone. */
const canFinish = ({ choices, required, step }: AdvanceRequest) => {
  const base = step.view?.base;
  if (!base || base.querySelector(typedFields)) {
    return false;
  }
  const polls = [
    ...new Set(
      select(base, "[data-pendo-poll-id]").map((item) => pollOf(item) ?? "")
    ),
  ];
  return (
    polls.length > 0 &&
    polls.every(
      (poll) =>
        choices.includes(poll) ||
        (required.includes(poll) &&
          base.querySelector(`input[type="radio"]${byPoll(poll)}`) !== null)
    )
  );
};
/** Hide the button of a step, and send the answers soon after the last one. */
export const armAutoAdvance = (
  { act, report }: AutoAdvanceOptions,
  request: AdvanceRequest
) => {
  const { buttons, isSurvey, step } = request;
  const [node, ...others] = buttons;
  const actions = node ? actionsOf(node) : [];
  const [action] = actions;
  const button = node && elementOf(step, nodeId(node));
  if (
    step.attributes.autoAdvance !== true ||
    others.length > 0 ||
    !button ||
    !action ||
    actions.length !== 1 ||
    !submits(node) ||
    !canFinish(request)
  ) {
    return;
  }
  const { display } = button.style;
  const show = (value: string) => {
    button.style.display = value;
    step.view?.fit();
    if (!isSurvey) {
      step.view?.place();
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isSent = false;
  const send = () => {
    isSent = true;
    const hasAnswers = readAnswers(step).length > 0;
    if (!isSurvey) {
      const goal =
        action.action === "submitPollAndGoToStep"
          ? {
              guideStepId: textOf(parameterOf(action.parameters, "goToStepId")),
            }
          : {};
      report(step, button.id, { action: action.action, ...goal });
    }
    if (!action.ignore) {
      act(step, action, button);
    }
    if (!isSurvey && !hasAnswers && step.view) {
      show(display);
    }
  };
  show("none");
  if (button.parentElement) {
    // The notice explains a button that nobody sees now.
    button.parentElement.title = "";
  }
  return {
    cancel: () => clearTimeout(timer),
    onAnswered() {
      clearTimeout(timer);
      if (!isSent) {
        timer = setTimeout(send, answerRest);
      }
    },
  };
};
