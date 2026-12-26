import { isFormToken } from "@ownside/core/forms";
import { isTag } from "@ownside/replay/dom";

import { isElement, matchesSelector } from "./dom.js";

const editable = '[contenteditable]:not([contenteditable="false" i])';
/** Buttons show text of the page and not of the visitor. */
const buttons = ["button", "image", "reset", "submit"]
  .map((type) => `[type="${type}" i]`)
  .join(",");
const typed = `input:not(${buttons}),select,textarea,${editable}`;
const secret =
  '[type="password" i],[type="hidden" i],[autocomplete*="password" i],[autocomplete*="cc-" i],[autocomplete*="one-time-code" i]';

/** Fields that held a password once. A page can show it by changing their type. */
const secrets = new WeakSet<Element>();
const isSecret = (element: Element) => {
  if (isTag(element, "input") && matchesSelector(element, secret)) {
    secrets.add(element);
  }
  return (
    secrets.has(element) ||
    (isTag(element, "input") && isFormToken(element)) ||
    ((isTag(element, "select") || isTag(element, "textarea")) &&
      matchesSelector(element, secret))
  );
};

export const isSelector = (selector: string) => {
  try {
    document.createElement("div").matches(selector);
    return selector.trim() !== "";
  } catch {
    return false;
  }
};

/** Decide which fields are recorded without what the visitor entered. */
export const createFieldPrivacy = (recordInputs: boolean | string) => {
  let unrecorded: string | undefined = typed;
  if (recordInputs === true) {
    unrecorded = undefined;
  } else if (recordInputs && isSelector(recordInputs)) {
    unrecorded = `:is(${typed}):not(:is(${recordInputs}),:is(${recordInputs}) *)`;
  }
  return {
    isPrivate: (node: Node) =>
      isElement(node) &&
      (isSecret(node) ||
        (unrecorded !== undefined && matchesSelector(node, unrecorded))),
  };
};
export type FieldPrivacy = ReturnType<typeof createFieldPrivacy>;
