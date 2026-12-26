import type { Fields } from "@ownside/core/values";

import { find, has, idPart, joinText, setStyle, within } from "./dom.js";
import type { PhoneNumbers } from "./phone.js";
import { chosenLabels, isChecked, valueOf } from "./questions.js";
import type { Questions } from "./questions.js";
import type { ShownTemplate } from "./shown-template.js";
import type { Slides } from "./slides.js";
import { isBirthday } from "./validation.js";
import type { Validation } from "./validation.js";

/** One answered question in the form that Insider's service expects. */
export interface Answer extends Fields {
  id: string | null | undefined;
  options: Fields[];
}
interface AnswerDetails extends Fields {
  questionId?: string | undefined;
  questionType?: string;
}

const question = '.ins-element-question > [id*="ins-question"]';
const wrap = '[id*="ins-wrap-question"]';
const optIns = new Set([
  "email-opt-in",
  "gdpr-opt-in",
  "lead-collection-opt-in",
  "pixel-tracking-opt-in",
  "policy-opt-in",
  "sms-opt-in",
  "whatsapp-opt-in",
]);
/** User attributes that Insider knows by name. */
const knownAttributes = new Set("email tel na su bi ge ag la ci co".split(" "));
const errorOffset = 28;

const kindOf = (element: HTMLElement | null | undefined) =>
  element?.getAttribute("input-type") ||
  element?.dataset.inputType ||
  element?.getAttribute("type") ||
  "";
/** A field that fills another attribute counts as a plain field of its type. */
const inputTypeOf = (element: HTMLElement, structure: string | null) => {
  const kind = kindOf(element) || kindOf(element.parentElement);
  const { userAttribute, userAttributeKey: key } = element.dataset;
  const isOther =
    userAttribute === "true" &&
    key &&
    knownAttributes.has(kind) &&
    kind !== key;
  return (isOther && structure) || kind;
};
/** Birthdays are sent as noon, so that no time zone changes the day. */
export const toNoon = (text: string) => {
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    return text;
  }
  date.setUTCHours(12, 0, 0, 0);
  return date.toISOString();
};
const near = (parent: Element | null) =>
  [...(parent?.parentElement?.children ?? [])].filter(
    (sibling) => sibling !== parent && has(sibling, "ins-phone-country-code")
  );

export const phoneTextOf = (element: HTMLElement, phone: PhoneNumbers) => {
  const own = near(element);
  const labels = own.length > 0 ? own : near(element.parentElement);
  const code =
    joinText(labels.flatMap((label) => within(label, "i"))) ||
    element.dataset.dialCode ||
    "";
  const country = element.getAttribute("country-code") ?? "";
  return phone.format(valueOf(element) ?? "", code, country);
};

/** The value of a field that fills a user attribute. */
const attributeOf = (field: HTMLElement) => {
  if (has(field, "ins-choice-options")) {
    const labels = chosenLabels(field);
    return field.getAttribute("inputtype") === "single-choice-options"
      ? labels.join(",")
      : labels;
  }
  const dropdown = field.closest(`${wrap} [data-question-type="dropdown"]`);
  return dropdown
    ? valueOf(within(dropdown, "select option:checked")[0])?.trim()
    : valueOf(field);
};

const questionOf = (element: Element) => idPart(element.closest(question));
/** Move the country list next to a phone field that shows an error. */
const moveCountries = (element: HTMLElement, isValid: boolean) => {
  const box = element.closest(".ins-selectable-element");
  const error = within(box, ".ins-input-error-text").at(0);
  const list = within(box, ".ins-phone-country-code");
  if (isValid) {
    for (const item of list) {
      item.removeAttribute("style");
    }
  } else {
    const height = error?.offsetHeight ?? 0;
    setStyle(list, { top: `${-errorOffset - height}px` });
  }
};

