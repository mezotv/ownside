import type { Fields } from "@ownside/core/values";
import { fieldsOf } from "@ownside/core/values";

import {
  box,
  createContact,
  createSurveySnooze,
  createTitle,
  labelOf,
  onPress,
  written,
} from "./survey-parts.js";
import type { SurveyContext, SurveyStep } from "./survey-parts.js";
import { assignTabs, firstTab } from "./tabbing.js";

/** Several questions that people see and send together. */
export class SurveyPage {
  readonly fields: Fields;
  readonly id: string;
  readonly steps: SurveyStep[] = [];
  /** Whether this page asks to be allowed to write to the person. */
  asksContact: boolean;
  readonly #context: SurveyContext;
  readonly #onSubmit: () => void;
  #contact: HTMLInputElement | undefined;
  #root: HTMLElement | undefined;
  constructor(
    fields: Fields,
    context: SurveyContext,
    asksContact: boolean,
    onSubmit: () => void
  ) {
    this.fields = fields;
    this.id = String(fields.id);
    this.asksContact = asksContact;
    this.#context = context;
    this.#onSubmit = onSubmit;
  }
  /** A page with a text alone asks nothing. */
  get isContent() {
    return this.steps.length === 1 && this.steps[0]?.type === "CONTENT";
  }
  get contact() {
    return this.asksContact ? (this.#contact?.checked ?? false) : null;
  }
  draw() {
    const context = this.#context;
    const { fields } = this;
    const title = createTitle(
      fields,
      written(fields.title, context, "apt-survey-title apt-survey-page-title"),
      "apt-survey-page-title-wrapper",
      Number(fields.sequenceNumber) + 1
    );
    let tab = assignTabs(title, firstTab);
    const steps = this.steps.map((step) => {
      const element = step.draw();
      element.classList.add("apt-survey-step");
      tab = step.endTab?.() ?? tab;
      return element;
    });
    const contact = createContact(this.asksContact, context.engagement, tab);
    this.#contact = contact.input;
    tab += 1;
    const snooze = createSurveySnooze(fields, context, tab);
    snooze?.button.classList.add("page-snooze");
    const submit = this.#drawSubmit(snooze ? tab + 1 : tab);
    if (snooze) {
      submit.style.margin = "unset";
    }
    const root = box("apt-survey-page", [
      title,
      ...steps,
      contact.wrapper,
      box("px-survey-page-footer", [snooze?.container, submit]),
    ]);
    if (context.engagement.content.orientation === "PORTRAIT") {
      root.classList.add("apt-orientation-portrait");
    }
    root.id = `page-${this.id}`;
    this.#root = root;
    return root;
  }
  #drawSubmit(tab: number) {
    const setting = fieldsOf(this.fields.buttonSetting);
    const submit = box(
      "apt-survey-submit page-submit",
      [],
      labelOf(setting.text, "Next")
    );
    const { style } = submit;
    style.color = String(setting.textColor);
    style.backgroundColor = String(setting.backgroundColor);
    style.borderWidth = `${String(setting.borderWidth)}px`;
    style.borderRadius = `${String(setting.cornerRadius)}px`;
    style.borderColor = String(setting.borderColor);
    submit.tabIndex = tab;
    submit.setAttribute("role", "button");
    onPress(
      submit,
      () => {
        // Every question shows its own error, so none is skipped.
        const results = this.steps.map((step) => step.isValid?.() ?? true);
        if (results.every(Boolean)) {
          this.#onSubmit();
        }
      },
      this.#context
    );
    return submit;
  }
  focus() {
    this.#root
      ?.querySelector<HTMLElement>("[tabindex]")
      ?.focus({ preventScroll: true });
  }
  hide() {
    this.#root?.style.setProperty("display", "none");
  }
  /** Number the questions from a start, as people skip pages. */
  renumber(start: number) {
    if (this.isContent) {
      return;
    }
    for (const [index, step] of this.steps.entries()) {
      step.renumber?.(start + index);
    }
  }
}
