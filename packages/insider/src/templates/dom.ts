import { findAll } from "../elements.js";

export type Rules = Record<string, number | string | null | undefined>;
type Styled = Element & ElementCSSInlineStyle;

const isStyled = (element: Element): element is Styled => "style" in element;

/** Set inline style rules. An empty text removes a rule. */
export const setStyle = (
  elements: Element | Iterable<Element>,
  rules: Rules,
  priority = ""
) => {
  const list = elements instanceof Element ? [elements] : elements;
  for (const element of list) {
    if (isStyled(element)) {
      for (const [name, value] of Object.entries(rules)) {
        element.style.setProperty(name, String(value ?? ""), priority);
      }
    }
  }
};
export const hide = (elements: Element | Iterable<Element>) =>
  setStyle(elements, { display: "none" });
export const show = (elements: Element | Iterable<Element>) =>
  setStyle(elements, { display: "" });

export const find = (selector: string): HTMLElement | undefined => {
  const [found] = findAll(selector);
  return found instanceof HTMLElement ? found : undefined;
};
/** Find elements inside another one. An invalid selector finds nothing. */
export const within = (
  parent: Element | null | undefined,
  selector: string
) => {
  try {
    return [...(parent?.querySelectorAll<HTMLElement>(selector) ?? [])];
  } catch {
    return [];
  }
};
export const isVisible = (element: Element | null | undefined) =>
  element instanceof HTMLElement &&
  (element.offsetWidth > 0 ||
    element.offsetHeight > 0 ||
    element.getClientRects().length > 0);

export const create = (
  attributes: Record<string, string>,
  rules: Rules = {},
  name = "div"
) => {
  const element = document.createElement(name);
  for (const [attribute, value] of Object.entries(attributes)) {
    element.setAttribute(attribute, value);
    if (attribute === "class") {
      // Insider also sets the property's name as an attribute.
      element.setAttribute("classname", value);
    }
  }
  setStyle(element, rules);
  return element;
};
export const wrapperOf = (id: string) => find(`.ins-preview-wrapper-${id}`);

/** Listen for an event on elements that a page may add later. */
export const delegate = (
  signal: AbortSignal,
  type: string,
  selector: string,
  listener: (event: Event, element: HTMLElement) => void
) =>
  document.addEventListener(
    type,
    (event) => {
      const { target } = event;
      const found =
        target instanceof Element
          ? target.closest<HTMLElement>(selector)
          : undefined;
      if (found) {
        listener(event, found);
      }
    },
    { signal }
  );
/** Find an ancestor. The element itself does not count. */
export const ancestorOf = (
  element: Element | null | undefined,
  selector: string
) => element?.parentElement?.closest<HTMLElement>(selector) ?? undefined;
export const has = (element: Element | null | undefined, name: string) =>
  element?.classList.contains(name) ?? false;
/** IDs of template elements look like "ins-question-12". */
export const idPart = (element: Element | null | undefined, index = 2) =>
  element?.id.split("-")[index];
export const joinText = (elements: Iterable<Element>) =>
  Array.from(elements, ({ textContent }) => textContent).join("");
/** The position of an element among its siblings, or -1. */
export const positionOf = (element: Element | null | undefined) =>
  element?.parentElement
    ? [...element.parentElement.children].indexOf(element)
    : -1;
