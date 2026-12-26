import { memberOf as formMember } from "@ownside/core/forms";

import { isWord, itemList, itemsOf, memberOf, wordOf } from "./items.js";
import type { Item, Items } from "./items.js";

/** Containers write these expressions for browsers without the `u` flag. */
export const expressionOf = (source: string, flags = "i") =>
  new RegExp(source, flags);

interface Criterion {
  expression: boolean;
  value: Item;
}
export const matches = (actual: Item, { expression, value }: Criterion) => {
  if (!expression && (value === null || value === undefined)) {
    throw new Error("Illegal Argument: Pattern is not present");
  }
  if (actual === null || actual === undefined) {
    return false;
  }
  return expression
    ? expressionOf(String(value)).test(String(actual))
    : isWord(value) && actual === value;
};
export const criterionOf = (item: Item, flag = "valueIsRegex"): Criterion => {
  const { [flag]: expression, value } = itemsOf(item);
  return { expression: Boolean(expression), value };
};
export const matchesAny = (actual: Item, items: Item, flag?: string) =>
  itemList(items).some((item) => matches(actual, criterionOf(item, flag)));

const propertyOf = (element: Element, name: string): Item => {
  if (name === "@text" || name === "innerText") {
    return element.textContent;
  }
  return name in element ? memberOf(element, name) : element.getAttribute(name);
};
/** Check the properties that a rule asks of an element. */
export const matchesProperties = (element: Element, properties: Item) =>
  itemList(properties).every((property) =>
    matches(
      propertyOf(element, wordOf(memberOf(property, "name"))),
      criterionOf(property)
    )
  );
export const matchesSelector = (
  element: Element,
  selector: string,
  warn: (message: string) => void
) => {
  try {
    return formMember(element, "matches").call(element, selector);
  } catch {
    warn(`Matching element failed. ${selector} is not a valid selector.`);
    return false;
  }
};

export const isNode = (value: Item): value is Node => value instanceof Node;

export interface ElementEvent extends Items {
  element: Element;
  target: Element;
}
export type ElementListener = (event: ElementEvent) => boolean | undefined;
interface Entry {
  listener: ElementListener;
  settings: Items;
}

/** Let rules follow an event from its target to the root of the document. */
export const createBubbling = (warn: (message: string) => void) => {
  const entries: Entry[] = [];
  const done = new WeakSet<WeakKey>();

  const accepts = (
    { settings }: Entry,
    node: Node,
    isTarget: boolean,
    childFired: boolean
  ) => {
    const selector = wordOf(settings.elementSelector);
    const properties = itemList(settings.elementProperties);
    if (settings.bubbleFireIfChildFired === false && childFired) {
      return false;
    }
    if (
      !isTarget &&
      (settings.bubbleFireIfParent === false ||
        !(selector || properties.length))
    ) {
      return false;
    }
    if (!(node instanceof Element)) {
      return !(selector || properties.length);
    }
    return (
      (!selector || matchesSelector(node, selector, warn)) &&
      matchesProperties(node, properties)
    );
  };
  return {
    add(settings: Items, listener: ElementListener) {
      entries.push({ listener, settings });
    },
    /** `details` describes an event that this library made up. */
    evaluate(event: WeakKey, target: Item, details: Items) {
      if (!entries.length || done.has(event)) {
        return;
      }
      let node = isNode(target) ? target : null;
      let childFired = false;
      while (node) {
        let fired = false;
        let stop = false;
        for (const entry of entries) {
          if (accepts(entry, node, node === target, childFired)) {
            // SAFETY: Listeners read members that every node or document has.
            const given = {
              ...details,
              element: node,
              target,
            } as ElementEvent;
            if (entry.listener(given) !== false) {
              fired = true;
              stop ||= Boolean(entry.settings.bubbleStop);
            }
          }
        }
        if (stop) {
          break;
        }
        childFired ||= fired;
        node = formMember(node, "parentNode");
      }
      done.add(event);
    },
  };
};
