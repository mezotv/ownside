import { memberOf } from "@ownside/core/forms";

import { navigationWords, stepperWords } from "./config.js";
import {
  editability,
  hasPointer,
  isEditable,
  isElement,
  isReadable,
  isTextControl,
  matchesAny,
  ownText,
  pathOf,
  tagOf,
  withoutSplitCards,
} from "./elements.js";
import type { Config, RageclickOptions } from "./options.js";
import { isSafeText } from "./sensitive-text.js";

const ignoredSelectors = [".ph-no-rageclick", ".ph-no-capture"];
const controls = new Set([
  "a",
  "button",
  "input",
  "label",
  "select",
  "textarea",
]);
const controlRoles = new Set(["button", "link", "menuitem", "option", "tab"]);
const typedInputs = new Set([
  "",
  "email",
  "number",
  "password",
  "search",
  "tel",
  "text",
  "url",
]);
const maxWords = stepperWords.length + 10;
/** A label forwards its click to its field within this time. */
const forwardDelay = 50;

interface Click {
  time: number;
  x: number;
  y: number;
}

/** Recognize several quick clicks on the same spot. */
export class RageClicks {
  readonly #options: Config["rageclick"];
  #clicks: Click[] = [];
  #target: EventTarget | null = null;
  #time = 0;

  constructor(options: Config["rageclick"]) {
    this.#options = options;
  }
  /** Whether the click completes a series. */
  add({ time, x, y }: Click, target: EventTarget | null) {
    if (this.#options === false) {
      return false;
    }
    const options: RageclickOptions =
      this.#options === true ? {} : this.#options;
    const label = isElement(this.#target)
      ? this.#target.closest("label")
      : undefined;
    const forwarded =
      label?.control &&
      label.control === target &&
      time - this.#time < forwardDelay;
    this.#target = target;
    this.#time = time;
    if (forwarded) {
      return false;
    }
    const last = this.#clicks.at(-1);
    const near =
      last &&
      Math.abs(x - last.x) + Math.abs(y - last.y) <
        (options.threshold_px || 30) &&
      time - last.time < (options.timeout_ms || 1000);
    if (!near) {
      this.#clicks = [{ time, x, y }];
      return false;
    }
    this.#clicks.push({ time, x, y });
    return this.#clicks.length === (options.click_count || 3);
  }
}

const allowsTyping = (element: Element) =>
  isTextControl(element) || editability(element) === true;
const visibleText = (element: Element) => {
  let text = "";
  let label = "";
  const visit = (current: Element) => {
    if (!isReadable(current) || allowsTyping(current)) {
      return;
    }
    text += ` ${ownText(current, allowsTyping)}`;
    label ||= current.getAttribute("aria-label") ?? "";
    for (const child of memberOf(current, "children")) {
      visit(child);
    }
  };
  visit(element);
  const joined = text.replaceAll(/\s+/gu, " ");
  const safe =
    withoutSplitCards(element, joined).trim() ||
    joined
      .replaceAll(/\d[\d\s-]*/gu, " ")
      .replaceAll(/\s+/gu, " ")
      .trim();
  const shown = (isSafeText(safe) ? safe : "").toLowerCase();
  const own = element.getAttribute("aria-label");
  return {
    label: (own || (shown ? "" : label)).trim().toLowerCase(),
    text: shown,
  };
};
const isControl = (element: Element) =>
  controls.has(tagOf(element)) ||
  controlRoles.has(element.getAttribute("role")?.toLowerCase() ?? "");

/** Read the label of the control that the visitor clicked. */
const controlText = (target: Element, path: readonly Element[]) => {
  const control = path.find(isControl);
  if (control) {
    return visibleText(control);
  }
  for (const element of path) {
    if (!hasPointer(element)) {
      break;
    }
    const found = visibleText(element);
    if (found.text || found.label) {
      return found;
    }
  }
  return visibleText(target);
};
const contains = (text: string, word: string) => {
  if (!/[a-z\d]/iu.test(word)) {
    return text === word;
  }
  return stepperWords.includes(word)
    ? new RegExp(`\\b${word}\\b`, "u").test(text)
    : text.includes(word);
};
const wordsOf = (ignored: RageclickOptions["content_ignorelist"]) => {
  if (ignored === true) {
    return navigationWords;
  }
  if (!ignored) {
    return [];
  }
  if (ignored.length > maxWords) {
    console.error(
      "[PostHog]",
      `content_ignorelist holds at most ${maxWords} items. Use css_selector_ignorelist instead.`
    );
    return [];
  }
  return ignored.map((word) => word.toLowerCase());
};
const selectsText = (element: Element) => {
  if (tagOf(element) === "textarea") {
    return true;
  }
  return element instanceof HTMLInputElement
    ? typedInputs.has(element.getAttribute("type")?.toLowerCase() ?? "")
    : isEditable(element, true);
};

/** Leave out controls that visitors click repeatedly on purpose. */
export const mayReportRage = (
  target: EventTarget | null,
  options: Config["rageclick"]
) => {
  if (options === false || !isElement(target) || tagOf(target) === "html") {
    return false;
  }
  const given: RageclickOptions = options === true ? {} : options;
  if (given.ignore_text_selection && selectsText(target)) {
    return false;
  }
  const { complete, path } = pathOf(target);
  if (
    !complete ||
    matchesAny(path, given.css_selector_ignorelist ?? ignoredSelectors)
  ) {
    return false;
  }
  const words = wordsOf(given.content_ignorelist);
  if (words.length === 0) {
    return true;
  }
  const { label, text } = controlText(target, path);
  return !words.some((word) => contains(text, word) || contains(label, word));
};
