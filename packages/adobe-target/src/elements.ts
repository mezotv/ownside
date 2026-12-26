import { memberOf } from "@ownside/core/forms";

/** The parent, also when the element is a form with a field of that name. */
export const parentOf = (element: Element) =>
  memberOf(element, "parentElement");
export const attributeOf = (element: Element, name: string) =>
  memberOf(element, "getAttribute").call(element, name);
