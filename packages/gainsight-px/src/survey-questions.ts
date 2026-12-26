import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import { createComment, limitText } from "./survey-comment.js";
import {
  box,
  createContact,
  createSurveySnooze,
  createTitle,
  focusTab,
  labelOf,
  onPress,
  paint,
  show,
  writeNumber,
  written,
} from "./survey-parts.js";
import type { SurveyContext, SurveyStep } from "./survey-parts.js";
import type { StepView } from "./survey-score.js";
import { assignTabs, firstTab } from "./tabbing.js";

export interface QuestionOptions {
  context: SurveyContext;
  fields: Fields;
  number: number;
  onSubmit: () => void;
  view: StepView;
}
const byOrder = (one: Fields, other: Fields) =>
  Number(one.sequenceNumber) - Number(other.sequenceNumber);

/** The last line of a question: a button to put it off and one to send it. */
const drawFooter = (
  { context, fields, view }: QuestionOptions,
  tab: number,
  onSubmit: () => void
) => {
  const snooze = createSurveySnooze(fields, context, tab);
  const submitTab = snooze ? tab + 1 : tab;
  const usual = view.isLast ? "Done" : "Next";
  const submit = box(
    "apt-survey-submit",
    [],
    labelOf(fields.buttonText, usual)
  );
  paint(submit, fields, "submitButton");
  submit.tabIndex = submitTab;
  submit.setAttribute("role", "button");
  onPress(submit, onSubmit, context);
  const footer = box("px-survey-page-footer", [snooze?.container, submit]);
  return { end: submitTab + 1, footer, submit };
};
/** One of several answers, where choosing another takes the first one back. */
const createRadio = (
  name: string,
  value: string,
  tab: number,
  content: HTMLElement,
  className: string,
  onPick: (value: string) => void,
  signal: AbortSignal
) => {
  const input = document.createElement("input");
  input.type = "radio";
  input.setAttribute("value", value);
  input.name = name;
  input.placeholder = "";
  input.className = "";
  input.tabIndex = tab;
  const label = document.createElement("label");
  label.className = className;
  label.append(input, content);
  label.addEventListener("click", () => onPick(value), { signal });
  return { input, label };
};

