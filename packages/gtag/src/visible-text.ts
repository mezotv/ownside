// oxlint-disable-next-line unicorn/prefer-dom-node-text-content -- Hidden text must not be reported.
const read = ({ innerText }: HTMLElement) => innerText;

/** The words of an element as a visitor reads them, without hidden parts. */
export const visibleText = (element?: Element | null) =>
  element instanceof HTMLElement ? read(element) : "";
