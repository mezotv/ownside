import { element } from "@ownside/widget/dom";

import { watchAddress } from "./history.js";
import { matchesPage } from "./survey-eligibility.js";
import { SurveyForm } from "./survey-form.js";
import type { SurveyParts } from "./survey-form.js";
import { popupDelay } from "./survey-model.js";
import type { Survey } from "./survey-model.js";
import { closeButton, createActions, describe } from "./survey-parts.js";
import { isAbout, pageEvents } from "./survey-report.js";
import type { SurveyVisitor } from "./survey-report.js";
import { place, popupPlacement } from "./survey-style.js";
import type { Placement } from "./survey-style.js";
import { textOf } from "./values.js";
import type { Properties } from "./values.js";

const fadeTime = 200;
const removeDelay = 250;
const thanksTime = 5000;

export interface PopupOptions {
  sameVisitor?: SurveyVisitor | undefined;
  /** The answers were already sent, so only the thanks remain. */
  isCompleted?: boolean;
  /** False when the page gave an element of its own. */
  isPopup?: boolean;
  isSilent?: boolean;
  language: string | undefined;
  onDismissed?: () => void;
  onRemoved?: (survey: Survey) => void;
  onThanked?: () => void;
  placement?: Placement;
  properties?: Properties | undefined;
  survey: Survey;
}

/** Show a survey, then its thanks, and close it when the visitor is done. */
export class SurveyPopup {
  readonly #parts: SurveyParts;
  readonly #options: PopupOptions;
  readonly #parent: Element | ShadowRoot;
  readonly #controller = new AbortController();
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  readonly #submissionId: string;
  readonly #hadProgress: boolean;
  readonly #sameVisitor: SurveyVisitor | undefined;
  readonly #stopWatching: (() => void) | undefined;
  readonly element = element("div", { class: "ph-survey" });
  #survey: Survey;
  #language: string | undefined;
  #form: SurveyForm | undefined;
  #step: "form" | "intro" | "thanks" = "form";
  #isClosing = false;

