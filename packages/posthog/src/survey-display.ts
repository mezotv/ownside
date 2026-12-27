import type { FeatureFlags } from "./flags.js";
import type { Host } from "./host.js";
import { createId } from "./identifiers.js";
import { stored } from "./property-names.js";
import { hasAnswer } from "./survey-answers.js";
import type { SurveyRules } from "./survey-eligibility.js";
import { applyPrefill, end, idsOf, prefillFromAddress } from "./survey-flow.js";
import type { Prefill } from "./survey-flow.js";
import type { SurveyParts } from "./survey-form.js";
import { surveyLanguage, translateSurvey } from "./survey-language.js";
import { popupDelay, withAppearance } from "./survey-model.js";
import type { Survey } from "./survey-model.js";
import { SurveyPopup } from "./survey-popup.js";
import type { PopupOptions } from "./survey-popup.js";
import { announce, pageEvents } from "./survey-report.js";
import type { SurveyVisitor } from "./survey-report.js";
import {
  besideElement,
  findSurveyHost,
  openSurveyHost,
} from "./survey-style.js";
import { SurveyWidget } from "./survey-widget.js";
import { textOf } from "./values.js";
import type { Properties } from "./values.js";

const checkInterval = 1000;
const beside = "next_to_trigger";
const listenedMark = "PHWidgetSurveyClickListener";

export interface DisplayOptions {
  /** "inline" fills an element of the page. Anything else opens a popup. */
  displayType?: "inline" | "popover";
  /** Show the survey even when its conditions do not allow it. Defaults to true. */
  ignoreConditions?: boolean;
  ignoreDelay?: boolean;
  /** Answers by question number: a choice's number, several of them, or a rating. */
  initialResponses?: Record<
    string,
    string | number | readonly (string | number)[]
  >;
  position?: string;
  /** Sent with every answer. */
  properties?: Properties;
  /** Element that an inline survey fills, or that a popup opens beside. */
  selector?: string;
  skipShownEvent?: boolean;
}

interface Focus {
  sameVisitor: SurveyVisitor | undefined;
  language: string | undefined;
  options: DisplayOptions;
  popup: SurveyPopup | undefined;
  survey: Survey;
}
interface Trigger {
  element: Element;
  stop: () => void;
  survey: Survey;
}

const findElement = (selector: string) => {
  try {
    return document.querySelector(selector);
  } catch {
    // The account stored a selector that this browser cannot read.
    return null;
  }
};
const customize = (survey: Survey, { position, selector }: DisplayOptions) =>
  position || selector
    ? withAppearance(survey, {
        ...(position && { position }),
        ...(selector && { widgetSelector: selector }),
      })
    : survey;

/** Decide which surveys are on the page. Only one popup shows at a time. */
export class SurveyDisplay {
  readonly #host: Host;
  readonly #parts: SurveyParts;
  readonly #rules: SurveyRules;
  readonly #activatedAt: (id: string) => number | undefined;
  readonly #load: (use: (surveys: Survey[]) => void, force: boolean) => void;
  readonly #controller = new AbortController();
  readonly #widgets = new Map<string, { survey: Survey; view: SurveyWidget }>();
  readonly #triggers = new Map<string, Trigger>();
  readonly #inline = new Set<SurveyPopup>();
  readonly #prefilled = new Set<string>();
  readonly #stopFlags: () => void;
  #pending: { id: string; timer: ReturnType<typeof setTimeout> } | undefined;
  #focus: Focus | undefined;
  #interval: ReturnType<typeof setInterval> | undefined;

