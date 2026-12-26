import { element, icon } from "./dom.js";
import type { WidgetHost } from "./host.js";

export interface LauncherOptions {
  openLabel: string;
  closeLabel: string;
  /** Visible text beside the icon. */
  text?: string;
  unreadLabel?: (count: number) => string;
  onToggle: () => void;
}

export const createLauncher = (host: WidgetHost, options: LauncherOptions) => {
  const badge = element("span", {
    "aria-hidden": "true",
    class: "badge",
    hidden: true,
  });
  const glyph = element("span", { class: "glyph" });
  const caption = element("span", { hidden: !options.text }, options.text);
  const button = element(
    "button",
    {
      "aria-expanded": "false",
      class: options.text ? "launcher labelled" : "launcher",
      part: "launcher",
      type: "button",
    },
    glyph,
    caption,
    badge
  );
  let open = false;
  let unread = 0;
  let dismiss: string | undefined;
  const render = () => {
    const action = open ? options.closeLabel : (dismiss ?? options.openLabel);
    const text = caption.textContent;
    // Speech input finds the button by the text that the visitor sees.
    const base = action.toLowerCase().includes(text.toLowerCase())
      ? action
      : `${text}, ${action}`;
    const closes = open || dismiss !== undefined;
    const count =
      unread && !closes
        ? (options.unreadLabel?.(unread) ?? `${unread} unread`)
        : "";
    button.setAttribute("aria-label", count ? `${base}, ${count}` : base);
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("open", open);
    badge.hidden = !unread || closes;
    badge.textContent = unread > 99 ? "99+" : String(unread);
    glyph.replaceChildren(icon(closes ? "close" : "chat"));
  };
  button.addEventListener("click", options.onToggle);
  render();
  host.root.append(button);
  return {
    dispose() {
      button.removeEventListener("click", options.onToggle);
      button.remove();
    },
    element: button,
    /** Look like a close button for something beside the closed chat. */
    setDismiss(label?: string) {
      if (label !== dismiss) {
        dismiss = label;
        render();
      }
    },
    setOpen(next: boolean) {
      open = next;
      render();
    },
    /** Change the text beside the icon. An empty text leaves only the icon. */
    setText(text: string) {
      caption.textContent = text;
      caption.hidden = !text;
      button.classList.toggle("labelled", Boolean(text));
      render();
    },
    setUnread(next: number) {
      unread = Math.max(0, Math.trunc(next) || 0);
      render();
    },
    setVisible(visible: boolean) {
      button.hidden = !visible;
    },
  };
};
