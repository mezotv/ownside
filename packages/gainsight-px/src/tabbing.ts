export const lastTab = 32_767;
export const firstTab = lastTab - 1000;
const tabbable = "data-apt-tabbable-element";

/** Give the links of an engagement their place in the order of the Tab key. */
export const assignTabs = (root: ParentNode, start: number) => {
  let next = start;
  for (const element of root.querySelectorAll("a[href], button[onclick]")) {
    element.setAttribute("tabindex", String(next));
    element.setAttribute("role", "button");
    element.setAttribute(tabbable, "true");
    next += 1;
  }
  return next;
};
export const markTabbable = (element: Element) =>
  element.setAttribute(tabbable, "true");

/** Let the Enter key press the links and buttons of engagements. */
export const pressWithEnter = (signal: AbortSignal) => {
  document.addEventListener(
    "keydown",
    (event) => {
      const { activeElement: active } = document;
      if (
        event.key === "Enter" &&
        active instanceof HTMLElement &&
        active.hasAttribute(tabbable)
      ) {
        active.click();
        event.preventDefault();
      }
    },
    { signal }
  );
};
export const onEnter = (
  element: Element,
  task: () => void,
  signal: AbortSignal
) => {
  element.addEventListener(
    "keydown",
    (event) => {
      if (event instanceof KeyboardEvent && event.key === "Enter") {
        task();
      }
    },
    { signal }
  );
};
/** Pressing the mouse button must not move the focus to a control. */
export const keepFocusOn = (
  element: Element,
  signal: AbortSignal,
  target?: HTMLElement
) => {
  element.addEventListener(
    "mousedown",
    (event) => {
      event.preventDefault();
      target?.focus({ preventScroll: true });
    },
    { signal }
  );
};
/** Bring the focus back when it leaves an engagement that covers the page. */
export const holdFocus = (
  area: Element,
  target: Pick<HTMLElement, "focus">,
  signal: AbortSignal,
  /** An element of the page that may have the focus too. */
  other?: Element
) => {
  document.addEventListener(
    "focusin",
    ({ target: focused }) => {
      if (
        focused instanceof Node &&
        !area.contains(focused) &&
        !other?.contains(focused)
      ) {
        target.focus({ preventScroll: true });
      }
    },
    { signal }
  );
};
