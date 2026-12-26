import { element, iconButton } from "./dom.js";
import { rememberFocus } from "./focus.js";
import type { WidgetHost } from "./host.js";

export interface ModalOptions {
  label: string;
  closeLabel?: string;
  /** Set false when the visitor has to choose one of the actions. */
  dismissible?: boolean;
  closeOnBackdrop?: boolean;
  fullscreen?: boolean;
  width?: number;
  onDismiss?: () => void;
}

/** Open a modal in the browser's top layer. The page behind it becomes inert. */
export const openModal = (
  host: WidgetHost,
  content: Node,
  options: ModalOptions
) => {
  const { dismissible = true } = options;
  const restore = rememberFocus();
  const node = element("dialog", {
    "aria-label": options.label,
    class: `modal surface enter${options.fullscreen ? " fullscreen" : ""}`,
  });
  if (options.width) {
    node.style.setProperty("--ownside-width", `${options.width}px`);
  }
  let open = true;
  const dispose = () => {
    if (!open) {
      return;
    }
    open = false;
    node.close();
    node.remove();
    restore();
  };
  const dismiss = () => {
    if (open && dismissible) {
      dispose();
      options.onDismiss?.();
    }
  };
  if (dismissible) {
    const close = iconButton(
      "close",
      options.closeLabel ?? "Close",
      "icon dismiss"
    );
    close.addEventListener("click", dismiss);
    node.append(close);
  }
  node.append(content);
  node.addEventListener("cancel", (event) => {
    event.preventDefault();
    dismiss();
  });
  node.addEventListener("click", (event) => {
    if (options.closeOnBackdrop && event.target === node) {
      const box = node.getBoundingClientRect();
      const inside =
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom;
      if (!inside) {
        dismiss();
      }
    }
  });
  host.root.append(node);
  node.showModal();
  return { dismiss, dispose, element: node };
};
