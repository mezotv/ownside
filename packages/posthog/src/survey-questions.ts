import { element } from "@ownside/widget/dom";

import type { Answer } from "./survey-answers.js";
import { shuffle } from "./survey-flow.js";
import type { LengthRule, SurveyQuestion } from "./survey-model.js";
import { createActions, describe, ratingPictures } from "./survey-parts.js";
import { isMissing, isText, leadingNumber, textOf } from "./values.js";
import type { Properties } from "./values.js";

export interface QuestionOptions {
  appearance: Properties;
  hidesLink: boolean;
  index: number;
  initial: Answer | undefined;
  onBack: (() => void) | undefined;
  onSubmit: (answer: Answer) => void;
  question: SurveyQuestion;
}
export interface QuestionView {
  /** What the visitor has entered but not sent. A link leaves nothing to keep. */
  draft?: () => Answer | undefined;
  focus?: () => void;
  nodes: HTMLElement[];
}

const heading = (question: SurveyQuestion, control?: string) => {
  const { description, hasPlainDescription, text, type } = question;
  const title =
    type === "open"
      ? element("label", { class: "survey-question", for: control }, text)
      : element("h3", { class: "survey-question" }, text);
  return element(
    "div",
    { class: "question-header" },
    title,
    description
      ? describe(
          "survey-question-description",
          description,
          hasPlainDescription
        )
      : undefined
  );
};
const container = (...children: (HTMLElement | undefined)[]) =>
  element("div", { class: "question-container" }, ...children);
const skipOf = ({ onSubmit, question }: QuestionOptions) =>
  question.optional ? () => onSubmit(null) : undefined;

const isWithin = (
  length: number,
  shortest: LengthRule | undefined,
  longest: LengthRule | undefined
) =>
  length >= (shortest?.limit ?? 0) &&
  length <= (longest?.limit ?? Number.POSITIVE_INFINITY);
const characters = (count: number) =>
  `${count} ${count === 1 ? "character" : "characters"}`;
const lengthHint = ({ longest, shortest }: SurveyQuestion) => {
  const most = longest?.limit;
  const least = shortest && shortest.limit > 1 ? shortest.limit : undefined;
  if (least && most) {
    return `Enter ${least}-${most} characters`;
  }
  if (least) {
    return `Enter at least ${characters(least)}`;
  }
  return most ? `Maximum ${characters(most)}` : undefined;
};

const openQuestion = (options: QuestionOptions): QuestionView => {
  const { appearance, index, initial, onBack, onSubmit, question } = options;
  const { buttonText, longest, shortest } = question;
  const id = `surveyQuestion${index}`;
  const area = element("textarea", {
    id,
    maxlength: longest?.limit,
    minlength: shortest?.limit,
    placeholder: textOf(appearance.placeholder),
    rows: 4,
  });
  area.value = isText(initial) ? initial : "";
  const isReady = () => {
    const { length } = area.value.trim();
    return length > 0 && isWithin(length, shortest, longest);
  };
  const submit = () => {
    if (isReady()) {
      onSubmit(area.value.trim());
    }
  };
  const actions = createActions({
    appearance,
    label: buttonText ?? "Submit",
    onBack,
    onSkip: skipOf(options),
    onSubmit: submit,
  });
  const update = () => actions.setEnabled(isReady());
  // The page's own shortcuts must not react to what visitors type here.
  area.addEventListener("input", (event) => {
    event.stopPropagation();
    update();
  });
  area.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  });
  update();
  const hint = lengthHint(question);
  return {
    draft: () => area.value,
    focus: () => area.focus(),
    nodes: [
      container(
        heading(question, id),
        area,
        hint ? element("div", { class: "validation-hint" }, hint) : undefined
      ),
      actions.node,
    ],
  };
};

const linkQuestion = (options: QuestionOptions): QuestionView => {
  const { appearance, hidesLink, onBack, onSubmit, question } = options;
  const actions = createActions({
    appearance,
    hidesSubmit: hidesLink,
    label: question.buttonText ?? "Submit",
    link: question.link,
    onBack,
    onSubmit: () => onSubmit("link clicked"),
  });
  return {
    nodes: [container(heading(question)), actions.node],
  };
};

