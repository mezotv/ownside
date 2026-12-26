import { isEmail, leadingNumber } from "../text.js";
import { cleanHtml } from "./clean-html.js";
import { create, find, has, isVisible, setStyle, within } from "./dom.js";
import type { PhoneNumbers } from "./phone.js";
import { choicesOf, isChoice, valueOf } from "./questions.js";
import type { Questions } from "./questions.js";
import type { Slides } from "./slides.js";

const invalid = "ins-validation-error";
const message = ".ins-input-error-text";
const container = ".ins-choice-container";
const firstYear = 1900;

const isDynamic = (element: Element) =>
  has(element, "ins-dynamic-input") || isChoice(element);
/** Whether the field holds the visitor's birthday. */
export const isBirthday = ({ dataset }: HTMLElement) =>
  dataset.userAttributeKey === "bi" && Boolean(dataset.userAttribute);
const isDate = (element: HTMLElement) => {
  const [year = 0, month = 0, day = 0] = (valueOf(element) ?? "")
    .split("-")
    .map((part) => leadingNumber(part));
  if (isBirthday(element)) {
    const date = new Date(year, month - 1, day);
    return year >= firstYear && date <= new Date();
  }
  return Boolean(year && month && day);
};
const messageOf = (element: HTMLElement, isMissing: boolean) => {
  if (isChoice(element)) {
    return choicesOf(element)?.getAttribute("input-required-text") ?? "";
  }
  return (
    element.getAttribute(
      isMissing ? "input-required-text" : "input-error-text"
    ) ?? ""
  );
};
const placements = {
  after: (target: Element, node: Element) => target.after(node),
  append: (target: Element, node: Element) => target.append(node),
  before: (target: Element, node: Element) => target.before(node),
  prepend: (target: Element, node: Element) => target.prepend(node),
};
const isPlacement = (name: string): name is keyof typeof placements =>
  name in placements;
const place = (element: HTMLElement, box: Element) => {
  const source = isChoice(element) ? choicesOf(element) : element;
  const target = isChoice(element) ? element.closest(container) : element;
  const usual = isChoice(element) ? "append" : "after";
  const name = source?.dataset.errorTextPlacement ?? usual;
  if (!target || (isChoice(element) && within(target, message).length > 0)) {
    return;
  }
  placements[isPlacement(name) ? name : usual](target, box);
};
/** Show a message next to a field of the newer templates. */
const showMessage = (element: HTMLElement, isMissing: boolean) => {
  if (!isDynamic(element)) {
    return;
  }
  const color = element.getAttribute("validation-error-color") || "#ff0000";
  setStyle(element, { "border-color": color });
  if (within(element.parentElement, message).length > 0) {
    return;
  }
  const id = `${element.id}-error`;
  const box = create({ "aria-live": "polite", id, role: "alert" }, { color });
  box.className = "ins-input-error-text";
  const text = messageOf(element, isMissing);
  // Insider also sets the names of these properties as attributes.
  box.setAttribute("classname", box.className);
  box.setAttribute("innerhtml", text);
  box.append(cleanHtml(text));
  place(element, box);
  element.setAttribute("aria-describedby", id);
  element.setAttribute("aria-invalid", "true");
};

const isRequired = (element: Element | undefined) => {
  const question = element?.closest<HTMLElement>('[id^="ins-question"]');
  return isVisible(question) && question?.dataset.requiredQuestion === "true";
};
const reject = (element: HTMLElement) => {
  const isMissing =
    (valueOf(element) === "" &&
      element.getAttribute("input-required-text") !== "") ||
    element.textContent.trim() === "Select";
  showMessage(element, isMissing);
};
const accept = (element: HTMLElement) => {
  setStyle(element, { "border-color": "" });
  for (const old of within(element.parentElement, message)) {
    old.remove();
  }
  element.classList.remove(invalid);
  if (isChoice(element)) {
    for (const old of within(element.closest(container), message)) {
      old.remove();
    }
  }
};

const judge = (isValid: boolean, element: HTMLElement, onParent = false) => {
  if (isValid) {
    element.classList.remove(invalid);
  } else {
    (onParent ? element.parentElement : element)?.classList.add(invalid);
    reject(element);
  }
  return isValid;
};

/** Check the answers of the active page. */
export const createValidation = (
  slides: Slides,
  questions: Questions,
  phone: PhoneNumbers
) => {
  const validation = {
    accept,
    /** Whether a required question has an answer. */
    check(hasAnswer: boolean, element = questions.holder) {
      if (!isRequired(element)) {
        return true;
      }
      if (!element) {
        return false;
      }
      const hasChoice =
        has(element.parentElement, "ins-choice-option") &&
        within(
          element.parentElement?.parentElement,
          ".ins-choice-option__input:checked"
        ).length > 0;
      if (hasChoice || hasAnswer) {
        accept(element);
        return true;
      }
      element.classList.add(invalid);
      showMessage(element, false);
      return false;
    },
    checkEmail: (element: HTMLElement, onParent = false) =>
      judge(isEmail(valueOf(element)), element, onParent),
    /** Check a field by its type. An empty field is fine if it is optional. */
    checkField(
      type: string | null,
      text: string,
      isNeeded: boolean,
      element: HTMLElement
    ) {
      if (text === "" && !isNeeded) {
        return true;
      }
      switch (type) {
        case "email": {
          return validation.checkEmail(element);
        }
        case "tel": {
          const country = element.getAttribute("country-code") || "TR";
          return judge(
            phone.isValid(
              text,
              country.toUpperCase(),
              element.dataset.dialCode
            ),
            element
          );
        }
        case "number":
        case "text": {
          return judge(text !== "", element);
        }
        case "date": {
          return judge(isDate(element), element);
        }
        default: {
          return false;
        }
      }
    },
    /** Whether the active page shows an error. */
    get hasErrors() {
      const [page] = slides.active();
      return (
        has(page, "ins-active-slide") &&
        within(page, `.${invalid},${message}`).length > 0
      );
    },
    isRequired,
    markMissing(element: HTMLElement) {
      element.classList.add(invalid);
      showMessage(element, false);
    },
    removeText() {
      find(`#ins-required-text-${questions.current?.id}`)?.remove();
    },
    /** Show the message of a question of the older surveys. */
    showText(isInvalid = false) {
      const { id = "" } = questions.current ?? {};
      const question = questions.byId(id);
      validation.removeText();
      if (question.required) {
        const box = create({ id: `ins-required-text-${id}` });
        box.textContent =
          (isInvalid && question.error_message
            ? question.error_message_text
            : question.required_text) ?? "";
        within(find(`#ins-question-${id}`), ".ins-survey-holder")
          .at(0)
          ?.after(box);
      }
    },
  };
  return validation;
};
export type Validation = ReturnType<typeof createValidation>;
