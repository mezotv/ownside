import { leadingNumber } from "./lengths.js";

/** Fit the content of a step into its width. */
const numberOf = (text: string | undefined) => leadingNumber(text ?? "") || 0;
const select = (root: ParentNode, selector: string) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const texts = [
  '[class*="_pendo-text-"]:not([class*="_pendo-resource-center-"])',
  '[data-pendo-display-flex] > [class*="_pendo-button-"]',
  "._pendo-multi-choice-poll-select",
].join(",");
const roomFor = (element: HTMLElement) => {
  const row = element.closest("._pendo-row");
  if (!row) {
    return;
  }
  const outer = window.getComputedStyle(row);
  const own = window.getComputedStyle(element);
  return (
    numberOf(outer.width) -
    numberOf(outer.paddingLeft) -
    numberOf(outer.paddingRight) -
    numberOf(own.marginLeft) -
    numberOf(own.marginRight)
  );
};
const limit = (elements: HTMLElement[]) => {
  for (const element of elements) {
    element.style.maxWidth = "none";
  }
  const sizes = elements.map((element) => ({
    element,
    room: roomFor(element),
    width: numberOf(window.getComputedStyle(element).width),
  }));
  for (const { element, room, width } of sizes) {
    if (room !== undefined && width >= room) {
      element.style.maxWidth = `${room}px`;
    }
  }
};
/** The width that the builder chose, before anything here changed it. */
const baseWidth = (element: HTMLElement, name: string) => {
  const known = element.getAttribute(name);
  if (known !== null) {
    return known;
  }
  element.setAttribute(name, element.style.width);
  return element.style.width;
};
const scale = (element: HTMLElement, base: string, room: number) => {
  if (!base.includes("%")) {
    return;
  }
  const wanted = (room * numberOf(base)) / 100;
  const current = numberOf(window.getComputedStyle(element).width);
  if (element.style.width.includes("%") || current < wanted) {
    element.style.width = `${Math.max(0, wanted)}px`;
  }
};
export const fitContent = (container: HTMLElement) => {
  if (Object.hasOwn(container.dataset, "pendoMobileLayout")) {
    return;
  }
  limit(select(container, texts));
  for (const input of select(container, "._pendo-open-text-poll-input")) {
    const base = baseWidth(
      input,
      "data-_pendo-open-text-poll-resize-base-width"
    );
    const room = roomFor(input);
    if (room !== undefined) {
      scale(input, base, room);
      if (!base.includes("%") && numberOf(base) < room) {
        input.style.width = `${numberOf(base)}px`;
      }
      limit([input]);
    }
  }
  for (const media of select(container, "._pendo-video,._pendo-image")) {
    const base = baseWidth(media, "data-_pendo-media-resize-base-width");
    const isImage = media.classList.contains("_pendo-image");
    const isFixed =
      isImage &&
      ((base.includes("%") && numberOf(base) > 100) ||
        !Object.hasOwn(media.dataset, "pendoAccessibleElement"));
    if (isFixed) {
      media.style.width = window.getComputedStyle(media).width;
    } else {
      if (isImage) {
        media.style.height = "auto";
      }
      const room = roomFor(media);
      if (room !== undefined) {
        scale(media, base, room);
        limit([media]);
      }
    }
  }
};
const vertical = new Map([
  ["bottom", "flex-end"],
  ["center", "center"],
]);
const cellClass = "pendo-mock-flexbox-element";
const lineClass = "pendo-mock-flexbox-row";
/** The parts of a row that stand side by side. */
const parts = [
  "._pendo-button",
  ".pendo-block-wrapper",
  "._pendo-multi-choice-poll-select-border",
  "._pendo-text-subTitle",
  "._pendo-text-paragraph",
  "._pendo-text-title",
  "._pendo-text-custom",
  "._pendo-close-guide",
  ":scope > ._pendo-simple-text",
  "div._pendo-resource-center-module-list-item-text-container",
  "._pendo-resource-center-right-caret",
  '[id^="pendo-onboarding-guide-progress-circle"]',
  '[id^="pendo-task-list-progress-circle"]',
  '[id^="pendo-a11y-list-item-button-block"]',
  "._pendo-resource-center-onboarding-module-listed-guide-link",
  "._pendo-home-view-bubble",
].join(",");
const isEmpty = (element: HTMLElement) =>
  element.offsetWidth === 0 || element.offsetHeight === 0;