/** A question with answers to choose from. */
export const createChoiceStep = (options: QuestionOptions): SurveyStep => {
  const { context, fields, view } = options;
  const { content } = context.engagement;
  const { maxSelectionNumber: most, minSelectionNumber: least } = fields;
  const isSingle = most === 1 && least === 1;
  let choices: string[] = [];
  let { number } = options;
  let next = firstTab;
  let root: HTMLElement | undefined;
  const contact = createContact(view.asksContact, context.engagement);
  const tooMany = box(
    "apt-error-message apt-max-choices",
    [],
    limitText(
      content.maxAnswersValidationText,
      "maxSelectionNumber",
      most,
      "You can only select a maximum of # answer(s)"
    )
  );
  const tooFew = box(
    "apt-error-message apt-min-choices",
    [],
    limitText(
      content.minAnswersValidationText,
      "minSelectionNumber",
      least,
      "Please select at least # answer(s)"
    )
  );
  const isValid = () => {
    const isMissing = Boolean(least) && choices.length < Number(least);
    show(tooFew, isMissing);
    return !isMissing;
  };
  const choose = (input: HTMLInputElement, id: string) => {
    if (most && input.checked && choices.length >= Number(most)) {
      input.checked = false;
      show(tooMany, true);
    } else {
      show(tooMany, false);
      show(tooFew, false);
    }
    const others = choices.filter((item) => item !== id);
    choices = input.checked ? [...others, id] : others;
  };
  const drawBox = ({ id, text }: Fields) => {
    const isStyled = String(text).includes("px-multi-survey-answer");
    const answer = written(
      text,
      context,
      isStyled ? undefined : "apt-multi-survey-answer"
    );
    const label = box("apt-survey-multi-choice-label", [answer]);
    label.setAttribute("for", String(id));
    label.setAttribute("aria-hidden", "true");
    const input = document.createElement("input");
    input.className = "apt-survey-multi-choice-checkbox";
    // PX writes the word itself. Styles of an account can depend on it.
    input.setAttribute("value", "undefined");
    input.type = "checkbox";
    input.id = String(id);
    input.name = "multi-choices-radio";
    input.tabIndex = next;
    input.setAttribute("aria-label", answer.textContent ?? "");
    input.addEventListener("change", () => choose(input, String(id)), {
      signal: context.signal(),
    });
    next = assignTabs(answer, next + 1);
    return box("apt-survey-multi-choices-radio", [
      box("apt-survey-multi-choice-input-wrapper", [input]),
      label,
    ]);
  };
  const drawRadio = ({ id, text }: Fields) => {
    const answer = written(
      text,
      context,
      "apt-survey-multi-choice-radio-label"
    );
    const tab = assignTabs(answer, next);
    next = tab + 1;
    return createRadio(
      `apt-trigger-radio-${String(fields.id)}`,
      String(id),
      tab,
      answer,
      "apt-survey-multi-choice-radio",
      (value) => {
        choices = [value];
      },
      context.signal()
    ).label;
  };
  const drawAnswers = () => {
    const answers = listOf(fields.answers)
      .map((item) => fieldsOf(item))
      .toSorted(byOrder);
    const children = isSingle
      ? [
          box(
            "apt-survey-multi-choice-radio-answers",
            answers.map((answer) => drawRadio(answer))
          ),
        ]
      : answers.map((answer) => drawBox(answer));
    if (isSingle) {
      next += answers.length;
    }
    return box(
      `apt-survey-multi-choices-wrapper apt-survey-multi-choices-wrapper-${answers.length} apt-survey-answer-wrapper px-survey-answer-wrapper px-survey-multi-answer-wrapper`,
      children
    );
  };
  return {
    draw: () => {
      const title = createTitle(
        fields,
        written(
          fields.question,
          context,
          "apt-survey-multi-title apt-survey-title"
        ),
        "apt-survey-multi-choices-title-wrapper",
        number
      );
      next = assignTabs(title, firstTab);
      const answers = drawAnswers();
      const { end, footer } = drawFooter(options, next, () => {
        if (isValid()) {
          options.onSubmit();
        }
      });
      next = end;
      root = box("apt-survey-multi-choices-step", [
        title,
        answers,
        box("apt-error-message-wrapper", [tooMany, tooFew]),
        contact.wrapper,
        footer,
      ]);
      root.id = `step-${String(fields.id)}`;
      return root;
    },
    endTab: () => next,
    fields,
    focus: () => focusTab(root, firstTab),
    hide: () => {
      root?.style.setProperty("display", "none");
    },
    id: String(fields.id),
    isValid,
    number: () => number,
    read: () => ({
      choices,
      contact: view.asksContact ? contact.input.checked : null,
    }),
    renumber: (value) => {
      number = value;
      writeNumber(root, value);
    },
    type: "MULTIPLE_CHOICE_QUESTION",
  };
};

/** A question that people answer in their own words. */
export const createTextStep = (options: QuestionOptions): SurveyStep => {
  const { context, fields, view } = options;
  const { viewType } = context.engagement.content;
  const isBar = viewType === "BAR";
  let { number } = options;
  let next = firstTab;
  let root: HTMLElement | undefined;
  let comment: ReturnType<typeof createComment> | undefined;
  const contact = createContact(view.asksContact, context.engagement);
  const isValid = () => comment?.check() ?? false;
  return {
    draw: () => {
      const title = createTitle(
        fields,
        written(
          fields.question,
          context,
          "apt-survey-open-text-title apt-survey-title"
        ),
        "apt-survey-open-text-title-wrapper",
        number
      );
      const tab = assignTabs(title, firstTab);
      comment = createComment(fields, context);
      comment.area.tabIndex = tab;
      contact.input.tabIndex = tab + 1;
      const field = box("bottom-feedback-container", [
        comment.area,
        comment.message,
        viewType === "DIALOG" ? contact.wrapper : undefined,
      ]);
      const { end, footer, submit } = drawFooter(options, tab + 2, () => {
        if (isValid()) {
          options.onSubmit();
        }
      });
      next = end;
      field.classList.toggle("bottom-feedback-container-bar", isBar);
      submit.classList.toggle("apt-survey-submit-bar", isBar);
      root = box("apt-survey-open-text-step", [
        title,
        box(
          "apt-feedback-text-wrapper apt-survey-answer-wrapper px-survey-answer-wrapper px-survey-feedback-answer-wrapper",
          [field, isBar ? box("", [contact.wrapper]) : undefined]
        ),
        footer,
      ]);
      root.id = `step-${String(fields.id)}`;
      return root;
    },
    endTab: () => next,
    fields,
    focus: () => focusTab(root, firstTab),
    hide: () => {
      root?.style.setProperty("display", "none");
    },
    id: String(fields.id),
    isValid,
    number: () => number,
    read: () => ({
      comment: comment?.area.value ?? "",
      contact: view.asksContact ? contact.input.checked : null,
    }),
    renumber: (value) => {
      number = value;
      writeNumber(root, value);
    },
    type: "OPEN_TEXT",
  };
};

