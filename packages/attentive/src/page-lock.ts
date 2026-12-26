import { leadingNumber } from "./page-values.js";
import type { AttentiveSettings, AttentiveSiteRules } from "./settings.js";

const highest = "9223372036854775807";
const preventMove = (event: TouchEvent) => {
  event.preventDefault();
  event.stopPropagation();
};
const lockedStyles = {
  bottom: "0",
  left: "0",
  overflow: "hidden",
  position: "absolute",
  right: "0",
} as const;

/** Keep the page still behind a full-size creative and restore it afterwards. */
const createScrollLock = () => {
  let saved:
    | { offset: number; styles: [HTMLElement, string | null][] }
    | undefined;
  return {
    lock() {
      if (saved) {
        return;
      }
      const { body, documentElement: root } = document;
      const offset = window.scrollY;
      const below =
        Math.trunc(leadingNumber(getComputedStyle(body).height)) -
        (offset + (window.visualViewport?.height ?? window.innerHeight));
      if (below < 0) {
        window.scrollBy({ top: below });
      }
      saved = {
        offset,
        styles: [body, root].map((node) => [node, node.getAttribute("style")]),
      };
      Object.assign(body.style, lockedStyles, {
        height: "unset",
        top: `${-offset}px`,
      });
      Object.assign(root.style, lockedStyles, { top: "0" });
    },
    unlock() {
      if (!saved) {
        return;
      }
      for (const [node, style] of saved.styles) {
        if (style === null) {
          node.removeAttribute("style");
        } else {
          node.setAttribute("style", style);
        }
      }
      window.scrollTo(0, saved.offset);
      saved = undefined;
    },
  };
};

const order = (value: number | string | undefined) => String(value || highest);
export const initialOrder = (
  { CONDITIONAL_Z_INDEX_MAP: rule }: AttentiveSiteRules,
  { zi }: AttentiveSettings
) => (rule?.shouldApplyZIndex && rule.zIndex ? String(rule.zIndex) : order(zi));

/** Lock and release scrolling, following the account's own rules. */
export const createPageLock = (
  overlay: HTMLElement,
  rules: AttentiveSiteRules,
  settings: AttentiveSettings
) => {
  const scroll = createScrollLock();
  const setOrder = (value: number | string | undefined) =>
    overlay.style.setProperty("z-index", order(value), "important");
  const free = () => {
    document.body.removeEventListener("touchmove", preventMove);
    scroll.unlock();
  };
  return {
    free,
    lock() {
      if (rules.DISABLE_SCROLLING_CUSTOM_STYLING_NO_SCROLL_LOCK) {
        rules.DISABLE_SCROLLING_CUSTOM_STYLING_NO_SCROLL_LOCK();
      } else if (!rules.DISABLE_SCROLLING_NO_STYLING) {
        scroll.lock();
        setOrder(settings.zd);
        rules.DISABLE_SCROLLING_CUSTOM_STYLING_WITH_SCROLL_LOCK?.();
      }
      document.body.addEventListener("touchmove", preventMove, {
        passive: false,
      });
    },
    release() {
      if (rules.ENABLE_SCROLLING_CUSTOM_STYLING_NO_SCROLL_LOCK) {
        rules.ENABLE_SCROLLING_CUSTOM_STYLING_NO_SCROLL_LOCK();
      } else if (!rules.ENABLE_SCROLLING_NO_STYLING) {
        setOrder(settings.ze);
        rules.ENABLE_SCROLLING_CUSTOM_STYLING_WITH_SCROLL_LOCK?.();
      }
      free();
    },
  };
};

/** Hide everything but the creative from assistive technology while it is open. */
export const createPageShield = (overlay: HTMLElement) => {
  const before = new Map<Element, string | null>();
  const cover = () => {
    for (const node of document.body.children) {
      if (node !== overlay && !before.has(node)) {
        before.set(node, node.getAttribute("aria-hidden"));
        node.setAttribute("aria-hidden", "true");
      }
    }
  };
  const observer = new MutationObserver(cover);
  return {
    lower() {
      observer.disconnect();
      for (const [node, value] of before) {
        if (value === null) {
          node.removeAttribute("aria-hidden");
        } else {
          node.setAttribute("aria-hidden", value);
        }
      }
      before.clear();
    },
    raise() {
      cover();
      observer.observe(document.body, { childList: true });
    },
  };
};
