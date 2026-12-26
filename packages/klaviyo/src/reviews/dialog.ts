import { element } from "@ownside/widget/dom";
import { rememberFocus, trapFocus } from "@ownside/widget/focus";

import { nestedController } from "../forms/scope.js";

const lock = "kl_reviews__modal_open";

/** Cover the page until the visitor closes the dialog. */
export const openDialog = (
  parent: AbortSignal,
  { className, label }: { className: string; label: string }
) => {
  const controller = nestedController(parent);
  const { signal } = controller;
  const restore = rememberFocus();
  const node = element("div", {
    "aria-label": label,
    "aria-modal": "true",
    class: className,
    role: "dialog",
    tabindex: -1,
  });
  document.body.append(node);
  document.body.classList.add(lock);
  const release = trapFocus(node);
  node.focus({ preventScroll: true });
  const close = () => controller.abort();
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    },
    { capture: true, signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      release();
      node.remove();
      document.body.classList.remove(lock);
      restore();
    },
    { once: true }
  );
  return { close, node, signal };
};
