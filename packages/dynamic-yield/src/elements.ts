import { memberOf } from "@ownside/core/forms";

// A field named "parentElement" hides that member of its form. A walk through
// the ancestors would then go from the form to the field and back without an end.
export const parentOf = (element: Element) =>
  memberOf(element, "parentElement");
export const isMatch = (element: Element, selector: string) =>
  memberOf(element, "matches").call(element, selector);
export const closestTo = (element: Element, selector: string) =>
  memberOf(element, "closest").call(element, selector);
export const findIn = (element: Element, selector: string) =>
  memberOf(element, "querySelector").call(element, selector);
export const findAllIn = (element: Element, selector: string) => [
  ...memberOf(element, "querySelectorAll").call(element, selector),
];
export const boxOf = (element: Element) =>
  memberOf(element, "getBoundingClientRect").call(element);
