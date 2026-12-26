const selector = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled):not([type=hidden])",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "[tabindex]",
].join(",");

/** The visible elements that Tab reaches. */
export const focusableIn = (container: ParentNode) =>
  [...container.querySelectorAll<HTMLElement>(selector)].filter(
    (node) =>
      node.tabIndex >= 0 &&
      node.getClientRects().length > 0 &&
      !node.closest("[inert]")
  );

/** Return the focused element, looking inside open shadow roots. */
export const deepActiveElement = () => {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
};

/** Remember the focused element and return a function that restores it. */
export const rememberFocus = () => {
  const previous = deepActiveElement();
  return () => {
    if (previous instanceof HTMLElement && previous.isConnected) {
      previous.focus({ preventScroll: true });
    }
  };
};

/** Tell whether Tab from this element would leave the container. */
const isLast = (
  active: Element,
  nodes: readonly HTMLElement[],
  backwards: boolean
) => {
  const side = backwards
    ? Node.DOCUMENT_POSITION_PRECEDING
    : Node.DOCUMENT_POSITION_FOLLOWING;
  // A script can focus an element that Tab skips, so compare positions.
  return !nodes.some(
    // oxlint-disable-next-line no-bitwise -- The browser answers with a bit mask.
    (node) => (active.compareDocumentPosition(node) & side) !== 0
  );
};

/** Keep Tab inside the container until the returned function runs. */
export const trapFocus = (container: HTMLElement) => {
  const handle = (event: KeyboardEvent) => {
    if (event.key !== "Tab") {
      return;
    }
    const nodes = focusableIn(container);
    const first = nodes.at(0);
    const last = nodes.at(-1);
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = deepActiveElement();
    if (
      !active ||
      !container.contains(active) ||
      isLast(active, nodes, event.shiftKey)
    ) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };
  container.addEventListener("keydown", handle);
  return () => container.removeEventListener("keydown", handle);
};
