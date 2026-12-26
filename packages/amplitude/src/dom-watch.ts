import { findAllIn, matchesSelector } from "./dom.js";

/** Run work for each matching element, now and when it is added later. */
export const watchElements = <Tag extends "a" | "form">(
  tag: Tag,
  signal: AbortSignal,
  found: (element: HTMLElementTagNameMap[Tag]) => void
) => {
  const start = () => {
    if (signal.aborted) {
      return;
    }
    for (const element of document.querySelectorAll(tag)) {
      found(element);
    }
    const observer = new MutationObserver((records) => {
      for (const { addedNodes } of records) {
        for (const node of addedNodes) {
          if (node instanceof Element) {
            if (matchesSelector(node, tag)) {
              // SAFETY: The element matches the tag name.
              found(node as HTMLElementTagNameMap[Tag]);
            }
            for (const element of findAllIn(node, tag)) {
              // SAFETY: The element matches the tag name.
              found(element as HTMLElementTagNameMap[Tag]);
            }
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  };
  if (document.readyState === "complete") {
    start();
  } else {
    window.addEventListener("load", start, { once: true, signal });
  }
};
