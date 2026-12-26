import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";

import type { Engagement } from "./engagement.js";
import {
  paddingOf,
  paintButton,
  paintPlainButton,
  plainCss,
} from "./guide-button-style.js";
import type { GuideStep } from "./guide-steps.js";
import { canPutOff, hidesButtons, waitsForElement } from "./guide-steps.js";
import { putStyle } from "./scoped-css.js";
import type { Settings } from "./settings.js";
import { keepFocusOn, onEnter } from "./tabbing.js";

const prefix = "px-step-navigation";
/** Footers of older guides name their parts differently. */
const find = (root: ParentNode, name: string, older: string) =>
  root.querySelector<HTMLElement>(`.${older}`) ??
  root.querySelector<HTMLElement>(`.${name}`);

/** What the buttons under a step do. */
export interface FooterMoves {
  back: () => void;
  end: () => void;
  next: () => void;
  restart: () => void;
  skip: () => void;
  snooze: () => void;
}
export interface FooterContext {
  engagement: Engagement;
  /** The place of the step among all steps. */
  index: number;
  isLast: boolean;
  moves: FooterMoves;
  settings: Settings;
  signal: AbortSignal;
  step: GuideStep;
}
const pick = (...values: Value[]) => String(values.find(Boolean) ?? "");
interface Look {
  back: Fields;
  next: Fields;
}

