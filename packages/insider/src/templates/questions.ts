import { isFields, isText, listOf, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { leadingNumber } from "../text.js";
import { ancestorOf, create, find, has, idPart, within } from "./dom.js";
import type { ShownTemplate } from "./shown-template.js";
import type { Slides } from "./slides.js";

/** An answer that the visitor can choose. The names are Insider's own. */
export interface QuestionOption extends Fields {
  id?: string;
  /** The visitor can write another answer. */
  other?: boolean;
  otherText?: string;
  otherTextActive?: boolean;
  redirect_page_index?: number | string;
}
export interface Question extends Fields {
  /** The page also shows a coupon code. */
  add_to_coupon?: boolean;
  error_message?: boolean | string;
  error_message_text?: string;
  id?: string;
  negative_text_page?: number | string;
  options?: QuestionOption[];
  positive_text_page?: number | string;
  rating_less?: number | string;
  rating_less_page?: number | string;
  rating_more?: number | string;
  rating_more_page?: number | string;
  required?: boolean;
  required_text?: string;
  /** The answer decides which page comes next. */
  send_via_answer?: boolean;
  type?: string;
}

const isQuestion = (value: Value): value is Question =>
  isFields(value) && listOf(value.options).every((option) => isFields(option));

export const CHECKED = "input:checked";
/** The labels right after the inputs that the visitor chose. */
export const chosenLabels = (parent: Element) =>
  within(parent, CHECKED).flatMap(({ nextElementSibling: label }) =>
    label instanceof HTMLLabelElement
      ? [label.dataset.value || label.textContent]
      : []
  );
export const valueOf = (element: Element | undefined) =>
  element instanceof HTMLInputElement ||
  element instanceof HTMLTextAreaElement ||
  element instanceof HTMLSelectElement ||
  element instanceof HTMLOptionElement
    ? element.value
    : undefined;
export const isChecked = (element: Element | undefined) =>
  element instanceof HTMLInputElement && element.checked;
const textInput = (attributes: Record<string, string>, value = "") => {
  const input = create({ ...attributes, type: "text" }, {}, "input");
  if (input instanceof HTMLInputElement) {
    input.value = value;
  }
  return input;
};

const hasOther = ({ other, otherTextActive }: QuestionOption) =>
  other === true && (otherTextActive ?? true);

/** The questions of a form and where they are on its pages. */
export const createQuestions = (
  { life, settings, wrapper }: ShownTemplate,
  slides: Slides
) => {
  const { formConfig } = settings;
  const parsed = isText(formConfig) ? parseValue(formConfig) : formConfig;
  const list = listOf(parsed).filter((entry) => isQuestion(entry));
  const others = new Map<string, string>();
  const optionInputs = 'input[id*="ins-option"]';

  const questions = {
    /** All elements with a question on the active page. */
    all: () => slides.find('.ins-element-question > [id*="ins-question"]'),
    at: (page: number | string | null | undefined) =>
      Number.isNaN(leadingNumber(page)) ? undefined : list[Number(page)],
    byId: (id: string | undefined): Question =>
      list.find((question) => question.id === id) ?? {},
    /** The question that the campaign's settings list for the active page. */
    get current() {
      return list[slides.index()];
    },
    element: () => questions.all().at(0),
    /** The box around the answers. */
    get holder() {
      return within(questions.element(), ".ins-survey-holder").at(0);
    },
    list,
    optionOf: (element: Element | undefined): QuestionOption =>
      questions.current?.options?.find(
        ({ id }) => id !== undefined && id === idPart(element)
      ) ?? {},
  };
  /** Remember what the visitor wrote as another answer. */
  const removeOther = () => {
    const input = within(questions.holder, ".ins-other-text").at(0);
    if (input) {
      const id = input.id.replace("ins-other-text-", "");
      others.set(id, valueOf(find(`#ins-other-text-${id}`)) ?? "");
      input.remove();
    }
  };
  const showOther = ({ id = "", otherText = "" }: QuestionOption) => {
    if (find(`#ins-other-text-${id}`)) {
      return;
    }
    const option = find(`#ins-option-${id}`);
    option?.parentElement?.after(
      textInput(
        {
          class: "ins-other-text",
          "data-relation": `ins-option-${id}`,
          id: `ins-other-text-${id}`,
          placeholder: otherText,
        },
        others.get(id)
      )
    );
  };
  const select = (element: Element) => {
    const option = questions.optionOf(element);
    if (hasOther(option) && isChecked(element)) {
      showOther(option);
      return;
    }
    const id = questions.all().at(0)?.id.split("-").at(-1);
    const isMultiple = questions.byId(id).type === "multiple";
    if (!isMultiple || option.other) {
      removeOther();
    }
  };
  /** Show the text field for another answer again after a page change. */
  const restoreOther = () => {
    const chosen = within(wrapper, `.ins-active-slide ${optionInputs}`).find(
      (element) => isChecked(element) && hasOther(questions.optionOf(element))
    );
    if (list.length > 0 && chosen) {
      select(chosen);
    }
  };
  document.addEventListener(
    "click",
    ({ target }) => {
      if (
        target instanceof Element &&
        wrapper.contains(target) &&
        target.matches(optionInputs)
      ) {
        select(target);
      }
    },
    { signal: life }
  );
  slides.onMove(restoreOther);
  return { questions, removeOther };
};
export type Questions = ReturnType<typeof createQuestions>["questions"];

/** Fill the lists of a template with the values that the service returned. */
export const fillDropdowns = ({ settings }: ShownTemplate) => {
  const values = new Map<string, Set<string>>();
  for (const entry of listOf(settings.options)) {
    if (isFields(entry)) {
      const id = String(entry.elementId);
      const known = values.get(id) ?? new Set();
      values.set(id, known.add(String(entry.value)));
    }
  }
  for (const [id, texts] of values) {
    const element = find(`#${CSS.escape(id)}`);
    for (const old of within(
      element,
      "option:not([disabled]),.ins-custom-option"
    )) {
      old.remove();
    }
    const box = within(element, ".ins-custom-options .ins-element-content");
    const lists = within(element, "select");
    for (const text of texts) {
      for (const parent of box) {
        const option = create({ class: "ins-custom-option" });
        option.dataset.value = text;
        option.textContent = text;
        option.removeAttribute("classname");
        parent.append(option);
      }
      for (const parent of lists) {
        parent.append(new Option(text, text));
      }
    }
  }
};
export const isChoice = (element: Element) =>
  has(element, "ins-choice-option__input");
export const choicesOf = (element: Element) =>
  ancestorOf(element, ".ins-choice-options");
