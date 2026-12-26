import { cleanText, isElement, isExcluded } from "./elements.js";

const isMarkedInside = (element: Element) =>
  element.querySelector(".ph-no-capture, .ph-sensitive") !== null;

/** Whether part of the selection lies in an element that the page excluded. */
const touchesExcluded = (range: Range) => {
  const { commonAncestorContainer: container } = range;
  const around = isElement(container) ? container : container.parentElement;
  if (!around) {
    return false;
  }
  if (isExcluded(around)) {
    return true;
  }
  if (!isMarkedInside(around) && !around.querySelector("slot")) {
    return false;
  }
  return [...around.querySelectorAll("*")].some(
    (element) =>
      range.intersectsNode(element) &&
      (isExcluded(element) ||
        (element.shadowRoot?.querySelector(".ph-no-capture, .ph-sensitive") ??
          null) !== null)
  );
};

/** Read the text that the visitor copied, unless the page excluded any of it. */
export const selectedText = () => {
  const selection = getSelection();
  const whole = selection?.toString() ?? "";
  const text = cleanText(whole).trim();
  if (!selection || !text) {
    return;
  }
  const ranges = Array.from({ length: selection.rangeCount }, (_, index) =>
    selection.getRangeAt(index)
  );
  return ranges.some(touchesExcluded)
    ? undefined
    : { length: whole.length, text };
};
