import { memberOf } from "@ownside/core/forms";

const vector = "http://www.w3.org/2000/svg";
export const isVector = (node: Node) =>
  node instanceof Element && node.namespaceURI === vector;
/** The parent of an element. A shadow root leads to the element that holds it. */
export const parentOf = (element: Element): Element | null => {
  const parent = memberOf(element, "parentNode");
  return parent instanceof ShadowRoot
    ? parent.host
    : memberOf(element, "parentElement");
};
/** The first match from an element upwards. The page itself does not count. */
export const closest = (
  start: Element | null,
  matches: (element: Element) => boolean
) => {
  let element = start;
  while (element && !/^(?:BODY|HTML)$/u.test(element.tagName)) {
    if (matches(element)) {
      return element;
    }
    element = parentOf(element);
  }
  return null;
};
export const targetOf = (event: Event) => {
  const [target] = event.composed ? event.composedPath() : [event.target];
  return target instanceof Element ? target : null;
};
export const textOfElement = (element: Element): string =>
  // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- Heap reads the visible text first.
  (element instanceof HTMLElement && element.innerText) ||
  element.textContent ||
  "";
/** The form that an element belongs to. */
export const formOf = (element: Element | null): Element | null => {
  if (!element) {
    return null;
  }
  if ("form" in element && element.form instanceof HTMLFormElement) {
    return element.form;
  }
  let current: Element | null = element;
  while (current && current.tagName.toLowerCase() !== "form") {
    current = parentOf(current);
  }
  return current;
};
const deepest = 50;
/** Find elements in the page and in its open shadow roots. */
export const findAll = (
  selector: string,
  root: Document | ShadowRoot = document,
  depth = 0
): Element[] => {
  if (depth > deepest) {
    return [];
  }
  const nested = [...root.querySelectorAll("*")].flatMap(({ shadowRoot }) =>
    shadowRoot ? findAll(selector, shadowRoot, depth + 1) : []
  );
  return [...root.querySelectorAll(selector), ...nested];
};
