import type { AnswerMemory } from "./answer-memory.js";
import type { GuideDeck } from "./guide-deck.js";
import type { Mark } from "./guide-marks.js";
import {
  actionsOf,
  buttonNodes,
  nodeId,
  pollOf,
  select,
} from "./guide-marks.js";
import type { Guide, Step } from "./guide-types.js";
import { advancesAlone, chooseButton, yesNo } from "./yes-no-polls.js";

const fields = 'input[type="radio"],input[type="text"],textarea,select';
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isRadio = (field: Field): field is HTMLInputElement =>
  field.type === "radio";
const advancesItself = (guide: Guide) =>
  guide.steps.some(({ attributes }) => attributes.autoAdvance === true);
const fieldsIn = (step: Step) =>
  [...(step.view?.base.querySelectorAll<Field>(fields) ?? [])].map((field) => ({
    field,
    poll: pollOf(field.closest("[data-pendo-poll-id]") ?? undefined),
  }));
const collect = (step: Step, hasButtons: boolean) => {
  const answers: Record<string, string[]> = {};
  for (const { field, poll } of fieldsIn(step)) {
    const isEmpty = !field.value || (isRadio(field) && !field.checked);
    if (poll && !isEmpty) {
      answers[poll] ??= [field.value];
    }
  }
  if (hasButtons) {
    for (const button of select(
      step.view?.base,
      `${yesNo}[data-pendo-selected="true"]`
    )) {
      const poll = pollOf(button);
      if (poll && button instanceof HTMLButtonElement) {
        answers[poll] ??= [button.value];
      }
    }
  }
  return answers;
};
/**
 * Guides that go on by themselves let the visitor go back to their answers.
 * `isOn` says whether polls outside of surveys do so.
 */
export const createAnswerMarks = (
  memory: AnswerMemory,
  deck: GuideDeck,
  isOn: boolean
): Mark[] => {
  const keepsPath = ({ guide, view }: Step) =>
    view !== undefined && advancesAlone(guide, isOn) && advancesItself(guide);
  const usesButtons = (step: Step) =>
    keepsPath(step) && select(step.view?.base, yesNo).length > 0;
  return [
    {
      accepts: (step) =>
        advancesItself(step.guide) &&
        (fieldsIn(step).length > 0 || usesButtons(step)),
      run(step, listen) {
        const base = step.view?.base;
        const answers = memory.read(step)?.answers ?? {};
        const hasButtons = keepsPath(step);
        for (const { field, poll } of fieldsIn(step)) {
          const known = poll ? answers[poll] : undefined;
          if (known && isRadio(field)) {
            field.checked ||= known.includes(field.value);
          } else if (known) {
            field.value = known[0] ?? "";
          }
        }
        if (hasButtons) {
          for (const button of select(base, yesNo)) {
            const known = answers[pollOf(button) ?? ""] ?? [];
            if (
              button instanceof HTMLButtonElement &&
              known.includes(button.value)
            ) {
              chooseButton(step, button);
            }
          }
        }
        listen("beforeUnmount", ({ reason }) => {
          if (reason !== "hidden") {
            memory.write(step, { visited: true });
          }
        });
        const keep = ({ target }: Event) => {
          const button =
            hasButtons && target instanceof Element && target.closest(yesNo);
          if (button) {
            chooseButton(step, button);
          }
          memory.write(step, { answers: collect(step, hasButtons) });
        };
        base?.addEventListener("click", keep, { capture: true });
        base?.addEventListener("change", keep, { capture: true });
        for (const field of select(base, 'input[type="text"],textarea')) {
          field.addEventListener("input", keep, { capture: true });
        }
      },
    },
    {
      accepts: keepsPath,
      run(step, listen) {
        const { guide } = step;
        const forget = () => memory.forget(guide);
        listen("dismissed", forget);
        listen("snoozed", forget);
        listen("advanced", () => {
          if (guide.steps.at(-1) === step && !step.progress.destinationStepId) {
            forget();
          }
        });
      },
    },
    {
      accepts: keepsPath,
      run(step, listen) {
        const { steps } = step.guide;
        const backButtons = buttonNodes(step.content)
          .filter((node) =>
            actionsOf(node).some(({ action }) => action === "previousStep")
          )
          .map((node) => nodeId(node));
        let wentBack = false;
        step.view?.base.addEventListener(
          "click",
          ({ target }) => {
            wentBack =
              target instanceof Element &&
              backButtons.some((id) => target.closest(`#${CSS.escape(id)}`));
          },
          { capture: true }
        );
        listen("beforePrevious", (event) => {
          if (!wentBack) {
            return;
          }
          wentBack = false;
          const from = memory.read(step)?.from;
          const origin = steps.find(({ id }) => id === from);
          // Going back one step is what happens anyway.
          if (origin && origin.index < step.index - 1) {
            deck.goTo(step, origin.id);
            event.cancel = true;
          }
        });
        listen("advanced", () => {
          const next = steps.find(
            ({ id }) => id === step.progress.destinationStepId
          );
          if (next && next.index > step.index) {
            memory.write(next, { from: step.id });
          }
        });
      },
    },
  ];
};
