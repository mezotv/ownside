import type { Fields } from "@ownside/core/values";

import { closestOf } from "./dom.js";
import type { ElementData } from "./element-data.js";
import type { ActionType, LabeledEvent, PageActions } from "./options.js";
import { named } from "./properties.js";

const actionOf = (eventType: string): ActionType | undefined =>
  new Map<string, ActionType>([
    [named("Element Clicked"), "click"],
    [named("Element Changed"), "change"],
  ]).get(eventType);

type Filter = LabeledEvent["definition"][number]["filters"][number];
const matches = (
  { subprop_key: key, subprop_op: operator, subprop_value: values }: Filter,
  element: Element,
  properties: Fields
) => {
  if (key === named("Element Text")) {
    const text = properties[key];
    return operator === "is" && values.some((value) => value === text);
  }
  try {
    return (
      key === named("Element Hierarchy") &&
      operator === "autotrack css match" &&
      closestOf(element, values.join(",")) !== null
    );
  } catch {
    // The selector of the project is invalid.
    return false;
  }
};

/** Add what the page actions of the project attach to an event on this element. */
export const applyPageActions = (
  { labeledEvents = {}, triggers = [] }: PageActions,
  data: ElementData,
  action: ActionType,
  element: Element,
  properties: Fields
): Fields => {
  const labels = new Set(
    Object.values(labeledEvents)
      .filter(({ definition }) =>
        definition.some(
          ({ event_type, filters }) =>
            actionOf(event_type) === action &&
            filters.every((filter) => matches(filter, element, properties))
        )
      )
      .map(({ id }) => id)
  );
  const attached = triggers
    .filter(({ conditions }) =>
      conditions.some(
        ({ match, type }) =>
          type === "LABELED_EVENT" && labels.has(match.eventId)
      )
    )
    .flatMap(({ actions }) => actions)
    .flatMap((item) =>
      item instanceof Object && item.actionType === "ATTACH_EVENT_PROPERTY"
        ? [[item.destinationKey, data.extract(item.dataSource, element)]]
        : []
    );
  return { ...properties, ...Object.fromEntries(attached) };
};
