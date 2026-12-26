import { memberOf } from "@ownside/core/forms";
import { trapFocus } from "@ownside/widget/focus";

import { attributeOf, findIn, isMatch, parentOf } from "../elements.js";
import { nestedController } from "../forms/scope.js";

const edge = 8;
const gap = 4;

const speaks = "[aria-live],.k-toasts";

/** Hide everything but the element, and what speaks for itself, from screen readers. */
export const coverOthers = (content: HTMLElement) => {
  const covered: Element[] = [];
  const cover = (other: Element) => {
    if (isMatch(other, speaks)) {
      return;
    }
    if (findIn(other, speaks)) {
      for (const child of memberOf(other, "children")) {
        cover(child);
      }
    } else if (
      attributeOf(other, "aria-hidden") === null &&
      !["LINK", "SCRIPT", "STYLE"].includes(memberOf(other, "tagName"))
    ) {
      memberOf(other, "setAttribute").call(other, "aria-hidden", "true");
      covered.push(other);
    }
  };
  let node: Element = content;
  let parent = parentOf(node);
  while (node !== document.body && parent) {
    for (const other of memberOf(parent, "children")) {
      if (other !== node) {
        cover(other);
      }
    }
    node = parent;
    parent = parentOf(node);
  }
  return () => {
    for (const other of covered) {
      memberOf(other, "removeAttribute").call(other, "aria-hidden");
    }
  };
};

/** Show something beside an element of the page until the visitor turns away. */
export const openPopover = (
  signal: AbortSignal,
  anchor: HTMLElement,
  content: HTMLElement,
  { isAtEnd = false } = {}
) => {
  const controller = nestedController(signal);
  const close = () => controller.abort();
  content.setAttribute("popover", "manual");
  content.classList.add("k-pop", "kl-hub-surface-content");
  anchor.after(content);
  content.showPopover();
  const place = () => {
    const rect = anchor.getBoundingClientRect();
    const { offsetHeight, offsetWidth } = content;
    const isBelow =
      rect.bottom + gap + offsetHeight <= window.innerHeight ||
      rect.top < window.innerHeight - rect.bottom;
    const top = isBelow ? rect.bottom + gap : rect.top - gap - offsetHeight;
    const left = isAtEnd
      ? rect.right - offsetWidth
      : rect.left + rect.width / 2 - offsetWidth / 2;
    content.style.setProperty("top", `${Math.max(edge, top)}px`);
    content.style.setProperty(
      "left",
      `${Math.max(edge, Math.min(left, window.innerWidth - offsetWidth - edge))}px`
    );
  };
  place();
  anchor.setAttribute("aria-expanded", "true");
  const uncover = coverOthers(content);
  const untrap = trapFocus(content);
  controller.signal.addEventListener(
    "abort",
    () => {
      const hadFocus = content.contains(document.activeElement);
      uncover();
      untrap();
      content.remove();
      if (hadFocus) {
        anchor.focus({ preventScroll: true });
      }
      anchor.setAttribute("aria-expanded", "false");
    },
    { once: true }
  );
  const own = { signal: controller.signal };
  document.addEventListener(
    "pointerdown",
    ({ target }) => {
      if (
        target instanceof Node &&
        !content.contains(target) &&
        !anchor.contains(target)
      ) {
        close();
      }
    },
    own
  );
  content.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  });
  window.addEventListener("resize", place, own);
  window.addEventListener("scroll", place, { ...own, capture: true });
  content
    .querySelector<HTMLElement>("input, button, [tabindex='0']")
    ?.focus({ preventScroll: true });
  return { close, isOpen: () => !controller.signal.aborted };
};
