import type { GuideDeck } from "./guide-deck.js";
import type { GuideHandles } from "./guide-handles.js";
import type { Mark } from "./guide-marks.js";
import {
  byPoll,
  cutMark,
  guideContainer,
  pollOf,
  select,
  selectWith,
} from "./guide-marks.js";
import type { Step } from "./guide-types.js";

const branching = "{branching/}";
const question = "._pendo-multi-choice-poll-question";
const goTo = /\{goto-(?<place>[1-9]\d*)\/\}/u;
/** Go on with the step that the chosen answer names. */
export const createBranching = (deck: GuideDeck): Mark => ({
  accepts: (step) => selectWith(step, question, branching).length > 0,
  run(step, listen) {
    const questions = selectWith(step, question, branching);
    for (const element of questions) {
      const poll = pollOf(element) ?? "";
      for (const part of select(element, "*")) {
        cutMark(part, branching);
      }
      for (const label of select(
        step.view?.base,
        `label[for*="${CSS.escape(poll)}"]`
      )) {
        const [found, place] = goTo.exec(label.textContent ?? "") ?? [];
        if (found && place) {
          label.setAttribute("goToStep", place);
          cutMark(label, found);
        }
      }
      select(
        step.view?.base,
        `${byPoll(poll)}._pendo-multi-choice-poll-select-border`
      )[0]?.setAttribute("branching", "");
    }
    // Two questions could name different steps, so the guide goes on as usual.
    if (questions.length > 1) {
      return;
    }
    let isLeaving = false;
    listen("beforeAdvance", (event) => {
      const chosen = step.view?.base.querySelector(
        "[branching] .pendo-radio:checked + label"
      );
      const place = Number(chosen?.getAttribute("goToStep"));
      const next = step.guide.steps[place - 1];
      if (!isLeaving && place && next) {
        isLeaving = true;
        deck.goTo(step, next.id);
        event.cancel = true;
      }
    });
  },
});

const skip = /\{skipStep:* *(?<place>auto|\d+)\/\}/u;
const labelOf = ({ view }: { view?: { base: HTMLElement } | undefined }) =>
  view?.base.querySelector(guideContainer);
/** Leave out steps that the page has no place for. */
export const createSkipping = (
  deck: GuideDeck,
  handles: GuideHandles
): Mark => ({
  accepts: (step) =>
    labelOf(step)?.getAttribute("aria-label")?.includes("{skipStep") === true,
  run(step, listen) {
    const container = labelOf(step);
    const label = container?.getAttribute("aria-label") ?? "";
    const place = skip.exec(label)?.groups?.place;
    if (!container || !place) {
      return;
    }
    container.setAttribute("aria-label", label.replace(skip, ""));
    const { steps } = step.guide;
    const position = () => handles.guide(step.guide).getPositionOfStep(step);
    const from = (index: number, move: -1 | 1): Step | undefined => {
      const found = steps[index];
      if (!found || deck.canShow(found)) {
        return found;
      }
      return place === "auto"
        ? from(index + move, move)
        : steps[Number(place) - 1];
    };
    for (const [name, move] of [
      ["beforeAdvance", 1],
      ["beforePrevious", -1],
    ] as const) {
      let isLeaving = false;
      listen(name, (event) => {
        const current = position();
        if (isLeaving || (move === 1 && current === steps.length)) {
          return;
        }
        isLeaving = true;
        const next = from(move === 1 ? current : current - 2, move);
        if (next) {
          deck.goTo(step, next.id);
          event.cancel = true;
        }
      });
    }
  },
});
