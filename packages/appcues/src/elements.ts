import { memberOf } from "@ownside/core/forms";

// A field named "parentNode" hides that member of its form. A walk through the
// ancestors would then go from the form to the field and back without an end.
export const parentElementOf = (element: Element) =>
  memberOf(element, "parentElement");
export const parentNodeOf = (node: Node) => memberOf(node, "parentNode");
export const tagOf = (element: Element) =>
  memberOf(element, "tagName").toLowerCase();
export const rootOf = (node: Node) => memberOf(node, "getRootNode").call(node);
export const ownerOf = (element: Element) => memberOf(element, "ownerDocument");
export const isMatch = (element: Element, selector: string) =>
  memberOf(element, "matches").call(element, selector);
export const boxOf = (element: Element) =>
  memberOf(element, "getBoundingClientRect").call(element);
export const attributeOf = (element: Element, name: string) =>
  memberOf(element, "getAttribute").call(element, name);
export const findAll = (root: ParentNode, selector: string) => [
  ...memberOf(root, "querySelectorAll").call(root, selector),
];

// Elements of a frame belong to another constructor.
export const isElement = (node: Node): node is Element =>
  memberOf(node, "nodeType") === 1;
const isDraft = (node: Node) =>
  "isContentEditable" in node && memberOf(node, "isContentEditable") === true;
/** The text of an element as it is drawn, without what a visitor is writing in it. */
export const drawnText = (element: Element): string => {
  if (isDraft(element)) {
    return "";
  }
  if (findAll(element, "[contenteditable]").some(isDraft)) {
    return [...memberOf(element, "childNodes")]
      .map((child) =>
        isElement(child) ? drawnText(child) : (child.textContent ?? "")
      )
      .join("");
  }
  // SAFETY: Elements without drawn text, such as pictures, use the other text.
  const text = memberOf(element as HTMLElement, "innerText");
  return text || (memberOf(element, "textContent") ?? "");
};
