import {
  actionsOf,
  buttonNodes,
  byPoll,
  pollOf,
  select,
  submits,
} from "./guide-marks.js";
import type { Guide, Step } from "./guide-types.js";
import { textAt } from "./paths.js";

export const yesNo = 'button[data-pendo-poll-type="yesNo"]';
const selected = `${yesNo}[data-pendo-selected="true"]`;
/** Mark the chosen button with a ring, or with the system colors for a selection. */
export const yesNoRules = `${selected} { box-shadow: currentcolor 0 0 0 2px inset !important; }
@media (forced-colors: active) {
  ${selected} { background: Highlight !important; color: HighlightText !important; forced-color-adjust: none; }
}`;
export const isSurvey = ({ attributes }: Guide) => Boolean(attributes.surveyId);
/** Whether polls of the guide, and not of a survey, go on by themselves. */
export const advancesAlone = (guide: Guide, isOn: boolean) =>
  isOn && !isSurvey(guide);
export const isYesNo = (node: Parameters<typeof textAt>[0]) =>
  textAt(node, "props.data-pendo-poll-type") === "yesNo";
export const chooseButton = (step: Step, chosen: Element) => {
  const poll = byPoll(pollOf(chosen) ?? "");
  for (const button of select(step.view?.base, `${yesNo}${poll}`)) {
    const isChosen = String(button === chosen);
    button.dataset.pendoSelected = isChosen;
    button.setAttribute("aria-pressed", isChosen);
  }
};
export const chosenPolls = (step: Step) =>
  select(step.view?.base, selected).map((button) => pollOf(button));
/**
 * The polls of a step whose buttons only choose an answer. That needs another poll and
 * one button that sends all answers, else a press of the button is the answer.
 */
export const choicePolls = (step: Step, isOn: boolean): string[] => {
  if (
    !advancesAlone(step.guide, isOn) ||
    step.attributes.autoAdvance !== true
  ) {
    return [];
  }
  const nodes = buttonNodes(step.content);
  const choices = nodes.filter((node) => isYesNo(node));
  const senders = nodes.filter((node) => !isYesNo(node) && submits(node));
  const onlySubmit = choices.every((node) => {
    const [first, ...others] = actionsOf(node);
    return first?.action === "submitPoll" && others.length === 0;
  });
  if (choices.length === 0 || senders.length !== 1 || !onlySubmit) {
    return [];
  }
  const polls = [
    ...new Set(
      select(step.view?.base, yesNo).map((button) => pollOf(button) ?? "")
    ),
  ];
  const described = new Set(
    choices.map((node) => textAt(node, "props.data-pendo-poll-id"))
  );
  const hasOther = select(step.view?.base, "[data-pendo-poll-id]").some(
    (element) => !polls.includes(pollOf(element) ?? "")
  );
  return hasOther && polls.every((poll) => described.has(poll)) ? polls : [];
};