  constructor(
    parts: SurveyParts,
    parent: Element | ShadowRoot,
    options: PopupOptions
  ) {
    this.#parts = parts;
    this.#options = options;
    this.#parent = parent;
    this.#survey = options.survey;
    this.#language = options.language;
    const { signal } = this.#controller;
    const { id, progress } = parts.progress.hold(
      options.survey,
      signal,
      options.isCompleted
    );
    this.#sameVisitor =
      options.sameVisitor ?? progress?.sameVisitor ?? parts.progress.visitor();
    this.#hadProgress = progress !== undefined;
    this.#submissionId = id;
    window.addEventListener(
      pageEvents.closed,
      (event) => this.#onClosed(event),
      {
        signal,
      }
    );
    window.addEventListener(pageEvents.sent, (event) => this.#onSent(event), {
      signal,
    });
    if (options.survey.conditions.url) {
      this.#stopWatching = watchAddress(() => this.#checkAddress());
    }
    const delay = popupDelay(options.survey) * 1000;
    if (delay > 0) {
      this.#wait(() => this.#open(), delay);
    } else {
      this.#render();
      this.#open();
    }
  }
  #wait(task: () => void, delay: number) {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      task();
    }, delay);
    this.#timers.add(timer);
  }
  get #isPopup() {
    return this.#options.isPopup ?? true;
  }

  #open() {
    if (
      (this.#sameVisitor && !this.#sameVisitor()) ||
      !matchesPage(this.#survey, this.#parts.host)
    ) {
      return;
    }
    if (!this.element.isConnected) {
      this.#render();
    }
    this.#parts.report.shown(
      this.#survey,
      this.#language,
      this.#options.isSilent ?? false
    );
  }
  #render() {
    const { appearance } = this.#survey;
    const hasIntro =
      appearance.displayIntroScreen === true &&
      Boolean(
        appearance.introScreenHeader || appearance.introScreenDescription
      );
    if (this.#options.isCompleted) {
      this.#step = "thanks";
    } else if (hasIntro && !this.#hadProgress) {
      this.#step = "intro";
    }
    place(
      this.element,
      popupPlacement(this.#survey),
      this.#options.placement ?? {}
    );
    this.#fill();
    this.#parent.append(this.element);
  }
  #fill() {
    if (this.#step === "thanks") {
      this.element.replaceChildren(this.#createThanks());
      return;
    }
    if (this.#step === "intro") {
      this.element.replaceChildren(this.#createIntro());
      return;
    }
    this.#form ??= new SurveyForm(this.#parts, {
      isPopup: this.#isPopup,
      language: this.#language,
      onClose: () => this.#dismiss(),
      onInactive: () => this.#inactive(),
      properties: this.#options.properties,
      sameVisitor: this.#sameVisitor,
      submissionId: this.#submissionId,
      survey: this.#survey,
    });
    this.element.replaceChildren(this.#form.element);
  }
  #createIntro() {
    const { appearance } = this.#survey;
    const header = textOf(appearance.introScreenHeader);
    const body = textOf(appearance.introScreenDescription);
    const actions = createActions({
      appearance,
      label: textOf(appearance.introScreenButtonText) || "Get started",
      onSubmit: () => {
        this.#step = "form";
        this.#fill();
      },
    });
    return element(
      "div",
      { class: "intro-screen", role: "status", tabindex: 0 },
      this.#isPopup && appearance.hideCancelButton !== true
        ? closeButton(() => this.#dismiss())
        : undefined,
      header && element("h3", { class: "intro-screen-header" }, header),
      body &&
        describe(
          "intro-screen-body",
          body,
          appearance.introScreenDescriptionContentType === "text"
        ),
      actions.node
    );
  }
  #createThanks() {
    const { appearance } = this.#survey;
    const close = () => {
      this.hide();
      this.#options.onThanked?.();
    };
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          close();
        }
      },
      { signal: this.#controller.signal }
    );
    const body = textOf(appearance.thankYouMessageDescription);
    return element(
      "div",
      { class: "thank-you-message", role: "status", tabindex: 0 },
      this.#isPopup && appearance.hideCancelButton !== true
        ? closeButton(close)
        : undefined,
      element(
        "h3",
        { class: "thank-you-message-header" },
        textOf(appearance.thankYouMessageHeader) || "Thank you!"
      ),
      body &&
        describe(
          "thank-you-message-body",
          body,
          appearance.thankYouMessageDescriptionContentType === "text"
        ),
      this.#isPopup
        ? createActions({
            appearance,
            label: textOf(appearance.thankYouMessageCloseButtonText) || "Close",
            onSubmit: close,
          }).node
        : undefined
    );
  }

  #inactive() {
    // Drop a previous visitor's draft without reporting a dismissal.
    this.#parts.progress.read(this.#survey, this.#submissionId);
    this.hide();
  }

  #dismiss() {
    if (
      (this.#sameVisitor && !this.#sameVisitor()) ||
      !this.#parts.progress.active(this.#survey, this.#submissionId)
    ) {
      this.#inactive();
      return;
    }
    this.#parts.report.dismissed(
      this.#survey,
      this.#language,
      this.#submissionId,
      this.#sameVisitor
    );
    this.#options.onDismissed?.();
  }
  #onClosed(event: Event) {
    if (isAbout(event, this.#survey, this.#submissionId)) {
      this.hide();
    }
  }
  #onSent(event: Event) {
    if (!isAbout(event, this.#survey, this.#submissionId)) {
      return;
    }
    const { appearance } = this.#survey;
    if (!appearance.displayThankYouMessage) {
      this.hide();
      return;
    }
    this.#step = "thanks";
    if (this.element.isConnected) {
      this.#fill();
    }
    if (appearance.autoDisappear) {
      this.#wait(() => this.hide(), thanksTime);
    }
  }
  #checkAddress() {
    if (!matchesPage(this.#survey, this.#parts.host)) {
      this.#remove();
    }
  }
  /** Fade out, then remove. */
  hide() {
    if (this.#isClosing) {
      return;
    }
    if (!this.element.isConnected) {
      this.#remove();
      return;
    }
    this.#isClosing = true;
    this.element.style.transition = `opacity ${fadeTime}ms ease-out`;
    this.element.style.opacity = "0";
    this.#wait(() => this.#remove(), removeDelay);
  }
  #remove() {
    this.dispose();
    if (this.#isPopup) {
      this.#options.onRemoved?.(this.#survey);
    }
  }
  /** Show another language in place. */
  update(survey: Survey, language: string | undefined) {
    this.#survey = survey;
    this.#language = language;
    this.#form?.update(survey, language);
    if (this.element.isConnected) {
      this.#fill();
    }
  }
  dispose() {
    this.#controller.abort();
    this.#stopWatching?.();
    for (const timer of this.#timers) {
      clearTimeout(timer);
    }
    this.#timers.clear();
    this.#form?.dispose();
    this.element.remove();
  }
}
