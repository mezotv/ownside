import { isFormToken, memberOf } from "@ownside/core/forms";

import type { Item } from "./items.js";

/** Answers of a service name addresses. Only web addresses are requested or opened. */
export const isWebAddress = (address: string) =>
  URL.canParse(address, location.href) &&
  /^https?:$/u.test(new URL(address, location.href).protocol);

/** Whether an element holds a password or a token that protects the site's requests. */
export const isSecret = (value: Item) =>
  value instanceof HTMLInputElement &&
  (value.type === "password" || isFormToken(value));
/** Whether the visitor can write in this node. */
export const isDraft = (node: Node) =>
  node instanceof HTMLElement && memberOf(node, "isContentEditable");

/** Read an attribute, also of a form with a field called "getAttribute". */
export const attributeOf = (element: Element, name: string) =>
  memberOf(element, "getAttribute").call(element, name);
/** The text of an element, without what a visitor is writing in it. */
export const textWithoutDrafts = (root: Node): string => {
  if (isDraft(root)) {
    return "";
  }
  if (!(root instanceof Element)) {
    return root instanceof Text ? root.data : "";
  }
  const holds = memberOf(root, "querySelector").call(root, "[contenteditable]");
  return holds
    ? [...memberOf(root, "childNodes")].map(textWithoutDrafts).join("")
    : (memberOf(root, "textContent") ?? "");
};
