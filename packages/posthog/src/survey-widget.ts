import { element } from "@ownside/widget/dom";

import { watchAddress } from "./history.js";
import { matchesPage } from "./survey-eligibility.js";
import type { SurveyParts } from "./survey-form.js";
import type { Survey } from "./survey-model.js";
import { SurveyPopup } from "./survey-popup.js";
import { pageEvents } from "./survey-report.js";
import type { SurveyEventDetail } from "./survey-report.js";
import { place, tabPlacement } from "./survey-style.js";
import type { Placement } from "./survey-style.js";
import { textOf } from "./values.js";

const closeDelay = 200;

/** Open a survey from a tab at the edge of the page, or from the page's own element. */
export class SurveyWidget {
  readonly #parts: SurveyParts;
  readonly #root: ShadowRoot;
  readonly #survey: Survey;
  readonly #language: string | undefined;
  readonly #controller = new AbortController();
  readonly #stopWatching: (() => void) | undefined;
  #tab: HTMLButtonElement | undefined;
  #popup: SurveyPopup | undefined;
  #placement: Placement;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #isHidden = false;

  constructor(
    parts: SurveyParts,
    root: ShadowRoot,
    survey: Survey,
    language: string | undefined
  ) {
    this.#parts = parts;
    this.#root = root;
    this.#survey = survey;
    this.#language = language;
    const { appearance } = survey;
    const position = textOf(appearance.position) || "right";
    const isTab = appearance.widgetType === "tab";
    this.#placement =
      isTab && ["next_to_trigger", "right"].includes(position)
        ? { bottom: "auto", top: "50%" }
        : {};
    if (isTab) {
      this.#tab = this.#createTab();
      root.append(this.#tab);
    }
    window.addEventListener(
      pageEvents.open,
      (event) => {
        // SAFETY: This event is dispatched only with the detail of one survey.
        const { detail } = event as CustomEvent<SurveyEventDetail | null>;
        if (detail?.surveyId === survey.id && !this.#isHidden) {
          this.#placement = detail.position ?? {};
          this.#open();
        }
      },
      { signal: this.#controller.signal }
    );
    if (survey.conditions.url) {
      this.#stopWatching = watchAddress(() => this.#checkAddress());
    }
  }
  get isOpen() {
    return this.#popup?.element.isConnected ?? false;
  }
  #createTab() {
    const { appearance } = this.#survey;
    const button = element(
      "button",
      {
        class: `ph-survey-widget-tab${appearance.tabPosition === "top" ? " widget-tab-top" : ""}`,
        type: "button",
      },
      textOf(appearance.widgetLabel) ?? ""
    );
    place(button, tabPlacement(this.#survey));
    button.addEventListener("click", () => this.#toggle());
    return button;
  }
  #toggle() {
    if (this.#popup) {
      this.#close();
    } else {
      this.#open();
    }
  }
  /** The page's element only opens the survey. The tab also closes it. */
  #open() {
    if (this.#popup || !this.#parts.host.capturing) {
      return;
    }
    const finish = () => this.#finish();
    this.#popup = new SurveyPopup(this.#parts, this.#root, {
      language: this.#language,
      onDismissed: finish,
      onRemoved: () => {
        clearTimeout(this.#timer);
        this.#popup = undefined;
      },
      onThanked: finish,
      placement: this.#placement,
      survey: this.#survey,
    });
  }
  #close() {
    clearTimeout(this.#timer);
    this.#popup?.dispose();
    this.#popup = undefined;
  }
  /** Keep the tab only when the survey may be answered again. */
  #finish() {
    if (this.#survey.schedule !== "always") {
      this.#hide();
      return;
    }
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#close(), closeDelay);
  }
  #hide() {
    this.#isHidden = true;
    this.#close();
    this.#tab?.remove();
  }
  #checkAddress() {
    if (!matchesPage(this.#survey, this.#parts.host)) {
      this.#hide();
    } else if (this.#isHidden && this.#tab) {
      this.#isHidden = false;
      this.#root.append(this.#tab);
    }
  }
  dispose() {
    this.#controller.abort();
    this.#stopWatching?.();
    this.#close();
    this.#tab?.remove();
  }
}
