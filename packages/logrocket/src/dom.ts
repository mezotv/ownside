import { memberOf } from "@ownside/core/forms";
import { isShadowRoot } from "@ownside/replay/dom";

/*
 * A form field hides the member of its form that has the same name. These
 * readers work on every node, also on `<form>` with `<input name="matches">`.
 */
export const isElement = (node: Node): node is Element =>
  memberOf(node, "nodeType") === 1;
export const nameOf = (node: Node) => memberOf(node, "nodeName");
export const parentOf = (node: Node) => memberOf(node, "parentNode");
/** The parent, continuing from a shadow root to its host. */
export const outerNode = (node: Node): Node | null =>
  isShadowRoot(node) ? node.host : parentOf(node);
export const childrenOf = (node: Node) => memberOf(node, "childNodes");
export const previousOf = (node: Node) => memberOf(node, "previousSibling");
export const shadowOf = (element: Element) => memberOf(element, "shadowRoot");
export const classesOf = (element: Element) => memberOf(element, "classList");
export const boxOf = (element: Element) =>
  memberOf(element, "getBoundingClientRect").call(element);
export const attributeOf = (element: Element, name: string) =>
  memberOf(element, "getAttribute").call(element, name);
export const matchesSelector = (element: Element, selector: string) =>
  memberOf(element, "matches").call(element, selector);
