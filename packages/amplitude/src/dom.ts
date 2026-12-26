import { memberOf } from "@ownside/core/forms";

/*
 * A form field hides the member of its form that has the same name. These
 * readers work on every element, also on `<form>` with `<input name="closest">`.
 */
export const attributeOf = (element: Element, name: string) =>
  memberOf(element, "getAttribute").call(element, name);
export const parentOf = (element: Element) =>
  memberOf(element, "parentElement");
export const matchesSelector = (element: Element, selector: string) =>
  memberOf(element, "matches").call(element, selector);
export const closestOf = (element: Element, selector: string) =>
  memberOf(element, "closest").call(element, selector);
export const findIn = (root: ParentNode & Node, selector: string) =>
  memberOf(root, "querySelector").call(root, selector);
export const findAllIn = (root: ParentNode & Node, selector: string) =>
  memberOf(root, "querySelectorAll").call(root, selector);
export const tagOf = (element: Element) =>
  memberOf(element, "tagName").toLowerCase();
export const childrenOf = (parent: (Node & ParentNode) | null) =>
  parent ? [...memberOf(parent, "children")] : [];
