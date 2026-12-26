import { later } from "@ownside/core/client";

import { innermost, isInert } from "./clickable.js";

const watched = {
  attributeFilter: [
    "style",
    "class",
    "hidden",
    "checked",
    "selected",
    "value",
    "display",
    "visibility",
  ],
  attributes: true,
  characterData: true,
  childList: true,
  subtree: true,
};

/** Report clicks on active elements after which nothing changes on the page. */
export const observeDeadClicks = (
  signal: AbortSignal,
  report: (event: Event) => void
) => {
  let waiting: { at: number; event: Event }[] = [];
  let changedAt = 0;
  let scheduled = false;
  const changed = () => {
    changedAt = Date.now();
  };
  const observer = new MutationObserver(changed);
  const seen = new WeakSet<ShadowRoot>();
  observer.observe(document.body ?? document.documentElement, watched);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  for (const type of ["change", "input", "submit", "select", "toggle"]) {
    document.addEventListener(type, changed, {
      capture: true,
      passive: true,
      signal,
    });
  }
  document.addEventListener("selectionchange", changed, { signal });
  window.addEventListener("hashchange", changed, { signal });
  window.addEventListener("scrollend", changed, { passive: true, signal });

  const check = (delay: number) => {
    const now = Date.now();
    const due = waiting.filter(({ at }) => now - at >= delay);
    waiting = waiting.filter((click) => !due.includes(click));
    for (const { at, event } of due) {
      if (changedAt < at - 100) {
        report(event);
      }
    }
    scheduled = waiting.length > 0;
    if (scheduled) {
      later(signal, delay, () => check(delay));
    }
  };
  return (event: Event, delay: number) => {
    const target = innermost(event);
    if (!target || isInert(target)) {
      return;
    }
    for (const step of event.composedPath()) {
      const root = step instanceof Element ? step.shadowRoot : null;
      if (root && !seen.has(root)) {
        seen.add(root);
        observer.observe(root, watched);
      }
    }
    waiting.push({ at: Date.now(), event });
    if (!scheduled) {
      scheduled = true;
      later(signal, delay, () => check(delay));
    }
  };
};
