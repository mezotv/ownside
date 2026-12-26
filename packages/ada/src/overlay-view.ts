import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";
import { rememberFocus, trapFocus } from "@ownside/widget/focus";

import type { Ui } from "./ui.js";

interface OverlayOptions {
  className: string;
  /** Leave out when the visitor has to use one of the buttons. */
  dismiss?: (() => void) | undefined;
  label: string;
}

/** Put a dialog over the chat. The chat behind it cannot be used meanwhile. */
export const openOverlay = (
  { root, scope }: Pick<Ui, "root" | "scope">,
  { className, dismiss, label }: OverlayOptions,
  ...children: Child[]
) => {
  const restore = rememberFocus();
  const node = element(
    "div",
    {
      "aria-label": label,
      "aria-modal": "true",
      class: className,
      role: "dialog",
      tabindex: -1,
    },
    ...children
  );
  const release = trapFocus(node);
  node.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      dismiss?.();
    }
  });
  root.append(node);
  const remove = scope.add(() => {
    release();
    node.remove();
    restore();
  });
  node.focus({ preventScroll: true });
  return { close: () => remove(), node };
};