/** Collect what the visitor enters on the pages of a form. */
export const createAnswers = (
  {
    exportsAll,
    phone,
    questions,
    removeOther,
    slides,
    validation,
  }: {
    /** Send every checkbox, not only those that the visitor checked. */
    exportsAll: boolean;
    phone: PhoneNumbers;
    questions: Questions;
    /** Remove the text field for another answer. */
    removeOther: () => void;
    slides: Slides;
    validation: Validation;
  },
  { wrapper }: ShownTemplate
) => {
  let answers: Answer[] = [];

  const requirementOf = (id: string | undefined) => {
    const own = questions.element()?.dataset.requiredQuestion;
    const inner = within(
      find(`#ins-question-${id}`),
      "[data-required-question]"
    ).at(0)?.dataset.requiredQuestion;
    return own || (inner && inner === "true");
  };
  const add = (elements: HTMLElement[], details: AnswerDetails) => {
    const { questionId, questionType, ...more } = details;
    const current = questions.element();
    const id = questionId || idPart(current);
    const answer: Answer = {
      id,
      options: elements.map((element) => {
        const other = find(`[data-relation="${element.id}"]`);
        return {
          id: idPart(element),
          text: valueOf(other ?? element),
          type: element.dataset.answerType,
          ...more,
        };
      }),
      questionId,
      required_question: requirementOf(questionId),
      text: joinText(
        questions
          .all()
          .flatMap((element) =>
            within(
              element,
              `div[id="ins-question-text-${id}"],.ins-question-title`
            )
          )
      ).trim(),
      type: questionType || current?.dataset.questionType,
    };
    const known = answers.find((entry) => entry.id === id);
    if (known) {
      known.options = answer.options;
    } else {
      answers.push(answer);
    }
  };
  const inHolder = (selector: string) => within(questions.holder, selector);

  const addField = (element: HTMLElement) => {
    const type = element.getAttribute("type");
    let text = valueOf(element) ?? "";
    if (type === "tel" && text !== "") {
      text = phoneTextOf(element, phone);
    } else if (type === "date" && isBirthday(element)) {
      text = toNoon(text);
    }
    add([element], {
      id: idPart(element, 3),
      inputType: inputTypeOf(element, type),
      questionId: questionOf(element),
      questionType: "text",
      text,
      type: "text",
    });
  };
  const saveFields = () => {
    const kinds = ["text", "email", "tel", "phone", "number", "date"];
    const inputs = kinds.map((kind) => `input[type="${kind}"]`).join(",");
    for (const element of slides.find(inputs)) {
      const type = element.getAttribute("type");
      const text = valueOf(element) ?? "";
      const isNeeded = element.dataset.requiredQuestion === "true";
      validation.accept(element);
      const isValid =
        validation.check(!(isNeeded && text.trim() === ""), element) &&
        validation.checkField(type, text, isNeeded, element);
      if (isValid) {
        addField(element);
      }
      if (type === "tel") {
        moveCountries(element, isValid);
      }
    }
  };
  const addCheckbox = (element: HTMLElement, text: string | undefined) =>
    add([element], {
      id: idPart(element, 3),
      inputType: kindOf(element),
      questionId: questionOf(element),
      questionType: "text",
      text,
      type: "checkbox",
    });
  const addCheckboxes = () => {
    if (!exportsAll) {
      for (const element of slides.find('input[type="checkbox"]:checked')) {
        addCheckbox(element, element.dataset.optionText);
      }
      return;
    }
    const visible = slides
      .find(".ins-element-question")
      .filter((element) => element.getClientRects().length > 0)
      .flatMap((element) => within(element, 'input[type="checkbox"]'));
    for (const element of visible) {
      const isOptIn = optIns.has(element.dataset.inputType ?? "");
      const agreement = isChecked(element) ? "true" : "Null";
      addCheckbox(element, isOptIn ? agreement : element.dataset.optionText);
    }
  };
  const saveCheckboxes = () => {
    const boxes = slides.find(
      'input[type="checkbox"]:not([data-save-exception="true"]),.ins-choice-option__input'
    );
    for (const element of boxes) {
      if (validation.check(isChecked(element), element)) {
        addCheckboxes();
        validation.removeText();
      }
    }
  };
  const addChoice = (chosen: HTMLElement[], content: HTMLElement) => {
    const structure = content.getAttribute("inputtype");
    const isList =
      structure === "single-choice-options" ||
      structure === "multi-choice-options";
    const id = questionOf(content);
    add([content], {
      id,
      inputType: inputTypeOf(content, structure),
      questionId: id,
      questionType: "text",
      text: isList
        ? chosenLabels(content).join(",")
        : chosen.map((element) => valueOf(element) ?? "").join(","),
      type: "select",
    });
  };
  const saveDropdowns = () => {
    for (const box of slides.find(`${wrap} [data-question-type="dropdown"]`)) {
      const chosen = within(box, "select option:checked");
      const text = valueOf(chosen[0])?.trim() ?? "";
      const [input] = within(box, ".ins-dynamic-input");
      const [content] = within(input, ".ins-element-content");
      const isNeeded = content?.dataset.requiredQuestion === "true";
      if (
        input &&
        content &&
        validation.checkField("text", text, isNeeded, input)
      ) {
        addChoice(chosen, content);
        validation.accept(input);
      }
    }
  };
  const saveChoices = () => {
    for (const box of slides.find(
      `${wrap} .ins-choice-element__question[data-question-type="choice"]`
    )) {
      const [content] = within(box, ".ins-dynamic-input .ins-element-content");
      if (content) {
        addChoice(within(box, ".ins-choice-option__input:checked"), content);
      }
    }
  };

  /** Save an answer of the older surveys, or show that it is missing. */
  const keep = (isAnswered: boolean, task: () => void) => {
    if (validation.check(isAnswered)) {
      task();
      validation.removeText();
    } else {
      validation.showText();
    }
  };
  const radios = () => inHolder('input[type="radio"]:checked');
  const saveSingle = () => {
    const [chosen] = radios();
    const field =
      chosen?.dataset.otherOption === "true"
        ? find(`#ins-other-text-${idPart(chosen)}`)
        : chosen;
    keep(field !== undefined && valueOf(field) !== "", () => {
      add(radios(), { type: "radio" });
      removeOther();
    });
  };
  const saveMultiple = () => {
    const chosen = inHolder('input[type="checkbox"]:checked');
    const other = questions
      .all()
      .flatMap((element) => within(element, ".ins-other-text"))
      .at(0);
    const { holder } = questions;
    const isComplete = !other || valueOf(other)?.trim() !== "";
    if (validation.check(chosen.length > 0) && isComplete) {
      add(chosen, { questionType: "checkboxes", type: "checkbox" });
      validation.removeText();
      if (holder) {
        validation.accept(holder);
      }
    } else {
      validation.showText();
      if (holder) {
        validation.markMissing(holder);
      }
    }
  };
  const saveLinear = () => {
    const chosen = radios();
    keep(chosen.length > 0, () => add(chosen, { type: "radio" }));
  };
  const saveDropdown = () => {
    const chosen = inHolder("select option:checked");
    keep(chosen.length > 0, () => add(chosen, { type: "select" }));
  };
  const saveEmail = () => {
    const [field] = inHolder('input[type="email"]');
    if (!field || !validation.check(valueOf(field)?.trim() !== "")) {
      validation.showText();
    } else if (
      !validation.checkEmail(field, true) &&
      validation.isRequired(field)
    ) {
      validation.showText(true);
    } else {
      field.parentElement?.classList.remove("ins-validation-error");
      add([field], { questionType: "text", type: "text" });
      validation.removeText();
    }
  };
  const saveDate = () => {
    const [field] = inHolder('input[type="date"]');
    const [own] = inHolder('input[ins-date="true"]');
    keep(valueOf(field) !== "", () => {
      const [first, second, year] = (valueOf(own) ?? "").split("/");
      const text = field
        ? (valueOf(field) ?? "")
        : [year, first, second].map(String).join("-");
      const id = idPart(field ?? own);
      const names = ["select-year", "select-month", "select-day"];
      add(
        text.split("-").map((part, index) => {
          const input = document.createElement("input");
          input.id = `ins-date-${id}`;
          input.value = part;
          input.dataset.answerType = names[index] ?? "select-year";
          return input;
        }),
        {}
      );
    });
  };
  const saveShort = () => {
    const [field] = inHolder('input[type="text"]');
    if (field && validation.check(valueOf(field)?.trim() !== "")) {
      field.parentElement?.classList.remove("ins-validation-error");
      add([field], { questionType: "text", type: "text" });
      validation.removeText();
    } else {
      validation.showText(true);
    }
  };
  const saveText = () => {
    const [field] = slides.find("textarea");
    if (field) {
      add([field], {
        id: idPart(field, 3),
        questionId: questionOf(field),
        text: valueOf(field),
        type: "textarea",
      });
    }
  };
  const savePage = () => {
    saveFields();
    saveCheckboxes();
    saveDropdowns();
    saveChoices();
  };
  const savers = new Map<string, () => void>([
    ["checkbox", savePage],
    ["checkboxes", savePage],
    ["date", saveDate],
    ["dropdown", saveDropdown],
    ["email", saveEmail],
    [
      "feedback",
      () => {
        saveLinear();
        saveText();
      },
    ],
    ["linear", saveLinear],
    ["multiple", saveMultiple],
    ["shortAnswer", saveShort],
    ["single", saveSingle],
    ["text", savePage],
  ]);
  return {
    add(answer: Answer) {
      answers.push(answer);
    },
    all: () => answers,
    /** What the visitor entered into the fields that fill user attributes. */
    attributes(): Fields {
      const fields = within(
        wrapper,
        '.ins-dynamic-input[data-user-attribute="true"],.ins-custom-dropdown-container .ins-element-content[data-user-attribute="true"],.ins-choice-container .ins-choice-options[data-user-attribute="true"]'
      );
      return Object.fromEntries(
        fields.flatMap((field) => {
          const { userAttributeKey: key = "" } = field.dataset;
          const value = attributeOf(field);
          const isSent =
            value !== "" &&
            value !== undefined &&
            key !== field.getAttribute("input-type");
          const text = key === "bi" ? toNoon(String(value)) : value;
          return isSent ? [[key.replace(/^c_/u, ""), text]] : [];
        })
      );
    },
    reset() {
      answers = [];
    },
    save(type: string | undefined, element: HTMLElement) {
      if (type === "yes-no") {
        add([element], {
          questionType: "text",
          text: element.textContent.trim(),
          type: "text",
        });
      } else {
        savers.get(type ?? "")?.();
      }
    },
  };
};
export type Answers = ReturnType<typeof createAnswers>;
