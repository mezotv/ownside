import type { Scope } from "@ownside/widget/scope";

const throttle = 500;

/** Wait for elements that the page adds later. */
export const createWaiting = (scope: Scope) => {
  const waiting = new Map<string, PromiseWithResolvers<null>>();
  let scheduled = false;
  const observer = new MutationObserver(() => {
    if (scheduled) {
      return;
    }
    scheduled = true;
    scope.timeout(() => {
      scheduled = false;
      for (const [selector, { resolve }] of waiting) {
        if (document.querySelector(selector)) {
          waiting.delete(selector);
          resolve(null);
        }
      }
      if (!waiting.size) {
        observer.disconnect();
      }
    }, throttle);
  });
  const clear = () => {
    waiting.clear();
    observer.disconnect();
  };
  scope.add(clear);
  return {
    /** Forget every element that did not appear. */
    clear,
    async element(selector: string) {
      if (document.querySelector(selector)) {
        return null;
      }
      const entry = waiting.get(selector) ?? Promise.withResolvers<null>();
      waiting.set(selector, entry);
      observer.observe(document, {
        attributes: true,
        childList: true,
        subtree: true,
      });
      return await entry.promise;
    },
  };
};
export type Waiting = ReturnType<typeof createWaiting>;
