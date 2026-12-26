import type { GuideStep } from "./guide-steps.js";
import { waitsForElement } from "./guide-steps.js";
import type { Settings } from "./settings.js";
import { standInOf } from "./stand-in.js";
import { onEnter } from "./tabbing.js";

/** Whether the Enter key writes text or a new line in an element. */
const takesText = (element: Element) =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement &&
    !["button", "checkbox", "radio", "reset", "submit"].includes(element.type));

/** Go on once people finish typing in the field of a tooltip. */
export const watchTyping = (
  element: Element,
  onDone: () => void,
  signal: AbortSignal
) => {
  standInOf(element)?.watch("INPUT_TEXT_COMPLETION", onDone, signal);
  if (!takesText(element)) {
    return;
  }
  const stop = new AbortController();
  element.addEventListener(
    "keydown",
    (event) => {
      if (
        event instanceof KeyboardEvent &&
        (event.key === "Enter" || event.key === "Tab")
      ) {
        stop.abort();
        onDone();
      }
    },
    { signal: AbortSignal.any([signal, stop.signal]) }
  );
};

/** Keep a menu open that would close when the pointer leaves its element. */
const holdPointer = (element: Element, signal: AbortSignal) => {
  for (const part of [element, element.nextElementSibling]) {
    for (const name of ["mouseleave", "mouseout"]) {
      part?.addEventListener(
        name,
        (event) => event.stopImmediatePropagation(),
        { signal }
      );
    }
  }
};
/** Go on once people click or point at the element of a tooltip. */
export const watchElement = (
  trigger: string,
  element: Element,
  settings: Settings,
  onDone: () => void,
  signal: AbortSignal
) => {
  if (takesText(element)) {
    return;
  }
  const standIn = standInOf(element);
  if (standIn) {
    standIn.watch(trigger, onDone, signal);
    return;
  }
  if (trigger === "ELEMENT_CLICK") {
    if (settings.is("elementClickToPointer")) {
      let pressed: EventTarget | null = null;
      const press = ({ target }: Event) => {
        pressed = target;
      };
      const release = ({ target }: Event) => {
        if (target === pressed) {
          onDone();
        }
      };
      element.addEventListener("pointerdown", press, { signal });
      element.addEventListener("pointerup", release, { signal });
    } else {
      element.addEventListener("click", onDone, { signal });
    }
    element.addEventListener("contextmenu", onDone, { signal });
  } else if (trigger === "ELEMENT_HOVER") {
    element.addEventListener("mouseenter", onDone, { signal });
    if (settings.is("guideAdvanceOnHover")) {
      holdPointer(element, signal);
    }
  } else {
    return;
  }
  onEnter(
    element,
    () => {
      onDone();
      if (element instanceof HTMLElement) {
        element.blur();
      }
    },
    signal
  );
};
export const hasElementTrigger = (step: GuideStep) =>
  waitsForElement(step) || Boolean(step.navigation.useElementListener);