  constructor(
    host: Host,
    flags: FeatureFlags,
    parts: SurveyParts,
    rules: SurveyRules,
    source: {
      activatedAt: (id: string) => number | undefined;
      load: (use: (surveys: Survey[]) => void, force: boolean) => void;
    }
  ) {
    this.#host = host;
    this.#parts = parts;
    this.#rules = rules;
    this.#activatedAt = source.activatedAt;
    this.#load = source.load;
    window.addEventListener("languagechange", () => this.#onLanguage(), {
      signal: this.#controller.signal,
    });
    this.#stopFlags = flags.onFeatureFlags(() => this.#onLanguage());
  }

  /** Show matching surveys, and look again every second while the page is visible. */
  start() {
    if (this.#interval || this.#controller.signal.aborted) {
      return;
    }
    this.evaluate(true);
    this.#watch();
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          clearInterval(this.#interval);
        } else {
          this.evaluate();
          this.#watch();
        }
      },
      { signal: this.#controller.signal }
    );
  }
  #watch() {
    clearInterval(this.#interval);
    this.#interval = setInterval(() => this.evaluate(), checkInterval);
  }

  evaluate(force = false) {
    this.#load((surveys) => {
      if (this.#controller.signal.aborted) {
        return;
      }
      const matching = surveys.filter(
        (survey) =>
          this.#host.capturing &&
          (survey.type === "popover" || survey.type === "widget") &&
          this.#rules.matches(survey)
      );
      const isKnown = (id: string) => matching.some((item) => item.id === id);
      if (this.#pending && !isKnown(this.#pending.id)) {
        this.cancel(this.#pending.id);
      }
      for (const survey of this.#sort(matching)) {
        this.#show(survey);
      }
      this.#removeOthers(matching);
    }, force);
  }
  #sort(surveys: readonly Survey[]) {
    const rank = (survey: Survey) =>
      (this.#parts.progress.isStarted(survey) ? 0 : 2) +
      (survey.schedule === "always" ? 1 : 0);
    return surveys.toSorted(
      (first, second) =>
        rank(first) - rank(second) || popupDelay(first) - popupDelay(second)
    );
  }
  #show(survey: Survey) {
    const { appearance, type } = survey;
    if (type === "popover") {
      if (!this.#focus) {
        this.openPopup(survey, {}, true);
      }
      return;
    }
    const selector = textOf(appearance.widgetSelector);
    if (appearance.widgetType === "tab") {
      this.#openWidget(survey);
    } else if (appearance.widgetType === "selector" && selector) {
      this.#listen(survey, selector);
    }
  }
  #removeOthers(matching: readonly Survey[]) {
    const keeps = (id: string, type: string) =>
      matching.some(
        (survey) => survey.id === id && survey.appearance.widgetType === type
      );
    for (const [id, { survey }] of this.#triggers) {
      if (!keeps(id, "selector")) {
        this.#closeTrigger(survey);
      }
    }
    for (const [id, { survey, view }] of this.#widgets) {
      const isTab = survey.appearance.widgetType === "tab";
      if (isTab && !keeps(id, "tab") && !view.isOpen) {
        this.#closeWidget(survey);
      }
    }
  }

  #openWidget(original: Survey) {
    if (this.#widgets.has(original.id)) {
      return;
    }
    const { language, survey } = this.#translate(original);
    const { isNew, root } = openSurveyHost(survey);
    if (isNew) {
      const view = new SurveyWidget(this.#parts, root, survey, language);
      this.#widgets.set(original.id, { survey: original, view });
    }
  }
  #closeWidget(survey: Survey) {
    this.#widgets.get(survey.id)?.view.dispose();
    this.#widgets.delete(survey.id);
    findSurveyHost(survey)?.remove();
  }
  /** Let an element of the page open the survey. */
  #listen(survey: Survey, selector: string) {
    const target = findElement(selector);
    const current = this.#triggers.get(survey.id);
    if (!target) {
      if (current) {
        this.#closeTrigger(survey);
      }
      return;
    }
    this.#openWidget(survey);
    if (current?.element === target) {
      return;
    }
    current?.stop();
    if (target.hasAttribute(listenedMark)) {
      return;
    }
    const listener = (event: Event) => {
      event.stopPropagation();
      const position =
        survey.appearance.position === beside
          ? besideElement(target, survey.appearance)
          : {};
      announce(pageEvents.open, { position, surveyId: survey.id });
    };
    target.addEventListener("click", listener);
    target.setAttribute(listenedMark, "true");
    this.#triggers.set(survey.id, {
      element: target,
      stop: () => {
        target.removeEventListener("click", listener);
        target.removeAttribute(listenedMark);
        this.#triggers.delete(survey.id);
      },
      survey,
    });
  }
  #closeTrigger(survey: Survey) {
    if (!this.#widgets.get(survey.id)?.view.isOpen) {
      this.#closeWidget(survey);
      this.#triggers.get(survey.id)?.stop();
    }
  }

  #translate(survey: Survey) {
    return translateSurvey(
      survey,
      surveyLanguage(
        this.#host.config.override_display_language,
        this.#host.persistence.get(stored.personProperties)
      )
    );
  }
  #onLanguage() {
    const focus = this.#focus;
    if (!focus?.popup) {
      return;
    }
    const { language, survey } = this.#translate(focus.survey);
    if (language !== focus.language) {
      focus.language = language;
      focus.popup.update(customize(survey, focus.options), language);
    }
  }

  /** Open a popup now, or after the delay that the survey sets. */
  openPopup(
    original: Survey,
    options: DisplayOptions,
    resumesDelay = false,
    sameVisitor?: SurveyVisitor
  ) {
    if (!this.#host.capturing) {
      return;
    }
    const { language, survey: translated } = this.#translate(original);
    const survey = customize(translated, options);
    if (sameVisitor && !sameVisitor()) {
      return;
    }
    this.#clearPending(survey.id);
    const isCompleted =
      options.initialResponses !== undefined &&
      this.#prefillFromCall(survey, language, options, sameVisitor) === true;
    if (sameVisitor && !sameVisitor()) {
      return;
    }
    if (isCompleted && !survey.appearance.displayThankYouMessage) {
      return;
    }
    if (this.#focus) {
      this.#host.log.error(
        `Survey ${this.#focus.survey.id} is replaced by survey ${survey.id}.`
      );
      this.#leaveFocus();
    }
    this.#focus = {
      language,
      options,
      popup: undefined,
      sameVisitor,
      survey: original,
    };
    const delay = popupDelay(survey) * 1000;
    if (delay <= 0) {
      this.#openNow(isCompleted);
      return;
    }
    const since = resumesDelay ? this.#activatedAt(survey.id) : undefined;
    const elapsed = since === undefined ? 0 : Math.max(0, Date.now() - since);
    const open = () => {
      this.#pending = undefined;
      if (
        this.#host.capturing &&
        (!sameVisitor || sameVisitor()) &&
        this.#rules.matches(original)
      ) {
        this.#openNow(isCompleted);
      } else {
        this.#parts.progress.read(original);
        this.#leaveFocus();
      }
    };
    if (elapsed >= delay) {
      open();
      return;
    }
    const timer = setTimeout(open, delay - elapsed);
    this.#pending = { id: survey.id, timer };
  }
  #openNow(isCompleted: boolean) {
    const focus = this.#focus;
    if (!focus) {
      return;
    }
    const { options } = focus;
    // The visitor may have changed the language during the delay.
    const { language, survey: translated } = this.#translate(focus.survey);
    const survey = withAppearance(customize(translated, options), {
      surveyPopupDelaySeconds: 0,
    });
    focus.language = language;
    const { root } = openSurveyHost(survey);
    const popup: PopupOptions = {
      isCompleted,
      isSilent: options.skipShownEvent === true,
      language,
      onRemoved: () => {
        if (this.#focus === focus) {
          this.#leaveFocus();
        }
      },
      properties: options.properties,
      sameVisitor: focus.sameVisitor,
      survey,
    };
    const selector = textOf(survey.appearance.widgetSelector);
    const trigger =
      survey.appearance.position === beside && selector
        ? findElement(selector)
        : null;
    if (trigger) {
      popup.placement = besideElement(trigger, survey.appearance);
    }
    focus.popup = new SurveyPopup(this.#parts, root, popup);
  }
  #leaveFocus() {
    const focus = this.#focus;
    this.#focus = undefined;
    if (focus) {
      this.#clearPending(focus.survey.id);
      focus.popup?.dispose();
      findSurveyHost(focus.survey)?.remove();
    }
  }
  #clearPending(id: string) {
    if (this.#pending?.id === id) {
      clearTimeout(this.#pending.timer);
      this.#pending = undefined;
    }
  }
  /** Stop a survey that waits for its delay. */
  cancel(id: string) {
    if (this.#pending?.id === id) {
      this.#leaveFocus();
    }
  }

  /** Fill an element of the page. The page's own CSS styles it. */
  renderInline(
    original: Survey,
    target: Element,
    properties: Properties | undefined,
    sameVisitor?: SurveyVisitor
  ) {
    if (!this.#host.capturing || (sameVisitor && !sameVisitor())) {
      return;
    }
    const { language, survey } = this.#translate(original);
    const isCompleted =
      this.#host.config.surveys?.prefillFromUrl === true &&
      this.#prefillFromPage(survey, language, properties, sameVisitor);
    if (sameVisitor && !sameVisitor()) {
      return;
    }
    const popup = new SurveyPopup(this.#parts, target, {
      isCompleted,
      isPopup: false,
      language,
      properties,
      sameVisitor,
      survey: withAppearance(survey, { surveyPopupDelaySeconds: 0 }),
    });
    this.#inline.add(popup);
  }

  #prefillFromCall(
    survey: Survey,
    language: string | undefined,
    { initialResponses = {}, properties }: DisplayOptions,
    sameVisitor?: SurveyVisitor
  ) {
    const answers = new Map(
      Object.entries(initialResponses).map(([index, given]) => [
        Number(index),
        [given].flat().map(String),
      ])
    );
    return (
      answers.size > 0 &&
      this.#prefill(survey, language, answers, properties, sameVisitor)
    );
  }
  #prefillFromPage(
    survey: Survey,
    language: string | undefined,
    properties: Properties | undefined,
    sameVisitor?: SurveyVisitor
  ) {
    const answers = prefillFromAddress();
    if (this.#prefilled.has(survey.id) || answers.size === 0) {
      return false;
    }
    const isCompleted = this.#prefill(
      survey,
      language,
      answers,
      properties,
      sameVisitor
    );
    if (isCompleted !== undefined) {
      this.#prefilled.add(survey.id);
    }
    return isCompleted ?? false;
  }
  /** Store given answers as progress. Returns whether they complete the survey. */
  #prefill(
    survey: Survey,
    language: string | undefined,
    prefill: Prefill,
    properties: Properties | undefined,
    sameVisitor?: SurveyVisitor
  ) {
    const found = applyPrefill(survey, prefill);
    if (!found) {
      return;
    }
    const { answers, given, next, visited } = found;
    const submissionId = createId();
    const isCompleted = next === end;
    const sendsPart = survey.partial && hasAnswer(given);
    this.#parts.progress.write(
      survey,
      {
        hasSentAnswer: sendsPart,
        lastQuestionIndex: isCompleted ? survey.questions.length : next,
        questionOrder: idsOf(survey.questions),
        responses: answers,
        surveyLanguage: language ?? null,
        surveySubmissionId: submissionId,
        visitedIndices: visited,
      },
      sameVisitor
    );
    if (isCompleted || sendsPart) {
      this.#parts.report.sent(
        survey,
        { answers: isCompleted ? answers : given, language, submissionId },
        isCompleted,
        properties,
        sameVisitor
      );
    }
    if (
      sameVisitor &&
      !sameVisitor() &&
      this.#parts.progress.read(survey)?.surveySubmissionId === submissionId
    ) {
      this.#parts.progress.clear(survey);
    }
    return isCompleted;
  }

  dispose() {
    this.#controller.abort();
    this.#stopFlags();
    clearInterval(this.#interval);
    this.#leaveFocus();
    for (const { stop } of this.#triggers.values()) {
      stop();
    }
    for (const { survey } of this.#widgets.values()) {
      this.#closeWidget(survey);
    }
    for (const popup of this.#inline) {
      popup.dispose();
    }
    this.#inline.clear();
  }
}