const lowestRating = (scale: number) => (scale === 10 ? 0 : 1);
const numberScale = (scale: number) => {
  const highest = scale === 7 || scale === 10 ? scale : 5;
  const lowest = lowestRating(highest);
  return Array.from(
    { length: highest - lowest + 1 },
    (_, index) => lowest + index
  );
};
const initialRating = (given: Answer | undefined) => {
  const first = Array.isArray(given) ? given[0] : given;
  const rating = isText(first) ? Math.trunc(leadingNumber(first)) : first;
  return isMissing(rating) || Number.isNaN(rating) ? null : rating;
};
const ratingQuestion = (options: QuestionOptions): QuestionView => {
  const { appearance, index, initial, onBack, onSubmit, question } = options;
  const { display, lowerLabel, scale, skipsButton, upperLabel } = question;
  let chosen = initialRating(initial);
  const buttons = new Map<number, HTMLButtonElement>();
  const actions = createActions({
    appearance,
    hidesSubmit: skipsButton,
    label:
      question.buttonText ?? (textOf(appearance.submitButtonText) || "Submit"),
    onBack,
    onSkip: skipOf(options),
    onSubmit: () => onSubmit(chosen),
  });
  const update = () => {
    for (const [value, button] of buttons) {
      button.classList.toggle("rating-active", value === chosen);
      button.setAttribute("aria-pressed", String(value === chosen));
    }
    actions.setEnabled(chosen !== null);
  };
  const add = (value: number, place: number, kind: string, content: Node) => {
    const button = element(
      "button",
      {
        "aria-label": `Rate ${value}`,
        class: `ratings-${kind} question-${index}-rating-${place}`,
        type: "button",
      },
      content
    );
    button.addEventListener("click", () => {
      chosen = value;
      update();
      if (skipsButton) {
        onSubmit(value);
      }
    });
    buttons.set(value, button);
  };
  const isThumbs = display === "emoji" && scale === 2;
  const row = element("div", {
    class: `rating-options-${display ?? "number"}`,
  });
  if (display === "emoji") {
    row.classList.toggle("rating-options-emoji-2", isThumbs);
    for (const [place, picture] of ratingPictures(scale).entries()) {
      add(place + 1, place, "emoji", picture);
    }
  } else if (display === "number") {
    for (const value of numberScale(scale)) {
      add(value, value, "number", document.createTextNode(String(value)));
    }
    row.style.gridTemplateColumns = `repeat(${scale - lowestRating(scale) + 1}, minmax(0, 1fr))`;
  }
  row.append(...buttons.values());
  update();
  const labels = element(
    "div",
    { class: "rating-text" },
    element("div", {}, lowerLabel),
    element("div", {}, upperLabel)
  );
  return {
    draft: () => chosen,
    nodes: [
      container(
        heading(question),
        element(
          "div",
          { class: "rating-section" },
          element("div", { class: "rating-options" }, row),
          isThumbs ? undefined : labels
        )
      ),
      actions.node,
    ],
  };
};