/** The buttons and the counter under a step. */
export class GuideFooter {
  readonly #context: FooterContext;
  readonly #root: HTMLElement;
  /** The tab indexes of the four buttons follow those of the links. */
  readonly #start: number;
  constructor(root: HTMLElement, start: number, context: FooterContext) {
    this.#root = root;
    this.#context = context;
    this.#start = start;
  }
  get element() {
    return find(this.#root, prefix, "apt-step-footer");
  }
  get #buttons() {
    return find(this.#root, `${prefix}-buttons`, "apt-step-footer-buttons");
  }
  get #counter() {
    return find(this.#root, "px-step-new-index", "apt-step-new-index");
  }
  /** Say which of the steps this is. */
  count() {
    const { engagement, index, step } = this.#context;
    const { content } = engagement;
    const counter = this.#counter;
    if (!this.#hasCounter || step.total < 2 || !counter) {
      return;
    }
    counter.classList.add("px-step-numbers");
    const { stepCounterFontColor: color, stepCounterFontSize: size } = content;
    const label = textOf(content.stepCounterLabelText) || "of";
    const text = document.createElement("div");
    text.textContent = `${index + 1} ${label} ${step.total}`;
    if (color) {
      text.style.color = String(color);
    }
    if (size) {
      text.style.fontSize = `${String(size)}px`;
    }
    counter.append(text);
  }
  get #hasCounter() {
    const { engagement, step } = this.#context;
    return Boolean(
      engagement.content.showStepCounter && step.fields.showStepCounter
    );
  }
  /** Hide the buttons when the step asks for it, and a footer without content. */
  applyVisibility() {
    const { showNavigation } = this.#context.step.navigation;
    const { element } = this;
    const buttons = this.#buttons;
    if (!isPresent(showNavigation) || !buttons || !element) {
      return;
    }
    buttons.style.display = showNavigation ? "" : "none";
    const hasText = Boolean(this.#counter?.childNodes.length);
    element.style.display = showNavigation || hasText ? "" : "none";
  }
  #label(element: HTMLElement, tab: number) {
    element.tabIndex = this.#start + tab;
    element.setAttribute("role", "button");
  }
  #control(element: HTMLElement, tab: number, press: () => void) {
    const { signal } = this.#context;
    this.#label(element, tab);
    element.addEventListener("click", press, { signal });
    onEnter(element, press, signal);
    keepFocusOn(element, signal);
  }
  #extra(name: "skip" | "snooze", text: string, look: Fields) {
    const { settings } = this.#context;
    const button = document.createElement("div");
    button.className = `${prefix}-button ${prefix}-${name}`;
    button.textContent = text;
    const footer = this.element;
    if (footer) {
      putStyle(
        plainCss(look, `${prefix}-${name}`),
        `${prefix}-${name}`,
        settings,
        footer
      );
    }
    return button;
  }
  /** The first popup can offer to skip the guide or to put it off. */
  addExtras() {
    const { engagement, moves, step } = this.#context;
    const { content } = engagement;
    if (!step.isFirst) {
      return;
    }
    const skip = fieldsOf(content.skipButton);
    if (skip.enabled) {
      const text = textOf(content.skipButtonText) || textOf(skip.text);
      const button = this.#extra("skip", text || "Skip Tour", skip);
      this.#control(button, 3, moves.skip);
      this.#buttons?.append(button);
    }
    const snooze = fieldsOf(content.snoozeButton);
    if (canPutOff(engagement) && snooze.enabled) {
      const text = textOf(content.snoozeButtonText) || textOf(snooze.text);
      const button = this.#extra("snooze", text || "Show me later", snooze);
      button.style.display = "flex";
      button.style.alignItems = "center";
      button.style.padding = "5px";
      this.#control(button, 0, moves.snooze);
      this.#buttons?.prepend(button);
    }
  }
  /** Name the buttons that move the guide, and connect them. */
  connect() {
    const { moves, step } = this.#context;
    const next = find(this.#root, `${prefix}-next`, "apt-step-footer-next");
    const back = this.#root.querySelector<HTMLElement>(
      `.apt-step-footer-button, .${prefix}-button:not(.${prefix}-skip, .${prefix}-snooze)`
    );
    const buttons = this.#buttons;
    if (!next || !back || !buttons) {
      return;
    }
    back.classList.add("apt-step-footer-prev");
    if (hidesButtons(step)) {
      this.#name(next, back);
      this.#label(next, 2);
      this.#label(back, 1);
      this.#hide(next, back, buttons);
      return;
    }
    const look = this.#name(next, back);
    const { isLast } = this.#context;
    this.#control(next, 2, isLast ? moves.end : moves.next);
    this.#control(back, 1, isLast ? moves.restart : moves.back);
    if (step.sequence === 0 || !step.fields.showPreviousButton) {
      back.remove();
    }
    this.#paint(next, back, look);
    if (waitsForElement(step)) {
      this.#hide(next, back, buttons);
    }
  }
  #hide(...parts: HTMLElement[]) {
    const { element } = this;
    if (!this.#hasCounter && element) {
      element.style.display = "none";
    }
    for (const { style } of parts) {
      style.display = "none";
    }
  }
  #name(next: HTMLElement, back: HTMLElement): Look {
    const { engagement, isLast, step } = this.#context;
    const { content } = engagement;
    const hasOwn = Boolean(content.navigationV2 && step.fields.backButton);
    const own = {
      back: fieldsOf(step.fields.backButton),
      next: fieldsOf(step.fields.nextButton),
    };
    const setUp = (
      button: HTMLElement,
      general: Value,
      mine: Fields,
      ...texts: Value[]
    ) => {
      const text = hasOwn ? mine.text : undefined;
      button.textContent = pick(text, ...texts);
      const name = pick(
        hasOwn ? mine.className : undefined,
        fieldsOf(general).className
      );
      if (name) {
        button.classList.add(name);
      }
    };
    setUp(
      back,
      content.backButton,
      own.back,
      content.backButtonText,
      "Previous"
    );
    setUp(next, content.nextButton, own.next, content.nextButtonText, "Next");
    const look = { ...own };
    if (hidesButtons(step)) {
      return look;
    }
    if (step.sequence === 0) {
      const start = fieldsOf(content.startButton);
      next.textContent = pick(
        content.getStartedButtonText,
        start.text,
        "Get Started"
      );
      next.style.width = "";
      look.next = start;
    }
    if (isLast) {
      next.textContent = pick(content.endButtonText, "End Tour");
      look.next = fieldsOf(content.endButton);
      if (step.total > 1) {
        back.textContent = pick(content.restartButtonText, "Start Over");
        look.back = fieldsOf(content.restartButton);
      }
    }
    return look;
  }
  #paint(next: HTMLElement, back: HTMLElement, look: Look) {
    const { engagement, settings, step } = this.#context;
    const { content } = engagement;
    const footer = this.element;
    if (!footer) {
      return;
    }
    const hasTheme = Boolean(content.lightThemeStyle || content.darkThemeStyle);
    const paint = (
      button: HTMLElement | null,
      name: string,
      general: Fields,
      own = general
    ) => {
      if (button) {
        const id = `${prefix}-${name}`;
        const style = { general, hasTheme, id, step: own };
        paintButton(button, style, footer, settings);
      }
    };
    const extra = (name: string) =>
      footer.querySelector<HTMLElement>(`.${prefix}-${name}`);
    const skip = extra("skip");
    const snooze = extra("snooze");
    const { buttonSpace, footerPaddingSettings } = step.fields
      .overrideFooterSettings
      ? step.fields
      : content;
    const space = `${String(buttonSpace)}px`;
    if (content.navigationV2) {
      paint(next, "next", fieldsOf(content.nextButton), look.next);
      next.style.marginLeft = space;
      paint(skip, "skip", fieldsOf(content.skipButton));
      if (skip) {
        skip.style.marginLeft = space;
      }
      paint(back, "back", fieldsOf(content.backButton), look.back);
      footer.style.padding =
        paddingOf(footerPaddingSettings) ?? footer.style.padding;
    } else {
      paintPlainButton(next, step.navigation);
      paintPlainButton(back, step.navigation);
    }
    paint(snooze, "snooze", fieldsOf(content.snoozeButton));
    if (snooze && content.navigationV2 && isPresent(buttonSpace)) {
      back.style.marginLeft = space;
    }
    if (snooze && !content.navigationV2) {
      snooze.style.padding = "5px";
    }
  }
}
