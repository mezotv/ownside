import { memberOf } from "@ownside/core/forms";
import { fieldsOf, isPresent, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  boxOf,
  ownerOf,
  parentElementOf,
  parentNodeOf,
  rootOf,
  tagOf,
} from "./elements.js";

export interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}
export interface Position {
  /** In the page, or in the window for a fixed element. */
  box: Box;
  element: Element;
  fixed: boolean;
  frame: Element | null;
  layer: string;
  padding: { left: number; top: number };
  view: { height: number; width: number };
  visibleBox: Box;
}
export type Located = Position | { problem: string };

const ownTags = [
  "appcues-container",
  "appcues-layer",
  "appcues-checklists",
  "appcues-debugger",
  "appcues-test-banner",
];
export const isOwn = (candidate: Element) => {
  for (
    let item: Element | null = candidate;
    item;
    item = parentElementOf(item)
  ) {
    const name = tagOf(item);
    if (ownTags.some((tag) => name.includes(tag))) {
      return true;
    }
  }
  return false;
};

const within = (candidate: Element, selector: string): Element[] => {
  if (candidate.shadowRoot) {
    return [...candidate.shadowRoot.querySelectorAll(selector)];
  }
  // Elements of other frames are not instances of this window's classes.
  if (!("contentDocument" in candidate)) {
    return [];
  }
  // SAFETY: Of the elements, only frames have a document of their own.
  const { contentDocument } = candidate as HTMLIFrameElement;
  return [...(contentDocument?.querySelectorAll(selector) ?? [])];
};
export const hostOf = (root: Node | null | undefined): Element | null =>
  // SAFETY: Only a shadow root has a host that is an element.
  root?.nodeType === 11 && "host" in root ? (root as ShadowRoot).host : null;
/** Selectors reach into shadow roots and frames with `|shadow-root|` and `|iframe|`. */
export const queryDeep = (
  selector: string,
  root: ParentNode = document
): Element[] => {
  const [first = "", ...rest] = selector.split(/\|(?:shadow-root|iframe)\|/u);
  let found = [...root.querySelectorAll(first)];
  for (const part of rest) {
    found = found.flatMap((item) => within(item, part));
  }
  return found;
};

const plain = (text: string) =>
  text
    .replaceAll(/\r\n|\r|\n/gu, " ")
    .toLowerCase()
    .trim();
const textIn = (candidate: Element) => {
  // SAFETY: SVG elements have no rendered text; the check covers them.
  const innerText = memberOf(candidate as HTMLElement, "innerText");
  return innerText === undefined ? undefined : plain(innerText);
};

/** Elements without drawn text, such as pictures, never have the wanted text. */
export const hasText = (candidate: Element, wanted: Value) => {
  const actual = textIn(candidate);
  return actual !== undefined && (!wanted || actual === plain(String(wanted)));
};

type Match = Element | { problem: string };
const findOne = (target: Value, root: ParentNode): Match => {
  const settings = fieldsOf(target);
  const selector = isText(target) ? target : settings.selector;
  if (!isText(selector) || selector === "") {
    return { problem: "Missing selector." };
  }
  const wanted = settings.text_filter || settings.textFilter;
  const order = settings.order_filter;
  let found: Element[] = [];
  try {
    found = queryDeep(selector, root);
  } catch {
    // The account wrote a selector that the browser does not know.
  }
  if (wanted) {
    found = found.filter((item) => textIn(item) === plain(String(wanted)));
  }
  if (isPresent(order) && Number(order) >= 0) {
    const chosen = found[Number(order)];
    found = chosen ? [chosen] : [];
  }
  const own = found.filter((item) => !isOwn(item));
  const [match] = own;
  if (match && own.length === 1) {
    return match;
  }
  if (own.length > 1) {
    return {
      problem: `Found ${own.length} elements for selector ${selector}.`,
    };
  }
  const details = [
    wanted ? ` with text filter "${String(wanted)}"` : "",
    isPresent(order) ? ` with order value ${String(order)}` : "",
  ].filter(Boolean);
  return {
    problem: `Could not find element for selector "${selector}"${details.join(" and")}.`,
  };
};

