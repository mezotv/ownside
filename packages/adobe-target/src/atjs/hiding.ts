import { pageNonce } from "../offers.js";
import { checksum, isFilled } from "./checks.js";
import type { Config } from "./settings.js";

const pageStyle = "at-body-style";
const viewsStyle = "at-views";
const idOf = (selector: string) => `at-${String(checksum(selector))}`;

const remove = (id: string) => document.querySelector(`[id="${id}"]`)?.remove();

/** Hide content that is about to change, so that visitors do not see it flicker. */
export const createHiding = (settings: () => Config, signal: AbortSignal) => {
  const add = (id: string, css: string) => {
    // Nothing would show the content again after consent has ended.
    if (signal.aborted || document.querySelector(`[id="${id}"]`)) {
      return;
    }
    const style = document.createElement("style");
    style.id = id;
    style.className = "at-flicker-control";
    const nonce = settings().cspStyleNonce ?? pageNonce();
    if (nonce) {
      style.setAttribute("nonce", nonce);
    }
    style.textContent = css;
    document.head.append(style);
  };
  signal.addEventListener("abort", () => {
    for (const style of document.querySelectorAll("style.at-flicker-control")) {
      style.remove();
    }
  });
  return {
    hide(selectors: (string | undefined)[]) {
      const css = settings().defaultContentHiddenStyle;
      for (const selector of selectors.filter(isFilled)) {
        add(idOf(selector), `${selector} {${css}}`);
      }
    },
    /** Hide the page until the first answer arrives. */
    hidePage() {
      const { bodyHiddenStyle, bodyHidingEnabled } = settings();
      if (bodyHidingEnabled) {
        add(pageStyle, bodyHiddenStyle);
      }
    },
    /** Hide what any view could change until the first view appears. */
    hideViews(selectors: (string | undefined)[]) {
      const known = selectors.filter(isFilled);
      if (known.length > 0) {
        const css = settings().defaultContentHiddenStyle;
        add(viewsStyle, `${known.join(", ")} {${css}}`);
      }
    },
    show(selector: string | undefined) {
      if (isFilled(selector)) {
        remove(idOf(selector));
      }
    },
    showPage() {
      if (settings().bodyHidingEnabled) {
        remove(pageStyle);
      }
    },
    showViews: () => remove(viewsStyle),
  };
};
export type Hiding = ReturnType<typeof createHiding>;
