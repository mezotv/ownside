import { later } from "@ownside/core/client";

const recheck = 250;

const find = (selector: string) => {
  try {
    return document.querySelector(selector);
  } catch {
    // The site can enter any text as a selector.
    return null;
  }
};

/** Run a task with an element of the page as soon as the element exists. */
export const whenPlaced = (
  signal: AbortSignal,
  selector: string,
  task: (parent: Element) => void
) => {
  const attempt = () => {
    const parent = find(selector);
    if (parent) {
      task(parent);
    }
    return parent !== null;
  };
  if (attempt()) {
    return;
  }
  later(signal, recheck, () => {
    if (attempt()) {
      return;
    }
    const observer = new MutationObserver(() => {
      if (attempt()) {
        observer.disconnect();
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  });
};