/** Find the one element for a selector, or for the first of several that works. */
export const findTarget = (
  target: Value,
  root: ParentNode = document
): Match => {
  const choices = Array.isArray(target) ? target : [target];
  if (choices.length === 0) {
    return { problem: "Missing selector." };
  }
  const results = choices.map((choice) => findOne(choice, root));
  const match = results.find((result) => !("problem" in result));
  const [first] = results;
  return (
    match ??
    (results.length === 1 && first
      ? first
      : { problem: "Could not find an element for list of selectors." })
  );
};
/** The selector of a hotspot, then its alternatives. */
export const selectorsOf = (data: Fields): Value[] => {
  const settings = fieldsOf(data.selector_settings);
  return [
    Object.keys(settings).length > 0 ? settings : data.selector,
    ...listOf(data.backup_selectors),
  ];
};

const frameOf = (element: Element) => {
  const { defaultView } = ownerOf(element);
  return defaultView && defaultView !== window
    ? defaultView.frameElement
    : null;
};
/** The parent as it is drawn: through slots, shadow roots and frames. */
export const parentOf = (element: Element): Element | null => {
  const slotHost = hostOf(memberOf(element, "assignedSlot")?.getRootNode());
  if (slotHost) {
    return slotHost;
  }
  return (
    parentElementOf(element) ??
    hostOf(parentNodeOf(element)) ??
    frameOf(element)
  );
};

const hasSize = (element: Element) => {
  const { height, width } = boxOf(element);
  return height > 0 && width > 0;
};
const viewOf = (element: Element) => ownerOf(element).defaultView ?? window;
const isPlaced = (position: string) =>
  ["absolute", "fixed", "relative", "sticky"].includes(position);
export const canScroll = (element: Element) => {
  const { overflowY } = viewOf(element).getComputedStyle(element);
  return (
    !["clip", "visible"].includes(overflowY) &&
    element.scrollHeight > element.clientHeight
  );
};

interface Surroundings {
  absolute: boolean;
  clipped: boolean;
  fixed: boolean;
  layer: string;
  opacity: number;
}
const survey = (element: Element): Surroundings => {
  const result: Surroundings = {
    absolute: false,
    clipped: false,
    fixed: false,
    layer: "",
    opacity: 1,
  };
  let item: Element | null = element;
  while (item && item !== document.body && item !== document.documentElement) {
    const style = viewOf(item).getComputedStyle(item);
    const parent: Element | null = frameOf(item) ?? parentElementOf(item);
    const inFlex = Boolean(
      parent && viewOf(parent).getComputedStyle(parent).display.includes("flex")
    );
    result.fixed ||= ["fixed", "sticky"].includes(style.position);
    result.absolute ||= style.position === "absolute";
    result.opacity *= Number(style.opacity);
    result.clipped ||=
      !hasSize(item) &&
      style.display !== "contents" &&
      style.overflow === "hidden" &&
      !result.fixed &&
      !result.absolute;
    const layered = style.zIndex !== "" && style.zIndex !== "auto";
    if (layered && (isPlaced(style.position) || inFlex)) {
      result.layer = style.zIndex;
    }
    item = parent;
  }
  if (/^\d+$/u.test(result.layer)) {
    result.layer = String(Number(result.layer) + 1);
  }
  return result;
};
const scrollsInside = (element: Element) => {
  let item = parentOf(element);
  while (item && item !== document.body && item !== document.documentElement) {
    if (canScroll(item)) {
      return true;
    }
    item = parentOf(item);
  }
  return false;
};
const moveBy = (box: Box, x: number, y: number): Box => ({
  bottom: box.bottom + y,
  left: box.left + x,
  right: box.right + x,
  top: box.top + y,
});
const pageBox = (element: Element, box: Box) => {
  const { body, documentElement } = ownerOf(element);
  const view = viewOf(element);
  const x = view.scrollX - documentElement.clientLeft;
  const y = view.scrollY - documentElement.clientTop;
  const moved = moveBy(box, x, y);
  if (!isPlaced(view.getComputedStyle(body).position)) {
    return moved;
  }
  const own = body.getBoundingClientRect();
  return moveBy(moved, -own.left - x, -own.top - y);
};

