import { memberOf } from "@ownside/core/forms";

import {
  hidesCard,
  isSafeText,
  removeCards,
  textLimit,
} from "./sensitive-text.js";

/** Elements that a visitor can act on. */
const interactive = new Set([
  "a",
  "button",
  "form",
  "input",
  "label",
  "select",
  "textarea",
]);
const maxDepth = 1000;
const maxNodes = 10_000;
const sensitiveField =
  /^cc|cardnum|ccnum|creditcard|csc|cvc|cvv|exp|pass|pwd|routing|seccode|securitycode|securitynum|socialsec|socsec|ssn/iu;
const plainInputs = new Set(["button", "checkbox", "reset", "submit"]);

export const tagOf = (element: Element) => element.localName.toLowerCase();
export const isInteractive = (element: Element) =>
  interactive.has(tagOf(element));
export const isElement = (
  target: EventTarget | null | undefined
): target is Element =>
  target instanceof Node && target.nodeType === Node.ELEMENT_NODE;
const isShadow = (node: Node | null): node is ShadowRoot =>
  node instanceof ShadowRoot;

/** The element that contains this one on screen, across slots and shadow roots. */
export const parentOf = (node: Element | Text) => {
  const parent = node.assignedSlot ?? memberOf(node, "parentNode");
  if (isShadow(parent)) {
    return parent.host;
  }
  return isElement(parent) ? parent : undefined;
};

/** The element and everything around it, up to and including the body. */
export const pathOf = (element: Element) => {
  const path = [element];
  let current: Element | undefined = element;
  while (current && tagOf(current) !== "body") {
    current = parentOf(current);
    if (current) {
      if (path.length >= maxDepth) {
        return { complete: false, path };
      }
      path.push(current);
    }
  }
  return { complete: true, path };
};
const wholePathOf = (element: Element) => {
  const { complete, path } = pathOf(element);
  const root = path.at(-1);
  const outer = root && tagOf(root) === "body" ? parentOf(root) : undefined;
  return { complete, path: outer ? [...path, outer] : path };
};

/** The element that received the event, inside open shadow roots too. */
export const targetOf = (event: Event) => {
  const { target } = event;
  if (isElement(target) && target.shadowRoot) {
    return event.composedPath()[0] ?? null;
  }
  return target;
};

export const classesOf = (element: Element) =>
  (element.getAttribute("class") ?? "").trim().split(/\s+/u);
const isMarked = (element: Element) =>
  element.classList.contains("ph-sensitive") ||
  element.classList.contains("ph-no-capture");
/** Whether the page excluded the element, or something around it. */
export const isExcluded = (element: Element) => {
  const { complete, path } = wholePathOf(element);
  return !complete || path.some(isMarked);
};
export const matches = (element: Element, selector: string) => {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
};
export const matchesAny = (
  elements: readonly Element[],
  selectors: readonly string[]
) =>
  elements.some((element) =>
    selectors.some((selector) => matches(element, selector))
  );

/** Whether PostHog may read the element's text and attributes. */
export const isReadable = (element: Element) => {
  if (isExcluded(element)) {
    return false;
  }
  if (element.classList.contains("ph-include")) {
    return true;
  }
  const type = element.getAttribute("type")?.toLowerCase();
  if (type === "hidden" || type === "password") {
    return false;
  }
  const name = element.getAttribute("name") || memberOf(element, "id");
  return !sensitiveField.test(name.replaceAll(/[^a-z\d]/giu, ""));
};
export const isTextControl = (element: Element) => {
  if (element instanceof HTMLInputElement) {
    return !plainInputs.has(element.type);
  }
  return ["select", "textarea"].includes(tagOf(element));
};
export const editability = (element: Element) => {
  const value = element.getAttribute("contenteditable")?.toLowerCase();
  if (value === "false") {
    return false;
  }
  return value === undefined || !["", "plaintext-only", "true"].includes(value)
    ? undefined
    : true;
};
/** Whether the visitor can type in the element. `strict` stops at a "false" ancestor. */
export const isEditable = (element: Element, strict = false) => {
  if (element instanceof HTMLElement && element.isContentEditable) {
    return true;
  }
  const { complete, path } = wholePathOf(element);
  for (const item of path) {
    const editable = editability(item);
    if (editable || (editable === false && strict)) {
      return editable;
    }
  }
  return !complete;
};
/** Elements whose content the visitor wrote. Their text is never read. */
export const holdsInput = (element: Element) =>
  isTextControl(element) || isEditable(element);