/**
 * Give every part of a row an element of its own, which rules of a page or an account
 * can refer to. Returns the element that holds the parts.
 */
const wrapParts = (row: HTMLElement) => {
  const found = select(row, parts);
  if (found.length === 0) {
    return row;
  }
  if (found.length === 1 && found[0]?.id.startsWith("pendo-text")) {
    return;
  }
  const known = row.querySelector<HTMLElement>(`:scope > .${lineClass}`);
  const line = known ?? document.createElement("div");
  line.className = lineClass;
  Object.assign(line.style, { minHeight: "20px", position: "relative" });
  for (const part of found) {
    const isWrapped = part.parentElement?.classList.contains(cellClass);
    if (!isWrapped && !isEmpty(part)) {
      const cell = document.createElement("div");
      cell.className = cellClass;
      Object.assign(cell.style, { flex: "0 0 auto", maxWidth: "100%" });
      cell.append(part);
      line.append(cell);
    }
  }
  if (!known) {
    row.append(line);
  }
  return line;
};
/** Lay out the rows of a step and keep the aspect ratio of its frames. */
export const layOutRows = (container: HTMLElement, isNative: boolean) => {
  for (const frame of select(container, "[data-aspect-ratio]")) {
    const [first = "", second] = (frame.dataset.aspectRatio ?? "").split(":");
    const ratio = second ? numberOf(first) / numberOf(second) : numberOf(first);
    if (ratio) {
      frame.style.height = `${frame.offsetWidth / ratio}px`;
    }
  }
  for (const row of select(container, "[data-pendo-display-flex]")) {
    const line = isNative ? row : wrapParts(row);
    if (line) {
      const { style } = line;
      style.display = "flex";
      style.flexWrap = "wrap";
      style.justifyContent = row.dataset.pendoJustifyContent ?? "";
      style.alignItems =
        vertical.get(row.dataset.rowVerticalAlignment ?? "") ?? "flex-start";
    }
    // The text next to a progress circle takes the rest of the row.
    const circle = row.querySelector<HTMLElement>(
      '[class*="module-guide-complete-circle-container"],[class*="pendo-task-list-progress-circle"]'
    );
    const text = row.querySelector<HTMLElement>(
      "._pendo-simple-text"
    )?.parentElement;
    if (circle && text && text !== row) {
      const around = window.getComputedStyle(circle);
      const own = window.getComputedStyle(text);
      const padding =
        own.boxSizing === "border-box"
          ? 0
          : numberOf(own.paddingLeft) + numberOf(own.paddingRight);
      const width =
        numberOf(window.getComputedStyle(row).width) -
        numberOf(around.width) -
        numberOf(around.marginLeft) -
        numberOf(around.marginRight) -
        padding;
      text.style.width = `${width}px`;
      text.style.maxWidth = `${width}px`;
    }
  }
};
/** Give the rest of the height of a step to the elements that ask for it. */
export const growRows = (base: HTMLElement) => {
  for (const element of select(base, '[data-pendo-grow-height="true"]')) {
    const { parentElement: parent } = element;
    if (parent) {
      const outer =
        parent.closest<HTMLElement>('[data-pendo-grow-height="true"]') ?? base;
      let used = 0;
      for (const sibling of parent.children) {
        if (sibling !== element && sibling instanceof HTMLElement) {
          const { marginBottom, marginTop } = window.getComputedStyle(sibling);
          used +=
            sibling.offsetHeight + numberOf(marginTop) + numberOf(marginBottom);
        }
      }
      const around = window.getComputedStyle(outer);
      const own = window.getComputedStyle(element);
      const extra =
        own.boxSizing === "border-box"
          ? 0
          : numberOf(own.paddingTop) +
            numberOf(own.paddingBottom) +
            numberOf(own.borderTopWidth) +
            numberOf(own.borderBottomWidth);
      const height =
        outer.offsetHeight -
        numberOf(around.paddingTop) -
        numberOf(around.paddingBottom) -
        numberOf(around.borderTopWidth) -
        numberOf(around.borderBottomWidth) -
        numberOf(own.marginTop) -
        numberOf(own.marginBottom) -
        used;
      if (height > 0) {
        element.style.height = `${Math.max(height - extra, 0)}px`;
      }
    }
  }
};
