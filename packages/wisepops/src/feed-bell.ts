import { isPresent } from "@ownside/core/values";
import { accountMarkup } from "@ownside/widget/markup";
import type { Scope } from "@ownside/widget/scope";

import { isNarrow } from "./page.js";
import type { FeedSettings } from "./site.js";

const floatingId = "wisp_floating";
const margin = 20;
export const bellLabel = "Notifications";

/** Read a setting that can have another value on narrow screens. */
export const forScreen = <Item>(
  usual: Item | null | undefined,
  mobile: Item | null | undefined,
  fallback: Item
): Item => (isNarrow() ? mobile : undefined) ?? usual ?? fallback;

/** Whether the page has a place for the feed. */
export const hasBell = (settings: FeedSettings | undefined) =>
  document.querySelector(".wisp") !== null ||
  (settings?.bell_enabled === true &&
    forScreen(settings.widget_type, settings.widget_type_mobile, "custom") ===
      "floating");

const bellPath =
  "M8 0a5.500 5.500 0 0 0-5.500 5.500v3.200L.7 11.600A.9.9 0 0 0 1.500 13h13a.9.9 0 0 0 .8-1.400l-1.800-2.900V5.500A5.500 5.500 0 0 0 8 0zM6 14a2 2 0 0 0 4 0z";
const crossPath =
  "M1.400 0 7 5.600 12.600 0 14 1.400 8.400 7 14 12.600 12.600 14 7 8.400 1.400 14 0 12.600 5.600 7 0 1.400z";
const drawing = (outline: string, size: number, color: string) => {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const path = document.createElementNS(namespace, "path");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", color);
  path.setAttribute("d", outline);
  svg.append(path);
  return svg;
};
const box = (className: string, ...children: Node[]) => {
  const node = document.createElement("div");
  node.className = className;
  node.setAttribute("aria-hidden", "true");
  node.append(...children);
  return node;
};
const pictureOf = (address: string, color: string) => {
  if (!/\.svg(?:[?#]|$)/iu.test(address)) {
    const image = document.createElement("img");
    image.src = address;
    image.alt = "";
    return image;
  }
  const mask = document.createElement("div");
  mask.className = "wisepops-floating-bell";
  mask.style.maskImage = `url("${CSS.escape(address)}")`;
  mask.style.backgroundColor = color;
  mask.append(accountMarkup("&nbsp;"));
  return mask;
};
/** Draw the round bell in a corner of the window. */
const createFloatingBell = (scope: Scope, settings: FeedSettings) => {
  document.querySelector(`#${floatingId}`)?.remove();
  const color = settings.widget_icon_color ?? "#FFFFFF";
  const across = settings.widget_horizontal_offset ?? 0;
  const up = settings.widget_vertical_offset ?? 0;
  const gap = across ? 0 : margin;
  const position = forScreen(
    settings.widget_position,
    settings.widget_position_mobile,
    "bottom_right"
  );
  const bell = document.createElement("div");
  bell.id = floatingId;
  bell.className = "wisp wisp_ready wisp_floating";
  bell.tabIndex = 0;
  bell.setAttribute("role", "button");
  bell.setAttribute("aria-label", settings.widget_image_alt || bellLabel);
  bell.setAttribute("aria-expanded", "false");
  bell.style.backgroundColor = settings.widget_color ?? "#000000";
  bell.style.bottom = `${gap + up}px`;
  if (position === "bottom_right") {
    bell.style.right = `${gap + across}px`;
  } else if (position === "bottom_left") {
    bell.style.left = `${gap + across}px`;
  }
  const icon = settings.widget_image
    ? box("wisp_icon wisp_icon_image", pictureOf(settings.widget_image, color))
    : box("wisp_icon", drawing(bellPath, 16, color));
  bell.append(icon, box("wisp_close", drawing(crossPath, 14, color)));
  document.body.append(bell);
  scope.add(() => bell.remove());
  return bell;
};
/** Make an element of the page work as a button. */
const prepare = (scope: Scope, node: HTMLElement) => {
  const defaults = {
    "aria-label": bellLabel,
    role: "button",
    tabindex: "0",
  };
  node.classList.add("wisp_ready");
  for (const [name, value] of Object.entries(defaults)) {
    if (!node.getAttribute(name)) {
      node.setAttribute(name, value);
    }
  }
  node.setAttribute("aria-expanded", "false");
  scope.add(() => {
    node.classList.remove("wisp_ready", "wisp--open");
    node.removeAttribute("aria-expanded");
  });
};
/** Find the bells of the page, and add the floating one where it is wanted. */
export const collectBells = (scope: Scope, settings: FeedSettings) => {
  const own = [...document.querySelectorAll<HTMLElement>(".wisp")];
  for (const node of own) {
    prepare(scope, node);
  }
  const type = forScreen(
    settings.widget_type,
    settings.widget_type_mobile,
    "manual"
  );
  const wantsFloating =
    type === "floating" && (settings.bell_enabled === true || !own.length);
  return [
    wantsFloating ? createFloatingBell(scope, settings) : undefined,
    ...own,
  ].filter(isPresent);
};
