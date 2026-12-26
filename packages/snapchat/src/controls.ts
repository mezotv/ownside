/** Same-origin parent pages have their own Element class, so check the shape instead. */
const isElement = (target: EventTarget): target is Element =>
  "closest" in target;

const actionable = "a, button, input[type=button i], input[type=submit i]";
const controlOf = (target: EventTarget | null) =>
  target && isElement(target) ? target.closest(actionable) : null;

const nameOf = (control: Element) => {
  // oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- Hidden content must never be included in a click label.
  const { innerText, text, value } =
    // SAFETY: Each member is optional, and every one of them holds text.
    control as Partial<HTMLButtonElement & HTMLAnchorElement>;
  return innerText || value || control.getAttribute("text") || text;
};

/** The visible name of the control or image that was clicked. */
export const labelOf = (target: EventTarget | null) => {
  if (!target || !isElement(target)) {
    return;
  }
  if (target.matches("img")) {
    const label = target.getAttribute("alt") || target.getAttribute("title");
    if (label) {
      return label;
    }
  }
  const control = controlOf(target);
  return control ? nameOf(control) || undefined : undefined;
};
export const classOf = (target: EventTarget | null) =>
  controlOf(target)?.getAttribute("class") ?? undefined;

export const find = <Found extends Element>(
  root: ParentNode,
  selector: string
) => {
  try {
    return root.querySelector<Found>(selector);
  } catch {
    // Account settings can hold a selector that this browser rejects.
    return null;
  }
};

/** Run once now and again after every change to the page, until told to stop. */
export const watch = (signal: AbortSignal, root: Node, task: () => boolean) => {
  if (task()) {
    return;
  }
  const observer = new MutationObserver(() => {
    if (task()) {
      observer.disconnect();
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  signal.addEventListener("abort", () => observer.disconnect(), {
    once: true,
  });
};
