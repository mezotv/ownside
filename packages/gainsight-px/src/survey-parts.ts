import type { Fields, Value } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { contentOf, proxied } from "./content-markup.js";
import type { Engagement } from "./engagement.js";
import { canSnooze } from "./engagement.js";
import type { Settings } from "./settings.js";
import { createSnooze } from "./snooze.js";
import { keepFocusOn, onEnter } from "./tabbing.js";
import { isBlank } from "./text.js";

/** What a person chose or wrote in one question. */
export interface SurveyAnswer {
  choices?: string[];
  comment?: string;
  /** Null when the question does not ask for it. */
  contact?: boolean | null;
  labels?: Value[];
  selected?: Value;
}
/** One question, or a text between questions. */
export interface SurveyStep {
  readonly fields: Fields;
  readonly id: string;
  /** The type that PX gets in reports. */
  readonly type: string;
  draw: () => HTMLElement;
  /** The place in the order of the Tab key that comes after this step. */
  endTab?: () => number;
  focus: () => void;
  hide: () => void;
  isValid?: () => boolean;
  number?: () => number;
  read: () => SurveyAnswer;
  renumber?: (number: number) => void;
}
/** What steps need from the survey around them. */
export interface SurveyContext {
  /** The box that keeps the focus while people press its buttons. */
  box: () => HTMLElement;
  engagement: Engagement;
  onClose: () => void;
  onSnooze: (place: Fields) => void;
  settings: Settings;
  signal: () => AbortSignal;
}

export const box = (
  className?: string,
  children: (Node | undefined)[] = [],
  text = ""
) => {
  const element = document.createElement("div");
  if (className !== undefined) {
    element.className = className;
  }
  if (text) {
    element.append(text);
  }
  element.append(...children.filter((child) => child !== undefined));
  return element;
};
/** Draw HTML of the account inside a box. */
export const written = (
  html: Value,
  { settings }: SurveyContext,
  className?: string
) => {
  const content = contentOf(proxied(textOf(html) ?? "", settings), settings);
  return box(className, [content]);
};
export const show = (element: HTMLElement, isShown: boolean) => {
  element.style.display = isShown ? "inline-block" : "none";
};

/** Color a button from the fields that start with a name. */
export const paint = (
  { style }: HTMLElement,
  fields: Fields,
  name: string,
  radius = `${name}BorderRadius`
) => {
  style.color = String(fields[`${name}TextColor`]);
  style.backgroundColor = String(fields[`${name}BackgroundColor`]);
  style.borderWidth = `${String(fields[`${name}BorderWidth`])}px`;
  style.borderRadius = `${String(fields[radius])}px`;
  style.borderColor = String(fields[`${name}BorderColor`]);
};
/** Run a task when people press a button with the pointer or the Enter key. */
export const onPress = (
  element: HTMLElement | SVGElement,
  task: () => void,
  { box: area, signal }: SurveyContext
) => {
  const ended = signal();
  element.addEventListener("click", task, { signal: ended });
  onEnter(element, task, ended);
  keepFocusOn(element, ended, area());
};
export const labelOf = (text: Value, usual: string) =>
  isBlank(text) ? usual : String(text);

const consent = "It's okay to contact me about my feedback";
/** Ask whether the owner of the page may write to the person. */
export const createContact = (
  isShown: boolean,
  { content }: Engagement,
  tab?: number
) => {
  const text = textOf(content.contactMeMessage) || consent;
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("value", "false");
  input.setAttribute("aria-label", text);
  if (tab !== undefined) {
    input.tabIndex = tab;
  }
  const label = box("apt-contact-me-text", [], text);
  label.setAttribute("aria-hidden", "true");
  const wrapper = box("apt-contact-wrapper", [input, label]);
  if (!isShown) {
    wrapper.style.display = "none";
  }
  return { input, wrapper };
};

/** The number and the text above a question or a page. */
export const createTitle = (
  fields: Fields,
  content: HTMLElement,
  className: string,
  number: number
) => {
  const children: Node[] = [content];
  if (fields.showQuestionNumber) {
    const sequence = box("apt-question-sequence", [], `${number}.`);
    sequence.style.fontFamily = String(fields.numberFontFamily);
    sequence.style.fontSize = `${String(fields.numberSize)}px`;
    sequence.style.color = String(fields.numberColor);
    children.unshift(sequence);
  }
  return box(`${className} apt-survey-title-wrapper`, children);
};
export const writeNumber = (step: HTMLElement | undefined, number: number) => {
  const sequence = step?.querySelector(".apt-question-sequence");
  if (sequence) {
    sequence.textContent = `${number}.`;
  }
};

/** The button of the first step or page with which people put a survey off. */
export const createSurveySnooze = (
  fields: Fields,
  context: SurveyContext,
  tab: number
) => {
  const { engagement, onClose, onSnooze, settings, signal } = context;
  const { snoozeButton } = engagement.content;
  if (fields.sequenceNumber !== 0 || !canSnooze(engagement, snoozeButton)) {
    return;
  }
  const { button, style } = createSnooze(
    // SAFETY: `canSnooze` has read the button, so it is an object or absent.
    (snoozeButton ?? {}) as Fields,
    settings,
    signal(),
    () => {
      onSnooze(fields);
      onClose();
    }
  );
  button.tabIndex = tab;
  return { button, container: box("aptr-snooze-container", [style, button]) };
};
/** Focus the element at a place in the order of the Tab key. */
export const focusTab = (area: HTMLElement | undefined, tab: number) => {
  area
    ?.querySelector<HTMLElement>(`[tabindex="${tab}"]`)
    ?.focus({ preventScroll: true });
};