const buttonWidth = 39;
/** A row of numbers between two limits of the account. */
export const createRatingStep = ({
  context,
  fields,
  number: start,
}: QuestionOptions): SurveyStep => {
  const least = Number(fields.minAnswer);
  const count = Math.max(Number(fields.maxAnswer) - least + 1, 0);
  let number = start;
  let next = firstTab;
  let root: HTMLElement | undefined;
  let selected: string | undefined;
  const drawNumbers = () => {
    let current: HTMLElement | undefined;
    const radios = Array.from({ length: count }, (_, index) => {
      const content = document.createElement("span");
      content.className = "apt-survey-dynamic-rating-radio-label";
      content.textContent = String(least + index);
      content.style.borderRadius = `${String(fields.buttonsBorderRadius)}px`;
      const pick = (value: string) => {
        selected = value;
        // The click on a label comes before the browser checks its button.
        const checked = radios.find(({ input }) => input.checked)?.label;
        if (current) {
          paint(current, fields, "buttons");
        }
        current = checked;
        if (checked) {
          paint(checked, fields, "selectedButtons", "buttonsBorderRadius");
        }
      };
      return createRadio(
        `apt-trigger-radio-${String(fields.id)}`,
        String(least + index),
        next + index,
        content,
        "apt-survey-dynamic-rating-radio px-survey-rating-button",
        pick,
        context.signal()
      );
    });
    next += count;
    for (const { label } of radios) {
      paint(label, fields, "buttons");
    }
    return box(
      "apt-survey-dynamic-rating-radio-answers",
      radios.map(({ label }) => label)
    );
  };
  return {
    draw: () => {
      const title = createTitle(
        fields,
        written(
          fields.titleHtml,
          context,
          "apt-survey-title apt-survey-dynamic-rating-title"
        ),
        "apt-survey-dynamic-rating-wrapper",
        number
      );
      next = assignTabs(title, firstTab);
      const legend = box(
        "apt-survey-dynamic-rating-labels-wrapper",
        [fields.notSatisfiedHtml, fields.satisfiedHtml].map(
          (html) => written(html, context).firstChild ?? undefined
        )
      );
      if (context.engagement.content.orientation === "PORTRAIT") {
        legend.style.maxWidth = "100%";
        legend.style.width = `${buttonWidth * count - 8}px`;
      }
      root = box("apt-survey-dynamic-rating-step", [
        title,
        box(
          "apt-survey-dynamic-rating-answers-wrapper apt-survey-answer-wrapper px-survey-answer-wrapper px-survey-rating-answer-wrapper",
          [drawNumbers(), legend]
        ),
      ]);
      root.id = `step-${String(fields.id)}`;
      return root;
    },
    endTab: () => next,
    fields,
    focus: () => focusTab(root, firstTab),
    hide: () => {
      root?.style.setProperty("display", "none");
    },
    id: String(fields.id),

    number: () => number,
    read: () => ({ labels: [], selected }),
    renumber: (value) => {
      number = value;
      writeNumber(root, value);
    },
    type: "DYNAMIC_RATING_STEP",
  };
};

/** A text without a question, such as a word of thanks at the end. */
export const createContentStep = ({
  context,
  fields,
  onSubmit,
  view,
}: QuestionOptions): SurveyStep => {
  const start = firstTab + 1;
  let next = start;
  let root: HTMLElement | undefined;
  return {
    draw: () => {
      const text = labelOf(fields.buttonText, view.isLast ? "Close" : "Next");
      const title = written(fields.html, context, "apt-survey-title");
      next = assignTabs(title, start);
      const close = box("apt-survey-close-button", [
        box("apt-survey-close-text", [], text),
      ]);
      close.tabIndex = next;
      close.setAttribute("role", "button");
      close.setAttribute("aria-label", text);
      paint(close, fields, "closeButton");
      onPress(close, onSubmit, context);
      root = box("apt-survey-step", [title, close]);
      root.id = `step-${String(fields.id)}`;
      return root;
    },
    endTab: () => next,
    fields,
    focus: () => focusTab(root, start),
    hide: () => {
      root?.style.setProperty("display", "none");
    },
    id: String(fields.id),
    read: () => ({}),
    type: textOf(fields.type) ?? "CONTENT",
  };
};
