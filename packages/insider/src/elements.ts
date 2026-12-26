import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";

import { MINUTE } from "./clock.js";

interface Awaited {
  cancel: () => void;
  receive: (found: Element[]) => void;
  repeats: boolean;
  selector: string;
}

/** Find all elements for a selector. An invalid selector finds nothing. */
export const findAll = (selector: string): Element[] => {
  try {
    return [...document.querySelectorAll(selector)];
  } catch {
    return [];
  }
};

/** Remove an element, also a form with a field named "remove". */
export const removeElement = (element: Element) =>
  memberOf(element, "remove").call(element);

/** Wait for elements that a page adds later. */
export const createElementWatcher = (signal: AbortSignal) => {
  let awaited: Awaited[] = [];
  let observer: MutationObserver | undefined;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    awaited = awaited.filter((entry) => {
      const found = findAll(entry.selector);
      if (found.length === 0) {
        return true;
      }
      entry.receive(found);
      entry.cancel();
      return entry.repeats;
    });
  };
  signal.addEventListener(
    "abort",
    () => {
      observer?.disconnect();
      clearTimeout(scheduled);
      awaited = [];
    },
    { once: true }
  );
  const observe = () => {
    observer = new MutationObserver(() => {
      clearTimeout(scheduled);
      scheduled = setTimeout(check, 10);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  };
  return {
    /**
     * Run a task as soon as the page has the elements. With `repeats`, the task also
     * runs for elements that appear later.
     */
    whenFound(
      selector: string,
      receive: (found: Element[]) => void,
      options?: { missing?: () => void; repeats?: boolean }
    ) {
      if (signal.aborted) {
        return;
      }
      const { missing, repeats = false } = options ?? {};
      const found = findAll(selector);
      if (found.length > 0) {
        receive(found);
        if (!repeats) {
          return;
        }
      }
      awaited.push({
        cancel: later(signal, MINUTE, () => missing?.()),
        receive,
        repeats,
        selector,
      });
      if (!observer) {
        observe();
      }
    },
  };
};
export type ElementWatcher = ReturnType<typeof createElementWatcher>;
