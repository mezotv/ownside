import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import type { Address } from "./address.js";
import { inOrder } from "./field-order.js";
import { findNode } from "./guide-model.js";
import type { Guide, Step } from "./guide-types.js";
import { fieldsAt, parameterOf, textAt } from "./paths.js";

const usual = new Set([
  "advanceGuide",
  "confirmation",
  "dismissGuide",
  "previousStep",
  "submitPoll",
]);
interface Pressed {
  id: string;
  index?: number;
  type: string;
}
const pressedOf = (source: Element, accept: (element: Element) => boolean) => {
  for (
    let element: Element | null = source;
    element && !element.id.startsWith("pendo-guide-container");
    element = element.parentElement
  ) {
    if (accept(element)) {
      return element;
    }
  }
};
/** The link, button or task that a click in a guide belongs to. */
const findPressed = (source: Element): Pressed | undefined => {
  const link = pressedOf(source, ({ localName }) => localName === "a");
  const button = pressedOf(
    source,
    ({ id, localName }) =>
      localName === "button" && /^pendo-(?:button|close-guide)/u.test(id)
  );
  const found = link ?? button;
  if (found) {
    return { id: found.id, type: found.tagName };
  }
  const task = pressedOf(
    source,
    ({ classList, localName }) =>
      localName === "li" && classList.contains("pendo-task-list-item")
  );
  const place = task?.id.lastIndexOf("-") ?? -1;
  return task
    ? {
        id: task.id.slice(0, place),
        index: Number(task.id.slice(place + 1)),
        type: task.tagName,
      }
    : undefined;
};
const describe = (given: Value, address: Address): Fields => {
  const { action, parameters } = fieldsOf(given);
  const read = (name: string) => parameterOf(parameters, name);
  switch (action) {
    case "automation": {
      return {
        action,
        automationIds: listOf(parameters).find(
          (item) => fieldsOf(item).name === "automationIds"
        ),
      };
    }
    case "openLink": {
      return inOrder("action url target", {
        action,
        target: read("target"),
        url: address.sanitize(String(read("url") ?? "")),
      });
    }
    case "goToStep":
    case "submitPollAndGoToStep": {
      return { action, guideStepId: read("goToStepId") };
    }
    case "guideSnoozed": {
      return {
        action,
        duration: read("snooze_duration"),
        timeUnit: read("time_unit"),
      };
    }
    case "launchGuide":
    case "showGuide": {
      const [guide, step] = listOf(parameters).map((item) => fieldsOf(item));
      return { action, guideId: guide?.value, stepId: step?.value };
    }
    case "conditionalSplit": {
      const config = fieldsOf(read("config"));
      const order =
        "action name condition_type element_selector feature_id cases";
      return inOrder(order, {
        action,
        cases: Object.fromEntries(
          listOf(read("cases"))
            .map((item) => fieldsOf(item))
            .map(({ actions, value }) => [
              String(value),
              listOf(actions).map((item) => ({
                ...describe(item, address),
                source: fieldsOf(item).source,
              })),
            ])
        ),
        condition_type: read("conditionType"),
        element_selector: config.elementSelector,
        feature_id: config.featureId,
        name: read("name"),
      });
    }
    default: {
      return usual.has(String(action)) ? { action } : {};
    }
  }
};
/** Tell which way a step went after it checked the page. */
export const withResult = (props: Fields, result: boolean): Fields => {
  const [first, ...others] = listOf(props.ui_element_actions).map((action) =>
    fieldsOf(action)
  );
  const { cases, ...split } = first ?? {};
  return {
    ...props,
    ui_element_actions: [
      { ...split, condition_result: result },
      ...others,
      ...listOf(fieldsOf(cases)[String(result)]),
    ],
  };
};
export const splits = (props: Fields) =>
  fieldsOf(listOf(props.ui_element_actions)[0]).action === "conditionalSplit";
/** What a click in a step did, for `guideActivity`. */
export const describeActivity = (
  step: Step,
  source: Element,
  address: Address
): Fields | undefined => {
  const pressed = findPressed(source);
  if (!pressed || !step.content) {
    return;
  }
  const node = findNode(
    step.content,
    (item) => textAt(item, "props.id") === pressed.id
  );
  if (!node) {
    return;
  }
  const task =
    pressed.index === undefined
      ? undefined
      : fieldsOf(listOf(node.templateChildren)[pressed.index]);
  let actions: Fields[] = [];
  if (node.type === "a") {
    actions = [
      inOrder("action url target", {
        action: "openLink",
        target: textAt(node, "props.target"),
        url: address.sanitize(textAt(node, "props.href") ?? ""),
      }),
    ];
  } else if (Array.isArray(node.actions)) {
    actions = node.actions.map((item) => describe(item, address));
  } else if (task?.id) {
    actions = [{ action: "showGuide", guideId: task.id }];
  }
  const [first] = actions;
  const opened =
    first?.action === "showGuide" ? textOf(first.guideId) : undefined;
  return {
    ui_element_actions: actions,
    ui_element_id: opened ? `${pressed.id}-${opened}` : pressed.id,
    ui_element_type: pressed.type,
  };
};
const listedGuide =
  /(?:^|\s)_pendo-resource-center-(?:guidelist|onboarding)-module-listed-guide(?:\s|$)/u;
const moduleItem = "_pendo-resource-center-module-list-item";
/** What a click in the resource center did. It names what the visitor chose. */
export const describeCenterClick = (
  source: Element,
  active: Guide | undefined
): Fields | undefined => {
  const control = pressedOf(
    source,
    ({ id, localName }) =>
      localName === "button" && /^pendo-(?:close-guide|left-caret)/u.test(id)
  );
  if (control) {
    return {
      // Pendo names the button itself here, also for buttons that close the center.
      ui_element_actions: [{ action: "showGuide", guideId: control.id }],
      ui_element_id: control.id,
    };
  }
  const item = source.closest(`.${moduleItem}`);
  const chosen = item
    ? item.closest<HTMLElement>("[data-pendo-module-guide-id]")?.dataset
        .pendoModuleGuideId
    : undefined;
  let found: Value = chosen;
  if (!item) {
    for (
      let element: Element | null = source;
      element && element.id !== "pendo-resource-center-container";
      element = element.parentElement
    ) {
      if (listedGuide.test(element.className)) {
        const place = Number(element.id.split("-").at(-1));
        found = listOf(fieldsAt(active?.attributes, "resourceCenter").children)[
          place
        ];
        break;
      }
    }
    if (found === undefined) {
      return;
    }
  }
  return {
    ui_element_actions: [{ action: "showGuide", guideId: found }],
    ui_element_id: found,
    ui_element_type: "BUTTON",
  };
};