const orderChoices = ({ choices, hasOpenChoice, shuffles }: SurveyQuestion) => {
  if (!shuffles) {
    return choices;
  }
  const last = hasOpenChoice ? choices.slice(-1) : [];
  return [...shuffle(choices.slice(0, choices.length - last.length)), ...last];
};
/** What the visitor picked, and the text of the choice that accepts one. */
interface Picked {
  choices: string[];
  other: string | undefined;
}
const readPicked = (
  given: Answer | undefined,
  known: readonly string[]
): Picked => {
  const texts = Array.isArray(given) ? given : [given].filter(isText);
  return {
    choices: texts.filter((text) => known.includes(text)),
    other: texts.find((text) => !known.includes(text)),
  };
};
const focusDelay = 75;
const choiceQuestion = (options: QuestionOptions): QuestionView => {
  const { appearance, index, initial, onBack, onSubmit, question } = options;
  const isSingle = question.type === "single_choice";
  const choices = orderChoices(question);
  let picked = readPicked(initial, choices);
  const isInstant = question.skipsButton && isSingle && !question.hasOpenChoice;
  const isReady = () =>
    picked.other === undefined
      ? picked.choices.length > 0
      : picked.other.trim() !== "";
  const read = (): Answer => {
    const { choices: known, other } = picked;
    if (isSingle) {
      return other ?? known[0] ?? null;
    }
    return other === undefined ? known : [...known, other];
  };
  const submit = () => {
    if (isReady()) {
      onSubmit(read());
    }
  };
  const actions = createActions({
    appearance,
    hidesSubmit: isInstant,
    label: question.buttonText ?? "Submit",
    onBack,
    onSkip: skipOf(options),
    onSubmit: submit,
  });
  const boxes = new Map<string, HTMLInputElement>();
  let openBox: HTMLInputElement | undefined;
  let openText: HTMLInputElement | undefined;
  const update = () => {
    for (const [choice, box] of boxes) {
      box.checked = picked.choices.includes(choice);
    }
    if (openBox && openText) {
      openBox.checked = picked.other !== undefined;
      openText.value = picked.other ?? "";
    }
    actions.setEnabled(isReady());
  };
  const pick = (choice: string) => {
    if (isSingle) {
      picked = { choices: [choice], other: undefined };
    } else {
      const has = picked.choices.includes(choice);
      picked.choices = has
        ? picked.choices.filter((item) => item !== choice)
        : [...picked.choices, choice];
    }
    update();
    if (isInstant) {
      onSubmit(choice);
    }
  };
  const toggleOther = () => {
    const isOn = picked.other === undefined;
    picked = {
      choices: isSingle ? [] : picked.choices,
      other: isOn ? "" : undefined,
    };
    update();
    if (isOn) {
      setTimeout(() => openText?.focus(), focusDelay);
    }
  };
  const createBox = (id: string, onChange: () => void) => {
    const box = element("input", {
      id,
      name: `surveyQuestion${index}`,
      type: isSingle ? "radio" : "checkbox",
    });
    box.addEventListener("change", onChange);
    return box;
  };
  const createText = (id: string, choice: string) => {
    const text = element("input", {
      "aria-label": `${choice} - please specify`,
      id,
      name: `question${index}Open`,
      type: "text",
    });
    text.addEventListener("input", (event) => {
      event.stopPropagation();
      picked.other = text.value;
      update();
    });
    text.addEventListener("click", (event) => {
      event.stopPropagation();
      if (picked.other === undefined) {
        toggleOther();
      }
    });
    text.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && isReady()) {
        event.preventDefault();
        submit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        picked.other = undefined;
        update();
      }
    });
    return text;
  };
  const labels = choices.map((choice, place) => {
    const id = `surveyQuestion${index}Choice${place}`;
    const isOpen = question.hasOpenChoice && place === choices.length - 1;
    const box = createBox(id, isOpen ? toggleOther : () => pick(choice));
    const line = element(
      "div",
      { class: "response-choice" },
      box,
      element("span", {}, choice)
    );
    if (!isOpen) {
      boxes.set(choice, box);
      return element("label", {}, line);
    }
    openBox = box;
    openText = createText(`${id}Open`, choice);
    return element("label", { class: "choice-option-open" }, line, openText);
  });
  update();
  return {
    draft: read,
    nodes: [
      container(
        heading(question),
        element(
          "fieldset",
          { class: "multiple-choice-options limit-height" },
          element(
            "legend",
            { class: "sr-only" },
            isSingle ? "Select one" : "Select all that apply"
          ),
          ...labels
        )
      ),
      actions.node,
    ],
  };
};

const views = new Map([
  ["link", linkQuestion],
  ["multiple_choice", choiceQuestion],
  ["open", openQuestion],
  ["rating", ratingQuestion],
  ["single_choice", choiceQuestion],
]);
/** Show one question with the controls that its type needs. */
export const createQuestion = (options: QuestionOptions) =>
  views.get(options.question.type)?.(options);
