import { element, iconButton } from "./dom.js";
import { focusableIn, rememberFocus } from "./focus.js";
import type { WidgetHost } from "./host.js";
import { createPictures } from "./pictures.js";
import { safeMedia } from "./urls.js";

export interface PanelOptions {
  title: string;
  subtitle?: string;
  closeLabel: string;
  backLabel: string;
  onClose: () => void;
  onBack?: () => void;
}

let sequence = 0;

/** A non-modal dialog. The page behind it stays usable. */
export const createPanel = (
  host: WidgetHost,
  options: PanelOptions,
  pictures = createPictures()
) => {
  sequence += 1;
  const titleId = `ownside-panel-title-${sequence}`;
  const heading = element("h2", { id: titleId }, options.title);
  const detail = element("p", { hidden: !options.subtitle }, options.subtitle);
  const avatars = element("div", { class: "avatars", hidden: true });
  const back = iconButton("back", options.backLabel);
  const close = iconButton("close", options.closeLabel);
  const notice = element("div", {
    class: "notice",
    hidden: true,
    role: "status",
  });
  const body = element("div", { class: "body" });
  const footer = element("div", { class: "footer" });
  back.hidden = true;
  const node = element(
    "section",
    {
      "aria-labelledby": titleId,
      class: "panel surface enter",
      hidden: true,
      part: "panel",
      role: "dialog",
      tabindex: -1,
    },
    element(
      "header",
      {},
      back,
      avatars,
      element("div", { class: "heading" }, heading, detail),
      close
    ),
    notice,
    body,
    footer
  );
  let closable = true;
  let restore: (() => void) | undefined;
  const requestClose = () => options.onClose();
  const requestBack = () => options.onBack?.();
  const keys = (event: KeyboardEvent) => {
    if (closable && event.key === "Escape" && !event.isComposing) {
      event.stopPropagation();
      options.onClose();
    }
  };
  close.addEventListener("click", requestClose);
  back.addEventListener("click", requestBack);
  node.addEventListener("keydown", keys);
  host.root.append(node);
  return {
    /** Put a control beside the close button. */
    addTool: (tool: HTMLElement) => close.before(tool),
    body,
    dispose() {
      close.removeEventListener("click", requestClose);
      back.removeEventListener("click", requestBack);
      node.removeEventListener("keydown", keys);
      node.remove();
    },
    element: node,
    footer,
    /** Show the people who answer. An unsafe address is left out. */
    setAvatars(urls: readonly string[]) {
      const sources = urls.flatMap((url) => safeMedia(url) ?? []);
      avatars.hidden = sources.length === 0;
      avatars.replaceChildren();
      avatars.replaceChildren(
        ...sources.map((src) => pictures.draw(src, { name: "avatar" }))
      );
    },
    setBack(visible: boolean) {
      back.hidden = !visible;
    },
    /** Leave out the close button, for a panel that is part of the page. */
    setClosable(next: boolean) {
      closable = next;
      close.hidden = !next;
    },
    setHeading(title: string, subtitle = "") {
      heading.textContent = title;
      detail.textContent = subtitle;
      detail.hidden = !subtitle;
    },
    setNotice(text: string) {
      notice.textContent = text;
      notice.hidden = !text;
    },
    /** Move focus only for a visitor action. A scripted open must not steal it. */
    setOpen(open: boolean, moveFocus: boolean) {
      if (open === !node.hidden) {
        return;
      }
      if (open) {
        restore = moveFocus ? rememberFocus() : undefined;
        node.hidden = false;
        if (moveFocus) {
          const target =
            // A form or another view can hide the text field.
            focusableIn(footer).find(
              ({ localName }) => localName === "textarea"
            ) ??
            focusableIn(body)[0] ??
            node;
          target.focus({ preventScroll: true });
        }
        return;
      }
      const focused = host.root.activeElement;
      const inside = focused !== null && node.contains(focused);
      node.hidden = true;
      if (inside) {
        restore?.();
      }
      restore = undefined;
    },
  };
};
