import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import type { Config } from "./config.js";
import { addNamedRules, setStyles } from "./guide-styles.js";
import { leadingInteger } from "./lengths.js";
import { findOne } from "./selectors.js";
import { areaOf } from "./visibility.js";

const usualHeight = 26;
const usualWidth = 28;
const stashed = "data-pendo-stashed-aria-label";
const rulesId = "pendo-resource-center-bubble-animation";
const bubbleClass = "pendo-resource-center-badge-notification-bubble";
const mirrored = new Map([
  ["top-left", "top-right"],
  ["top-right", "top-left"],
  ["bottom-left", "bottom-right"],
  ["bottom-right", "bottom-left"],
]);
const pixels = (look: Fields, name: string) => {
  const size = leadingInteger(String(look[name]));
  return size > 0 ? size : undefined;
};
const colorParts = (color: string) =>
  /^#?(?<red>[\da-f]{2})(?<green>[\da-f]{2})(?<blue>[\da-f]{2})$/iu
    .exec(color)
    ?.slice(1)
    .map((part) => Number.parseInt(part, 16));
const pulse = (color: string) =>
  `@keyframes pulse {0% {opacity: 1; transform: scale(1);} 100% {opacity: 0; transform: scale(1.6)}} .${bubbleClass}::before {content: ""; position: absolute; top: 0; left: 0; width: 100%; height: 100%; background-color: ${color}; border-radius: 100%; z-index: -1; animation: pulse 2s infinite; will-change: transform;}`;
const besideBadge = (badge: HTMLElement, look: Fields, isMirrored: boolean) => {
  const width = leadingInteger(getComputedStyle(badge).width) || 56;
  const half = width / 2;
  const reach = half / Math.SQRT2;
  const extra = {
    left: Math.round(((pixels(look, "width") ?? usualWidth) - usualWidth) / 2),
    top: Math.round(
      ((pixels(look, "height") ?? usualHeight) - usualHeight) / 2
    ),
  };
  const top = Math.round(half - reach) - 10 - extra.top;
  const left = Math.round(half - reach) - 20 - extra.left;
  const across = Math.round(2 * reach);
  const asked = textOf(look.position) ?? "top-left";
  const place = isMirrored ? (mirrored.get(asked) ?? asked) : asked;
  return {
    left: `${left + (place.endsWith("right") ? across + 10 : 0)}px`,
    "margin-left": "0px",
    "margin-top": "0px",
    padding: pixels(look, "width") ? "0px" : "0px 10px",
    top: `${top + (place.startsWith("bottom") ? across : 0)}px`,
  };
};
const besideTarget = (target: Element, look: Fields) => {
  const area = areaOf(target);
  const width = pixels(look, "width") ?? usualWidth;
  const extra = {
    left: Math.round((width - usualWidth) / 2),
    top: Math.round(
      ((pixels(look, "height") ?? usualHeight) - usualHeight) / 2
    ),
  };
  const own = target.getBoundingClientRect();
  return {
    left: `${-Math.min(area.left, 14 + extra.left)}px`,
    position: "absolute",
    top: `${-Math.min(area.top, 14 + extra.top)}px`,
    width: `${Math.min(width, own.width || width)}px`,
  };
};
/** Show on a badge, or on the element that opens a resource center, how much is new. */
export const createNotificationBubble = (config: Config) => {
  let bubble: HTMLElement | undefined;
  let count: HTMLElement | undefined;
  let removeRules: (() => void) | undefined;
  let labelled: Element | undefined;
  const remove = () => {
    bubble?.remove();
    removeRules?.();
    bubble = undefined;
    count = undefined;
    removeRules = undefined;
    const label = labelled?.getAttribute(stashed);
    if (labelled && label) {
      labelled.setAttribute("aria-label", label);
    }
    labelled = undefined;
  };
  return {
    isShown: () => bubble?.isConnected === true,
    remove,
    show(
      host: HTMLElement,
      look: Fields,
      total: number,
      { isBadge, isMirrored }: { isBadge: boolean; isMirrored: boolean }
    ) {
      const label = host.getAttribute(
        `data-pendo-aria-label-alert-${total === 1 ? "singular" : "plural"}`
      );
      if (isBadge && label) {
        if (!host.hasAttribute(stashed)) {
          host.setAttribute(stashed, host.getAttribute("aria-label") ?? "");
        }
        host.setAttribute(
          "aria-label",
          label.replace("{UNSEEN_COUNT}", String(total))
        );
        labelled = host;
      }
      if (!bubble?.isConnected) {
        remove();
        bubble = document.createElement("div");
        bubble.className = bubbleClass;
        count = document.createElement("div");
        count.className = "pendo-notification-bubble-unread-count";
        bubble.append(count);
        host.append(bubble);
        const [red, green, blue] =
          colorParts(String(look["background-color"])) ?? [];
        if (red !== undefined) {
          removeRules = addNamedRules(
            rulesId,
            pulse(`rgb(${red}, ${green}, ${blue})`),
            config
          );
        }
      }
      const height = pixels(look, "height") ?? usualHeight;
      const width = pixels(look, "width");
      const size = pixels(look, "font-size");
      setStyles(bubble, {
        "background-color": look["background-color"],
        "border-radius": `${Math.max(20, Math.ceil(height / 2))}px`,
        "box-sizing": "content-box",
        height: `${height}px`,
        "line-height": "0px",
        position: "absolute",
        ...(width && { "min-width": `${width}px`, padding: "0px" }),
        ...(isBadge
          ? besideBadge(host, look, isMirrored)
          : besideTarget(host, look)),
      });
      if (count) {
        count.textContent = String(total);
        setStyles(count, {
          color: look.color,
          "font-family": look["font-family"],
          "font-weight": look["font-weight"],
          height: "100%",
          position: "relative",
          top: "50%",
          ...(width && { "text-align": "center" }),
          ...(size && { "font-size": `${size}px` }),
          ...(!isBadge && {
            "font-size": `${size ?? 16}px`,
            position: "absolute",
            right: "0px",
            "text-align": "center",
            width: `${width ?? usualWidth}px`,
          }),
        });
      }
    },
  };
};
/** The element that a selector names, when a bubble can hang on it. */
export const bubbleHost = (selector: string | undefined) => {
  const found = findOne(selector);
  return found instanceof HTMLElement ? found : undefined;
};
