import type { Fields } from "@ownside/core/values";
import { isDocument, isElement, isTag } from "@ownside/replay/dom";

import {
  hideContact,
  hideWritten,
  isSensitive,
  isWritten,
  scramble,
} from "./privacy.js";
import { selectorOf } from "./selector.js";

const clickable = "button, textarea, input, a";
const longestText = 50;

export type Root = Document | ShadowRoot;

const isNode = (target: EventTarget): target is Node => "nodeType" in target;
const nodeOf = (target: EventTarget | null) =>
  target && isNode(target) ? target : undefined;

/** The element that an event started on, through shadow roots. */
export const eventElement = (event: Event, group = false) => {
  const start = event
    .composedPath()
    .map(nodeOf)
    .find((node) => node && isElement(node));
  const node = start ?? nodeOf(event.target);
  if (!node) {
    return;
  }
  // Events of the document itself count for its root element.
  let element = isDocument(node) ? node.documentElement : node;
  if (element.nodeName.toUpperCase() === "OPTION") {
    element = element.parentNode ?? element;
  }
  if (!isElement(element)) {
    return;
  }
  return group ? (element.closest(clickable) ?? element) : element;
};

/** The start of the text in an element, without scripts. Hidden and written parts are masked. */
const textIn = (element: Element, scrambled: boolean) => {
  let text = "";
  const read = (node: Node) => {
    if (text.trim().length >= longestText) {
      return;
    }
    if (isElement(node)) {
      if (node.localName === "script") {
        return;
      }
      for (const child of node.childNodes) {
        read(child);
      }
    } else if (node.nodeType === Node.TEXT_NODE) {
      const content = node.textContent ?? "";
      if (isWritten(node)) {
        text += hideWritten(content);
      } else {
        text += isSensitive(node, scrambled) ? scramble(content) : content;
      }
    }
  };
  read(element);
  return text;
};
const labelOf = (element: Element): string | null | undefined => {
  if (isTag(element, "input")) {
    // A labelled input has no text of its own, so its label is not reported.
    return element.labels?.[0]?.textContent.trim() ? "" : element.placeholder;
  }
  return isTag(element, "img") ? element.alt : undefined;
};
/** What an element shows or is called, without the text that the site hides. */
export const elementText = (element: Element, scrambled: boolean) => {
  const name =
    isTag(element, "form") && (element.getAttribute("name") || element.id);
  const label = labelOf(element) || element.ariaLabel;
  const isHidden =
    isSensitive(element, scrambled) || isWritten(element.parentNode);
  const shown = label && isHidden ? scramble(label) : label;
  return (name || shown || textIn(element, scrambled))
    .trim()
    .slice(0, longestText);
};
export const describeElement = (element: Element, scrambled: boolean) => ({
  tag: element.tagName.toLowerCase(),
  text: elementText(element, scrambled),
});

/** The title of the page, unless the site hides it in the page as well. */
export const pageTitle = (scrambled: boolean) => {
  const { title } = document;
  const element =
    document.querySelector("head > title") ?? document.documentElement;
  return isSensitive(element, scrambled) ? scramble(title) : title;
};

/** The address of a clicked link. */
export const addressOf = (element: Element, scrambled: boolean) => {
  const address = element.getAttribute("href");
  return address && isSensitive(element, scrambled)
    ? hideContact(address)
    : address;
};

/** The shortest selector that finds the element, or null when there is none. */
export const fingerprint = (
  element: Element,
  root: Root,
  scrambled: boolean
): Fields | null => {
  const selector = selectorOf(element, root, scrambled);
  return selector === undefined ? null : { q: selector };
};
