/** Find a page element. An invalid selector finds nothing. */
export const findElement = (selector: string) => {
  try {
    return selector ? document.querySelector<HTMLElement>(selector) : null;
  } catch {
    return null;
  }
};

export const isVisible = (node: HTMLElement | null): node is HTMLElement => {
  if (!node) {
    return false;
  }
  const { height, width } = node.getBoundingClientRect();
  return height > 0 && width > 0 && node.checkVisibility();
};

/** Browsers lay out in steps of 1/64 pixel. An animation adds a smaller error to the height. */
const layoutSteps = 64;
/** The height in whole pixels, rounded up. */
export const heightOf = (
  node: { getBoundingClientRect: () => { height: number } } | null | undefined
) =>
  Math.ceil(
    Math.round((node?.getBoundingClientRect().height ?? 0) * layoutSteps) /
      layoutSteps
  );

const shows = (node: HTMLElement) => node.textContent?.trim() ?? "";
/** Find the smallest element that shows a text. */
export const findByText = (text: string) => {
  const wanted = text.trim();
  if (!wanted) {
    return null;
  }
  const nodes = [...document.body.querySelectorAll<HTMLElement>("*")].filter(
    (node) => !/^(?:script|style)$/u.test(node.localName)
  );
  return (
    nodes.findLast((node) => shows(node) === wanted) ??
    nodes.findLast((node) => shows(node).includes(wanted)) ??
    null
  );
};