/** Shorten text to 255 characters and drop words that look like card numbers. */
export const cleanText = (text: string) => {
  if (text.length > textLimit) {
    return "";
  }
  const words = text
    .trim()
    .split(/(?<space>\s+)/u)
    .filter(isSafeText)
    .join("");
  const safe = removeCards(words);
  return hidesCard(safe) ? "" : safe.replaceAll(/\s+/gu, " ").slice(0, 255);
};
/** Text that belongs to the element itself, without its children. */
export const ownText = (
  element: Element,
  excluded: (element: Element) => boolean = holdsInput
) => {
  if (!isReadable(element) || excluded(element)) {
    return "";
  }
  const parts: string[] = [];
  for (const node of element.childNodes) {
    if (node instanceof Text && node.data) {
      const slot = node.assignedSlot;
      if (!slot || !excluded(slot)) {
        parts.push(cleanText(node.data));
      }
    }
  }
  const spaced = parts.join(" ");
  if (spaced.length > textLimit) {
    return "";
  }
  const safe = removeCards(spaced);
  if (hidesCard(safe)) {
    return "";
  }
  return safe === spaced ? parts.join("") : safe;
};

type View = "assigned" | "fallback" | "light";
const childrenIn = (node: Node, view: View): Iterable<Node> => {
  if (node instanceof Element && node.shadowRoot && view !== "light") {
    return node.shadowRoot.childNodes;
  }
  if (node instanceof HTMLSlotElement && view === "assigned") {
    const assigned = node.assignedNodes();
    return assigned.length > 0 ? assigned : node.childNodes;
  }
  return node.childNodes;
};
/** Collect the texts below an element. Oversized trees give undefined. */
const textsIn = (element: Element, view: View) => {
  const texts: string[] = [];
  const waiting: Node[] = [element];
  let nodes = 0;
  let length = 0;
  for (let node = waiting.pop(); node; node = waiting.pop()) {
    nodes += 1;
    if (nodes > maxNodes || length > textLimit) {
      return;
    }
    if (node instanceof Text) {
      texts.push(node.data);
      length += node.data.length;
    } else {
      waiting.push(...[...childrenIn(node, view)].toReversed());
    }
  }
  return texts;
};
const views: readonly View[] = ["assigned", "fallback", "light"];
/** Drop text whose digits form a card number together with neighboring elements. */
export const withoutSplitCards = (element: Element, text: string) => {
  const safe = removeCards(text).replaceAll(/ +/gu, " ");
  if (!/\d/u.test(safe)) {
    return safe;
  }
  const exposed = views.some((view) => {
    const texts = textsIn(element, view);
    return (
      !texts ||
      ["", " "].some((separator) => {
        const joined = texts.join(separator);
        return removeCards(joined) !== joined || hidesCard(joined);
      })
    );
  });
  return exposed ? "" : safe;
};
export const shortText = (element: Element) =>
  withoutSplitCards(element, ownText(element)).trim();

const spanText = (element: Element): string => {
  let text = "";
  for (const child of memberOf(element, "children")) {
    if (tagOf(child) === "span") {
      text = `${text} ${shortText(child)}`.trim();
      text = `${text} ${spanText(child)}`.trim();
    }
  }
  return text;
};
/** The label of a link or button, including text in nested spans. */
export const labelText = (element: Element) => {
  const text = withoutSplitCards(
    element,
    `${shortText(element)} ${spanText(element)}`
  ).trim();
  return isSafeText(text) ? text : "";
};

export const hasPointer = (element: Element) =>
  getComputedStyle(element).cursor === "pointer";
/** PostHog's own toolbar never counts as part of the page. */
export const isToolbar = (target: EventTarget | null) =>
  isElement(target) &&
  (memberOf(target, "id") === "__POSTHOG_TOOLBAR__" ||
    target.closest(".toolbar-global-fade-container") !== null);