const isOffPage = (element: Element, box: Box) =>
  (box.right < 0 || box.bottom < 0) && !scrollsInside(element);
/** Find a target and say where it is, or why content cannot point at it. */
export const locate = (target: Value, root: ParentNode = document): Located => {
  const found = findTarget(target, root);
  if ("problem" in found) {
    return found;
  }
  const { bottom, left, right, top } = boxOf(found);
  const visibleBox = { bottom, left, right, top };
  const frame = frameOf(found);
  const around = survey(found);
  const box = around.fixed || frame ? visibleBox : pageBox(found, visibleBox);
  const { visibility } = viewOf(found).getComputedStyle(found);
  if (
    !hasSize(found) ||
    visibility === "hidden" ||
    around.opacity === 0 ||
    around.clipped ||
    isOffPage(found, box)
  ) {
    return { problem: "Targeted element is present but not visible." };
  }
  const outer = frame?.getBoundingClientRect();
  const { clientHeight, clientWidth } = ownerOf(found).documentElement;
  return {
    box,
    element: found,
    fixed: around.fixed,
    frame,
    layer: around.layer,
    padding: { left: outer?.left ?? 0, top: outer?.top ?? 0 },
    view: { height: clientHeight, width: clientWidth },
    visibleBox,
  };
};

const topmost = (element: Element, x: number, y: number) => {
  const root = rootOf(element);
  // SAFETY: Documents and shadow roots are the only nodes with this method.
  const holder =
    "elementsFromPoint" in root
      ? (root as Document | ShadowRoot)
      : ownerOf(element);
  const hit = holder.elementsFromPoint(x, y).find((item) => !isOwn(item));
  return hit !== undefined && element.contains(hit);
};
const inside = (share: number, size: number) =>
  Math.min(Math.max(1, share * size), size - 1);
/** Tell whether something else covers the point that a beacon marks. */
export const isUncovered = (
  element: Element,
  xShare: number,
  yShare: number
) => {
  const { height, left, top, width } = boxOf(element);
  const x = inside(xShare, width);
  const y = inside(yShare, height);
  if (topmost(element, left + x, top + y)) {
    return true;
  }
  // The corner of a round button is not part of it. Try its edge instead.
  const [across, down] = [width / 2 - 0.5, height / 2 - 0.5];
  const [dx, dy] = [x - width / 2, y - height / 2];
  const distance = Math.hypot(dx / across, dy / down);
  if (across <= 0 || down <= 0 || distance <= 1) {
    return false;
  }
  return topmost(
    element,
    left + width / 2 + dx / distance,
    top + height / 2 + dy / distance
  );
};

/** Scroll the page, and every scrolling box around the element, until it is centred. */
export const scrollToTarget = (element: Element, share = 0.5) => {
  if (frameOf(element)) {
    element.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const page = document.scrollingElement ?? document.documentElement;
  const boxes: Element[] = [];
  let item = parentOf(element);
  let fixed = getComputedStyle(element).position === "fixed";
  while (!fixed && item && item !== document.body) {
    if (item !== document.documentElement && canScroll(item)) {
      boxes.push(item);
    }
    fixed = getComputedStyle(item).position === "fixed";
    item = parentOf(item);
  }
  if (!fixed && page.scrollHeight > page.clientHeight) {
    boxes.push(page);
  }
  const { bottom, height } = boxOf(element);
  let offset = 0;
  for (const box of boxes) {
    const { scrollHeight, scrollTop } = box;
    // Appcues takes the shorter of the page and its body for the window.
    const clientHeight =
      box === page
        ? Math.min(
            document.documentElement.clientHeight || Infinity,
            document.body.clientHeight || Infinity
          )
        : box.clientHeight;
    const edge = box === page ? clientHeight : boxOf(box).bottom;
    const point = Math.ceil(
      clientHeight + scrollTop + bottom + offset - edge - share * height
    );
    if (point > scrollTop && point < scrollTop + clientHeight) {
      continue;
    }
    const top = Math.max(
      0,
      Math.min(point - clientHeight / 2, scrollHeight - clientHeight)
    );
    offset += scrollTop - top;
    box.scroll({ behavior: "smooth", top });
  }
};
