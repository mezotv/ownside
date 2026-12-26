import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";
import { isPassiveAddress } from "@ownside/widget/markup";

import type { Context } from "./context.js";
import type { GuideDeck } from "./guide-deck.js";
import type { GuideEvents } from "./guide-events.js";
import type { GuideAction } from "./guide-nodes.js";
import { nameFollowUp, readAnswers } from "./guide-polls.js";
import { setStyles } from "./guide-styles.js";
import type { Guide, GuideList, Step } from "./guide-types.js";
import { isResourceCenter } from "./guide-types.js";
import { parameterOf } from "./paths.js";
import type { ResourceCenter } from "./resource-center.js";
import { findAll, findOne } from "./selectors.js";

const announceDelay = 300;
/** The value of the first parameter, whatever its name is. */
const firstValue = (parameters: Value, index = 0): Value =>
  fieldsOf(listOf(parameters)[index]).value;
const elementsIn = (step: Step, parameters: Value, name: string) =>
  findAll(textOf(parameterOf(parameters, name)), step.view?.base).filter(
    (element) => element instanceof HTMLElement
  );

/** Show the items that match, and count them. */
const filterItems = (root: Element, wanted: string) => {
  let count = 0;
  for (const item of root.querySelectorAll<HTMLElement>(
    '[id^="pendo-list-item-"]'
  )) {
    const terms = (item.dataset._pendoTextListItem1 ?? "").split(",");
    const matches =
      (item.textContent ?? "").toLowerCase().includes(wanted) ||
      terms.some((term) => term.toLowerCase() === wanted);
    item.style.display = matches ? "list-item" : "none";
    count += matches ? 1 : 0;
  }
  return count;
};
interface GuideActionsOptions {
  center: ResourceCenter;
  context: Context;
  deck: GuideDeck;
  events: GuideEvents;
  guides: GuideList;
  /** An element of a step checked the page before it acts. */
  onSplit: (elementId: string, result: boolean) => void;
  /** When each step appeared, for how long an answer took. */
  shownAt: (step: Step) => number;
}
export type ActionHandler = (action: GuideAction & { step: Step }) => void;
const openLink = (parameters: Value) => {
  const url = String(parameterOf(parameters, "url") ?? "");
  const target = textOf(parameterOf(parameters, "target"));
  if (isPassiveAddress(url)) {
    const isFrame = window.parent !== window;
    window.open(url, target === "_self" && isFrame ? "_top" : target);
  }
};
const display = (
  step: Step,
  { element, parameters }: GuideAction,
  value: string
) => {
  for (const item of elementsIn(step, parameters, "selectors")) {
    item.style.display = value;
  }
  if (value === "block" && step.view) {
    nameFollowUp(step.view.base, element);
  }
  step.view?.redraw();
};
/** What the buttons, links and fields of a guide do. */
export const createGuideActions = ({
  center,
  context: { report, signal },
  deck,
  events,
  guides,
  onSplit,
  shownAt,
}: GuideActionsOptions) => {
  const added = new Map<string, ActionHandler>();
  let cancelNotice: (() => void) | undefined;
  const submit = (step: Step, pressed: Element) =>
    events.answered(step, readAnswers(step, pressed), shownAt(step));
  const dismiss = (step: Step) => {
    if (isResourceCenter(step.guide)) {
      center.dismiss();
    } else {
      deck.dismiss(step);
    }
  };
  const showGuide = (id: Value, reason = "api", stepId?: Value) => {
    const guide: Guide | undefined = guides.find(textOf(id));
    const step = guide?.steps.find((item) => item.id === stepId);
    if (guide) {
      deck.show(guide, reason, step);
    }
  };
  /** Filter the list of a resource center by what the visitor types. */
  const search = (step: Step, field: Element) => {
    const text = field instanceof HTMLInputElement ? field.value : "";
    const root = step.view?.base ?? center.element();
    if (!root) {
      return;
    }
    const count = filterItems(root, text.toLowerCase());
    const nothing = root.querySelector<HTMLElement>(
      '[id^="pendo-no-matches-container"]'
    );
    if (nothing) {
      nothing.style.display = count === 0 ? "block" : "none";
    }
    const results = root.querySelector('[id^="pendo-results-count-container"]');
    if (!results) {
      return;
    }
    results.textContent = "";
    if (text) {
      const kind = count === 1 ? "singular" : "plural";
      const label = results.getAttribute(`data-pendo-aria-label-alert-${kind}`);
      const notice =
        count === 0
          ? (nothing?.textContent ?? "")
          : (label ?? "").replace("{RESULT_COUNT}", String(count));
      cancelNotice?.();
      cancelNotice = later(signal, announceDelay, () => {
        results.textContent = notice;
      });
    }
  };
  /** What Pendo itself does for each action. */
  const known = new Map<string, (step: Step, given: GuideAction) => void>([
    [
      "advanceGuide",
      (step) => {
        deck.advance(step);
      },
    ],
    [
      "previousStep",
      (step) => {
        deck.previous(step);
      },
    ],
    [
      "goToStep",
      (step, { parameters }) => {
        deck.goTo(step, textOf(parameterOf(parameters, "goToStepId")));
      },
    ],
    [
      "submitPoll",
      (step, { element }) => {
        submit(step, element);
        deck.advance(step);
      },
    ],
    [
      "submitPollAndGoToStep",
      (step, { element, parameters }) => {
        submit(step, element);
        deck.goTo(step, textOf(parameterOf(parameters, "goToStepId")));
      },
    ],
    [
      "guideSnoozed",
      (step, { parameters }) => {
        deck.snooze(step, Number(firstValue(parameters)) || undefined);
      },
    ],
    [
      "dismissGuide",
      (step) => {
        dismiss(step);
      },
    ],
    [
      "showElements",
      (step, given) => {
        display(step, given, "block");
      },
    ],
    [
      "hideElements",
      (step, given) => {
        display(step, given, "none");
      },
    ],
    [
      "slideElement",
      (step, { parameters }) => {
        const [item] = elementsIn(step, parameters, "selector");
        if (item) {
          setStyles(item, {
            left: parameterOf(parameters, "left"),
            transition: parameterOf(parameters, "transition"),
          });
        }
      },
    ],
    [
      "showGuide",
      (step, { parameters }) => {
        showGuide(
          firstValue(parameters),
          textOf(parameterOf(parameters, "reason"))
        );
      },
    ],
    [
      "launchGuide",
      (step, { parameters }) => {
        if (!fieldsOf(firstValue(parameters, 2)).doNotDismiss) {
          dismiss(step);
        }
        showGuide(firstValue(parameters), "api", firstValue(parameters, 1));
      },
    ],
    [
      "renderResourceCenterModule",
      (step, { parameters }) => {
        center.open(
          textOf(firstValue(parameters)),
          parameterOf(parameters, "transitionDirection") ? "right" : undefined
        );
      },
    ],
    [
      "returnToResourceCenterHome",
      (step, { parameters }) => {
        center.home(textOf(parameterOf(parameters, "transitionDirection")));
      },
    ],
    [
      "openLink",
      (step, { parameters }) => {
        openLink(parameters);
      },
    ],
    [
      "searchGuides",
      (step, { element }) => {
        search(step, element);
      },
    ],
    [
      "confirmation",
      (step) => {
        const target = findOne(textOf(step.data.confirmationElementPathRule));
        deck.advance(step);
        if (target instanceof HTMLElement) {
          target.click();
        } else {
          report("The element that a guide confirms was not found");
        }
      },
    ],
    [
      "conditionalSplit",
      (step, { element, parameters }) => {
        const config = fieldsOf(parameterOf(parameters, "config"));
        const found =
          parameterOf(parameters, "conditionType") === "elementExists" &&
          findOne(textOf(config.elementSelector)) !== undefined;
        onSplit(element.id, found);
        const chosen = listOf(parameterOf(parameters, "cases"))
          .map((item) => fieldsOf(item))
          .find(({ value }) => value === found);
        for (const next of listOf(chosen?.actions)) {
          const fields: Fields = fieldsOf(next);
          if (isText(fields.action)) {
            // oxlint-disable-next-line no-use-before-define -- An action can hold others.
            run(step, {
              action: fields.action,
              element,
              parameters: fields.parameters,
            });
          }
        }
      },
    ],
  ]);
  const run = (step: Step, given: GuideAction) => {
    known.get(given.action)?.(step, given);
    added.get(given.action)?.({ ...given, step });
  };
  return {
    /** Handle an action of the page that Pendo does not know. */
    add(name: string, handler: ActionHandler) {
      added.set(name, handler);
      return () => {
        added.delete(name);
      };
    },
    run,
    showGuide,
  };
};
export type GuideActions = ReturnType<typeof createGuideActions>;
