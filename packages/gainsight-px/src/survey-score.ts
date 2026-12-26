import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import type { DrawChoices } from "./survey-choices.js";
import { createComment } from "./survey-comment.js";
import { createLabels } from "./survey-labels.js";
import {
  box,
  createContact,
  createSurveySnooze,
  focusTab,
  labelOf,
  onPress,
  paint,
  written,
} from "./survey-parts.js";
import type { SurveyContext, SurveyStep } from "./survey-parts.js";
import { assignTabs, firstTab, pressWithEnter } from "./tabbing.js";

/** How one kind of score question differs from the others. */
export interface ScoreKind {
  choices: DrawChoices;
  kind: "boolean" | "number" | "rating";
  /** The score that a button stands for. */
  scores: number[];
}
export interface StepView {
  /** Whether the person can allow the owner to write. */
  asksContact: boolean;
  isLast: boolean;
}

const drawLegend = (fields: Fields, context: SurveyContext) =>
  box("apt-survey-choices-legend", [
    box(undefined, [written(fields.notSatisfiedHtml, context)]),
    box(undefined, [written(fields.satisfiedHtml, context)]),
  ]);
const commentFor = (score: number, fields: Fields, isExact: boolean) =>
  listOf(fields.dynamicComments)
    .map((item) => fieldsOf(item))
    .find(({ from, to }) =>
      isExact ? from === score : score >= Number(from) && score <= Number(to)
    );
const drawSubmit = (fields: Fields, isBar: boolean) => {
  const text = labelOf(fields.buttonText, "Submit");
  const inner = box("apt-survey-submit-text", [], text);
  inner.setAttribute("aria-hidden", "true");
  const submit = box("apt-survey-submit", [inner]);
  submit.setAttribute("role", "button");
  submit.setAttribute("aria-label", text);
  submit.classList.toggle("apt-survey-submit-bar", isBar);
  paint(submit, fields, "submitButton");
  return submit;
};

const noTab = -1;
const startTab = firstTab + 1;
interface ScoreParts {
  choices: ReturnType<DrawChoices>;
  comment: ReturnType<typeof createComment>;
  contact: ReturnType<typeof createContact>;
  dynamic: HTMLElement;
  feedback: HTMLElement;
  labels: ReturnType<typeof createLabels>;
  root: HTMLElement;
  submit: HTMLElement;
  /** The place of the submit button once it can be used. */
  submitTab: number;
  title: HTMLElement;
}

