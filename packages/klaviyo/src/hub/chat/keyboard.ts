import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";

import { parentOf } from "../../elements.js";
import { nestedController } from "../../forms/scope.js";

/** Anything lower is a bar of the browser, not a keyboard. */
const lowest = 120;

const keyboardHeight = () => {
  const { visualViewport } = window;
  const height = visualViewport
    ? document.documentElement.clientHeight - visualViewport.height
    : 0;
  return height >= lowest ? Math.round(height) : 0;
};

const canScroll = (target: EventTarget | null, limit: Element) => {
  for (
    let node = target instanceof Element ? target : null;
    node && node !== limit;
    node = parentOf(node)
  ) {
    if (
      memberOf(node, "scrollHeight") > memberOf(node, "clientHeight") &&
      /auto|scroll/u.test(getComputedStyle(node).overflowY)
    ) {
      return true;
    }
  }
  return false;
};

/** Keep the page behind the chat where it is while the keyboard is open. */
const holdPage = (signal: AbortSignal) => {
  const { scrollX, scrollY } = window;
  const nodes = [document.documentElement, document.body];
  const before = nodes.map((node) => node.style.getPropertyValue("overflow"));
  for (const node of nodes) {
    node.style.setProperty("overflow", "hidden");
  }
  window.scrollTo(0, 0);
  document.addEventListener(
    "touchmove",
    (event) => {
      if (event.cancelable && !canScroll(event.target, document.body)) {
        event.preventDefault();
      }
    },
    { passive: false, signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      for (const [index, node] of nodes.entries()) {
        const value = before[index];
        if (value) {
          node.style.setProperty("overflow", value);
        } else {
          node.style.removeProperty("overflow");
        }
      }
      if (window.scrollX === 0 && window.scrollY === 0) {
        window.scrollTo(scrollX, scrollY);
      }
    },
    { once: true }
  );
};

const isZoomed = () =>
  Math.abs((window.visualViewport?.scale ?? 1) - 1) >= 0.01;

/** Lift the chat above the keyboard of a phone, and give it the height of the header. */
export const followKeyboard = (chat: HTMLElement, signal: AbortSignal) => {
  let held: AbortController | undefined;
  const update = () => {
    const height = keyboardHeight();
    const { activeElement } = document;
    const isWriting =
      height > 0 &&
      activeElement instanceof HTMLTextAreaElement &&
      chat.contains(activeElement);
    const end = document.documentElement.clientHeight - height;
    const lift = isWriting
      ? Math.max(0, Math.round(chat.getBoundingClientRect().bottom - end))
      : 0;
    chat.style.setProperty("--kl-local-keyboard-lift", `${lift}px`);
    if (lift > 0) {
      chat.dataset.klDrawerHideHeader = "";
      if (!held) {
        held = nestedController(signal);
        holdPage(held.signal);
      }
    } else {
      delete chat.dataset.klDrawerHideHeader;
      held?.abort();
      held = undefined;
    }
  };
  const look = () => {
    if (!isZoomed()) {
      update();
    }
  };
  const listening = { signal };
  window.visualViewport?.addEventListener("resize", look, listening);
  document.addEventListener("focusin", look, listening);
  document.addEventListener(
    "focusout",
    () => later(signal, 16, look),
    listening
  );
  look();
};
