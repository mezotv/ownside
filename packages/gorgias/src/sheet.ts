import { element, iconButton } from "@ownside/widget/dom";
import { rememberFocus } from "@ownside/widget/focus";

interface Options {
  closeLabel: string;
  label: string;
  onClose?: () => void;
  parent: Element | null | undefined;
}

/** A sheet over a part of the chat. Escape and its button close only the sheet. */
export const openSheet = ({ closeLabel, label, onClose, parent }: Options) => {
  const restore = rememberFocus();
  const close = iconButton("close", closeLabel);
  const body = element("div", { class: "drawer-body" });
  const node = element(
    "section",
    { "aria-label": label, class: "drawer", role: "dialog", tabindex: -1 },
    element("div", { class: "drawer-head" }, element("span"), close),
    body
  );
  let isOpen = true;
  const dispose = () => {
    if (isOpen) {
      isOpen = false;
      node.remove();
      restore();
      onClose?.();
    }
  };
  close.addEventListener("click", dispose);
  node.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      dispose();
    }
  });
  parent?.append(node);
  node.focus({ preventScroll: true });
  return {
    body,
    close: dispose,
    get isOpen() {
      return isOpen;
    },
    node,
  };
};
export type Sheet = ReturnType<typeof openSheet>;
