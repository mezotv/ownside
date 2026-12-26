import { delegate, find, isVisible, within } from "./dom.js";
import { OVERLAY } from "./overlay.js";

const dialog = '[class*="ins-preview-wrapper-"][aria-modal="true"]';
const focusable =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** The elements inside a template that the keyboard can reach. */
export const focusableIn = (element: Element | undefined) =>
  within(element, focusable).filter((candidate) => {
    const { display, opacity, visibility } = getComputedStyle(candidate);
    return (
      display !== "none" &&
      visibility !== "hidden" &&
      opacity !== "0" &&
      !candidate.hasAttribute("disabled")
    );
  });

const keepFocus = (event: KeyboardEvent, box: Element) => {
  const elements = focusableIn(box);
  const [first] = elements;
  const last = elements.at(-1);
  const { activeElement: current } = document;
  if (!first) {
    return;
  }
  if (current && !box.contains(current)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && current === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && current === last) {
    event.preventDefault();
    first.focus();
  }
};

const hasOverlay = () => find(`#${OVERLAY}`) !== undefined;

/** Let visitors use templates without a mouse. */
export const followKeyboard = (signal: AbortSignal) => {
  document.addEventListener(
    "keydown",
    ({ key }) => {
      if (key === "Escape" && hasOverlay()) {
        const buttons = [...document.querySelectorAll(dialog)].flatMap((box) =>
          within(box, ".ins-element-close-button")
        );
        for (const button of buttons.filter((item) => isVisible(item))) {
          button.click();
        }
      }
    },
    { signal }
  );
  delegate(signal, "keydown", dialog, (event, box) => {
    if (event instanceof KeyboardEvent && event.key === "Tab" && hasOverlay()) {
      keepFocus(event, box);
    }
  });
  delegate(
    signal,
    "keydown",
    '[class*="ins-preview-wrapper-"] [role="button"]',
    (event, element) => {
      if (
        event instanceof KeyboardEvent &&
        (event.key === "Enter" || event.key === " ")
      ) {
        event.preventDefault();
        element.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            view: window,
          })
        );
      }
    }
  );
};