/** A question with one score, a comment and labels: NPS, CES, stars or thumbs. */
export class ScoreStep implements SurveyStep {
  readonly fields: Fields;
  readonly id: string;
  readonly type = "SCORE";
  readonly #context: SurveyContext;
  readonly #kind: ScoreKind;
  readonly #onSubmit: () => void;
  readonly #view: StepView;
  #parts: ScoreParts | undefined;
  #score: number | undefined;
  constructor(
    fields: Fields,
    context: SurveyContext,
    kind: ScoreKind,
    view: StepView,
    onSubmit: () => void
  ) {
    this.fields = fields;
    this.id = String(fields.id);
    this.#context = context;
    this.#kind = kind;
    this.#onSubmit = onSubmit;
    this.#view = view;
  }
  get #isMerged() {
    return Boolean(this.#context.engagement.content.mergeFirstSteps);
  }
  readonly draw = () => {
    const parts = this.#create();
    this.#parts = parts;
    const { comment, submit } = parts;
    onPress(
      submit,
      () => {
        if (comment.check()) {
          this.#onSubmit();
        }
      },
      this.#context
    );
    pressWithEnter(this.#context.signal());
    if (this.#isMerged) {
      parts.feedback.classList.add("apt-survey-show");
      submit.classList.add("apt-survey-submit-disabled");
    }
    return parts.root;
  };
  #create(): ScoreParts {
    const context = this.#context;
    const { fields } = this;
    const { content } = context.engagement;
    const { asksContact } = this.#view;
    const { kind } = this.#kind;
    const isBar = content.viewType === "BAR";
    const title = written(fields.titleHtml, context);
    const choices = this.#kind.choices(fields, context, this.#pick);
    const dynamic = fields.showDynamicComment
      ? box()
      : written(fields.defaultComment, context);
    const labels = createLabels(fields.labelSetting, context.signal());
    const comment = createComment(fields, context);
    const contact = createContact(asksContact, context.engagement);
    if (kind === "rating" && !asksContact) {
      contact.wrapper.remove();
    }
    if (kind === "boolean") {
      comment.message.setAttribute("role", "alert");
    }
    const submit = drawSubmit(fields, isBar);
    const place = box("px-submit-container", [submit]);
    const hasContact = kind !== "rating" || asksContact;
    const field = box("bottom-feedback-container", [
      comment.area,
      comment.message,
      hasContact && content.viewType === "DIALOG" ? contact.wrapper : undefined,
      place,
    ]);
    field.classList.toggle("bottom-feedback-container-bar", isBar);
    const feedback = box("apt-survey-feedback", [
      box("apt-survey-comment", [dynamic]),
      labels.container,
      box("apt-feedback-text-wrapper", [
        field,
        hasContact && isBar ? box("", [contact.wrapper]) : undefined,
      ]),
    ]);
    feedback.setAttribute("aria-live", "polite");
    let tab = choices.assignTabs(assignTabs(title, startTab));
    tab = labels.assignTabs(assignTabs(dynamic, tab));
    comment.area.tabIndex = tab;
    contact.input.tabIndex = tab + 1;
    submit.tabIndex = this.#isMerged ? noTab : tab + 2;
    const count = choices.elements.length;
    const root = box("apt-survey-step", [
      box("apt-survey-title", [
        kind === "number" ? box(undefined, [title]) : title,
      ]),
      box(
        kind === "boolean"
          ? "apt-survey-choices-wrapper"
          : `apt-survey-choices-wrapper apt-survey-choices-wrapper-${count}`,
        [
          box("apt-survey-choices", choices.elements),
          drawLegend(fields, context),
        ]
      ),
      feedback,
    ]);
    root.id = `step-${this.id}`;
    const hasSnooze = this.#addSnooze(root, place, tab + 2);
    if (content.showFooter) {
      root.append(written(content.footer, context, "apt-survey-footer"));
    }
    return {
      choices,
      comment,
      contact,
      dynamic,
      feedback,
      labels,
      root,
      submit,
      submitTab: tab + 2 + (kind === "rating" && hasSnooze ? 1 : 0),
      title,
    };
  }
  #addSnooze(root: HTMLElement, place: HTMLElement, submitTab: number) {
    // Each kind of question gives this button another place.
    const tabs = {
      boolean: startTab,
      number: submitTab + 1,
      rating: submitTab,
    };
    const snooze = createSurveySnooze(
      this.fields,
      this.#context,
      tabs[this.#kind.kind]
    );
    if (snooze && this.#isMerged) {
      place.prepend(snooze.container);
    } else if (snooze) {
      root.append(snooze.container);
    }
    return snooze !== undefined;
  }
  readonly #pick = (index: number) => {
    const { kind, scores } = this.#kind;
    const {
      choices,
      dynamic,
      feedback,
      labels,
      root,
      submit,
      submitTab,
      title,
    } = this.#parts ?? this.#create();
    const { fields } = this;
    const score = scores[index] ?? index;
    this.#score = score;
    choices.select(index);
    const comment = fields.showDynamicComment
      ? commentFor(score, fields, kind === "boolean")
      : undefined;
    if (comment) {
      dynamic.replaceChildren(
        ...written(comment.comment, this.#context).childNodes
      );
    }
    labels.show(score);
    if (this.#isMerged) {
      submit.classList.remove("apt-survey-submit-disabled");
      if (kind !== "boolean") {
        submit.tabIndex = submitTab;
      }
      return;
    }
    title.style.display = "none";
    feedback.classList.add("apt-survey-show");
    const snooze = root.querySelector<HTMLElement>(".aptr-snooze-container");
    if (snooze) {
      snooze.style.display = "none";
    }
  };
  readonly read = () => {
    const parts = this.#parts;
    return {
      comment: parts?.comment.area.value ?? "",
      contact: this.#view.asksContact
        ? (parts?.contact.input.checked ?? false)
        : null,
      labels: parts?.labels.selected() ?? [],
      selected: this.#score ?? null,
    };
  };
  readonly focus = () => {
    const [first] = this.#parts?.choices.elements ?? [];
    if (this.#score === undefined || !first) {
      focusTab(this.#parts?.root, startTab);
    } else {
      first.focus({ preventScroll: true });
    }
  };
  readonly hide = () => {
    if (this.#parts) {
      this.#parts.root.style.display = "none";
    }
  };
}
