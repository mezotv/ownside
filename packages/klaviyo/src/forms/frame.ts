import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import { element, iconButton } from "@ownside/widget/dom";
import { rememberFocus } from "@ownside/widget/focus";
import { createHost } from "@ownside/widget/host";

import type { Form } from "./data.js";
import { isMobile } from "./device.js";
import { nextNumber } from "./ids.js";
import { styles } from "./styles.js";
import { box, formTheme, paint, size } from "./theme.js";

const layer = 90_000;
let locks = 0;
/** Keep the page behind a modal form in its place. */
const lockScroll = () => {
  const root = document.documentElement;
  const { style } = root;
  const before = style.overflow;
  locks += 1;
  if (locks === 1) {
    style.overflow = "hidden";
  }
  return () => {
    locks -= 1;
    if (locks === 0) {
      style.overflow = before === "hidden" ? "" : before;
      if (style.length === 0) {
        root.removeAttribute("style");
      }
    }
  };
};

export interface FrameOptions {
  /** The element of the page that holds an embedded form. */
  embed: Element | undefined;
  number: string;
  onDismiss: () => void;
  signal: AbortSignal;
}

const isModal = ({ type }: Form) => type === "POPUP" || type === "FULLSCREEN";
export const placeholdersOf = ({ id }: Form) =>
  document.querySelectorAll(`div.klaviyo-form-${CSS.escape(id)}`);

const ignoresOverlay = ({ data }: Form) => {
  const settings = fieldsOf(data.ignoreOverlayDismissal);
  return settings[isMobile() ? "mobile" : "desktop"] === true;
};

const createCross = (theme: Fields, onDismiss: () => void) => {
  const cross = fieldsOf(theme.dismissButtonStyles);
  const node = iconButton("close", "Close dialog", "cross klaviyo-close-form");
  node.removeAttribute("title");
  const gap = fieldsOf(cross.margin);
  const side = cross.position === "left" ? "left" : "right";
  paint(node, {
    "background-color": cross.backgroundColor,
    color: cross.xColor,
    height: size(cross.size),
    [side]: size(numberOf(gap[side]) ?? 8),
    top: size(gap.top),
    width: size(cross.size),
  });
  node.addEventListener("click", onDismiss);
  return node;
};

/** Open a dialog, and listen for every way to leave a form without its buttons. */
const watchDismissal = (
  form: Form,
  shell: HTMLElement,
  onDismiss: () => void
) => {
  if (!(shell instanceof HTMLDialogElement) || form.isPreview) {
    shell.addEventListener("keydown", ({ key }) => {
      if (key === "Escape") {
        onDismiss();
      }
    });
  }
  if (!(shell instanceof HTMLDialogElement)) {
    return;
  }
  // The bar of a preview must stay in reach beside the form.
  if (form.isPreview) {
    shell.show();
  } else {
    shell.showModal();
  }
  shell.addEventListener("cancel", (event) => {
    event.preventDefault();
    onDismiss();
  });
  // The browser can skip the cancel event and close at once.
  shell.addEventListener("close", onDismiss);
  shell.addEventListener("mousedown", ({ button, target }) => {
    if (
      button === 0 &&
      target === shell &&
      form.type === "POPUP" &&
      !ignoresOverlay(form)
    ) {
      onDismiss();
    }
  });
};

const createPanel = (form: Form, theme: Fields, isEmbed: boolean) => {
  const panel = element("div", { class: "frame" });
  const isWide = theme.size === "100%";
  if (["FLYOUT", "POPUP"].includes(form.type)) {
    paint(panel, {
      margin: box(theme.margin),
      width: isWide ? "100%" : size(theme.size),
    });
  } else if (isEmbed && theme.isMaxWidth === true && !isWide) {
    paint(panel, { "max-width": size(theme.size) });
  }
  return panel;
};

/** Place a form on the page. The caller fills in the steps. */
export const createFrame = (form: Form, options: FrameOptions) => {
  nextNumber();
  const { embed, number, onDismiss, signal } = options;
  const theme = formTheme(form);
  const host = createHost({
    id: `klaviyo-form-${number}`,
    parent: embed ?? document.body,
    styles,
    zIndex: layer,
  });
  const names = ["klaviyo-form", `form-version-cid-${number}`];
  embed?.classList.add(...names);
  const label = textOf(form.data.accessibleName)?.trim() || `${form.type} Form`;
  const shell = element(isModal(form) ? "dialog" : "div", {
    "aria-label": embed ? undefined : label,
    "aria-modal": isModal(form) && !form.isPreview ? "true" : undefined,
    class: "shell",
    "data-direction": form.type === "FLYOUT" ? form.direction : undefined,
    "data-fixed": form.type === "BANNER" && form.banner.isFixed,
    "data-form": form.type,
    "data-top": form.type === "BANNER" && form.banner.isTop,
    role: embed ? undefined : "dialog",
  });
  const panel = createPanel(form, theme, embed !== undefined);
  const announcer = element("div", {
    "aria-atomic": "true",
    "aria-live": "assertive",
    class: "klaviyo-sr-only",
    role: "alert",
  });
  paint(shell, {
    "--kl-focus": theme.focusColor,
    "--kl-overlay": theme.overlayColor,
  });
  if (
    !embed &&
    !(form.type === "BANNER" && form.data.showCloseButton === false)
  ) {
    panel.append(createCross(theme, onDismiss));
  }
  const content = element("div", { class: "content" });
  panel.append(content, announcer);
  shell.append(panel);
  host.root.append(shell);
  const restoreFocus = embed ? undefined : rememberFocus();
  const release = isModal(form) ? lockScroll() : undefined;
  if (!embed) {
    watchDismissal(form, shell, onDismiss);
  }
  let isOpen = true;
  let silence: ReturnType<typeof setTimeout> | undefined;
  const dispose = () => {
    if (!isOpen) {
      return;
    }
    isOpen = false;
    clearTimeout(silence);
    embed?.classList.remove(...names);
    release?.();
    host.dispose();
    restoreFocus?.();
  };
  signal.addEventListener("abort", dispose, { once: true });
  return {
    /** Read a text to people who use a screen reader, and take it away afterwards. */
    announce(text: string) {
      clearTimeout(silence);
      announcer.textContent = text;
      silence = setTimeout(() => announcer.replaceChildren(), 2500);
    },
    /** Leave with the animation of the form, and then report that it is gone. */
    close(done: () => void) {
      const isStill =
        embed !== undefined ||
        form.type === "BANNER" ||
        matchMedia("(prefers-reduced-motion:reduce)").matches;
      const finish = () => {
        dispose();
        done();
      };
      if (isStill) {
        finish();
        return;
      }
      shell.classList.add("leaving");
      later(signal, isModal(form) ? 350 : 500, finish);
    },
    content,
    get isConnected() {
      return host.element.isConnected;
    },
    root: host.root,
    theme,
  };
};
export type Frame = ReturnType<typeof createFrame>;
