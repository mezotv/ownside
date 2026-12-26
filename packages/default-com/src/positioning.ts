const held = new WeakMap<HTMLElement, { count: number; previous: string }>();

/** Give an element a position, so that a frame can cover it. Undo it afterwards. */
export const holdPosition = (element: HTMLElement, signal: AbortSignal) => {
  if (signal.aborted) {
    return;
  }
  let hold = held.get(element);
  if (!hold) {
    if (getComputedStyle(element).position !== "static") {
      return;
    }
    hold = { count: 0, previous: element.style.position };
    held.set(element, hold);
    element.style.position = "relative";
  }
  const current = hold;
  current.count += 1;
  signal.addEventListener(
    "abort",
    () => {
      current.count -= 1;
      if (current.count === 0) {
        held.delete(element);
        if (element.style.position === "relative") {
          element.style.position = current.previous;
        }
      }
    },
    { once: true }
  );
};

const isSelector = (target: Element | string | undefined): target is string =>
  target !== undefined && !(target instanceof Element);
/** Find the element in which the page wants to show a scheduler. */
export const findTarget = (target: Element | string | undefined) => {
  const element = isSelector(target) ? document.querySelector(target) : target;
  return element instanceof HTMLElement ? element : undefined;
};
