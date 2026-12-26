import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { bySequence } from "./kc-content.js";
import { drawing } from "./kc-drawings.js";
import type { Screen, Stage } from "./kc-stage.js";
import { headerOf, onPress, wordsOf } from "./kc-stage.js";

const textsOf = (value: Value) => textOf(value) ?? "";
interface Choice {
  id: string;
  name: string;
}
/** A list that opens below a button and lets people choose one or more items. */
const chooser = (
  placeholder: string,
  choices: Choice[],
  isMultiple: boolean,
  onChange: (chosen: string[]) => void,
  preset?: Choice
) => {
  let chosen: Choice[] = [];
  const button = element(
    "button",
    { "aria-expanded": "false", "aria-haspopup": "listbox", type: "button" },
    placeholder
  );
  const menu = element("div", {
    "aria-multiselectable": isMultiple ? "true" : null,
    class: "menu",
    hidden: true,
    role: "listbox",
  });
  const toggle = (isOpen: boolean) => {
    menu.hidden = !isOpen;
    button.ariaExpanded = String(isOpen);
  };
  onPress(button, () => toggle(menu.hidden === true));
  if (preset) {
    chosen = [preset];
    button.textContent = preset.name;
  }
  menu.append(
    ...choices.map((choice) => {
      const option = element(
        "button",
        {
          "aria-selected": String(choice === preset),
          role: "option",
          type: "button",
        },
        choice.name
      );
      onPress(option, () => {
        const others = chosen.filter((item) => item !== choice);
        const isAdded = !isMultiple || others.length === chosen.length;
        chosen = isMultiple ? others : [];
        if (isAdded) {
          chosen.push(choice);
        }
        for (const [index, node] of [...menu.children].entries()) {
          const item = choices[index];
          node.ariaSelected = String(
            item !== undefined && chosen.includes(item)
          );
        }
        button.textContent =
          chosen.map(({ name }) => name).join(", ") || placeholder;
        if (!isMultiple) {
          toggle(false);
          button.focus();
        }
        onChange(chosen.map(({ id }) => id));
      });
      return option;
    })
  );
  return element("div", { class: "pick" }, button, menu);
};
const personOf = ({ content }: Stage) => {
  const { email, image, name } = content.person;
  const initials = name
    .split(" ")
    .map((part) => part.slice(0, 1).toUpperCase())
    .join("");
  return element(
    "div",
    { class: "by" },
    image
      ? element("img", { alt: "", class: "face", src: image })
      : element("span", { class: "face" }, initials || "HI"),
    element("div", {}, element("div", {}, name), element("div", {}, email))
  );
};

const formOf = (stage: Stage, onSent: () => void) => {
  const { feedback } = stage.config;
  const page = fieldsOf(feedback.feedbackPage);
  const categories = bySequence(feedback.kcFeedbackCategories);
  const labelsOf = (id: string) =>
    bySequence(
      categories.find((item) => item.feedbackCategoryId === id)?.labels
    );
  const chosenLabels: string[] = [];
  const details = { category: "", labels: chosenLabels };
  const submit = element(
    "button",
    { class: "main", disabled: true, type: "submit" },
    textsOf(page.buttonLabel)
  );
  const subject = element("input", {
    "aria-label": textsOf(page.subjectPlaceholderText),
    placeholder: textsOf(page.subjectPlaceholderText),
  });
  const description = element("textarea", {
    "aria-label": textsOf(page.descriptionPlaceholderText),
    placeholder: textsOf(page.descriptionPlaceholderText),
  });
  const check = () => {
    const { category, labels } = details;
    submit.disabled =
      !category ||
      (!page.areLabelsOptional &&
        labelsOf(category).length > 0 &&
        labels.length === 0) ||
      !subject.value ||
      !description.value;
  };
  const labelPlace = element("div", { hidden: true });
  const labelsHint = textOf(page.labelsPlaceholderText) || "Select Labels";
  const onCategory = ([id = ""]: string[]) => {
    details.category = id;
    details.labels = [];
    const choices = labelsOf(id).map((label) => ({
      id: String(label.id),
      name: textsOf(label.name),
    }));
    labelPlace.hidden = choices.length === 0;
    labelPlace.replaceChildren(
      chooser(labelsHint, choices, true, (labels) => {
        details.labels = labels;
        check();
      })
    );
    check();
  };
  const options = categories.map(({ feedbackCategoryId, name }) => ({
    id: String(feedbackCategoryId),
    name: textsOf(name),
  }));
  const [preset] = page.isCategoryPreset ? options : [];
  const category = chooser(
    wordsOf(stage, "feedbackCategoryPlaceholder", "Select Category"),
    options,
    false,
    onCategory,
    preset
  );
  if (preset) {
    onCategory([preset.id]);
  }
  const form = element(
    "form",
    { class: "form" },
    category,
    labelPlace,
    subject,
    description,
    submit
  );
  form.addEventListener("input", check);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const answer: Fields = {
      ...details,
      description: description.value,
      subject: subject.value,
    };
    stage.actions.feedback(answer);
    onSent();
  });
  return element("div", { class: "scroll" }, personOf(stage), form);
};
const thanksOf = (stage: Stage, onAgain: () => void) => {
  const page = fieldsOf(stage.config.feedback.acknowledgmentPage);
  const again = element(
    "button",
    { class: "main", type: "button" },
    textsOf(page.buttonLabel)
  );
  onPress(again, onAgain);
  return element(
    "div",
    { class: "scroll thanks", role: "status" },
    page.image ? drawing("check") : null,
    element("h3", {}, textsOf(page.title)),
    element("p", {}, textsOf(page.subtitle)),
    again
  );
};
/** The form that sends feedback to the account. */
export const feedbackScreen = (stage: Stage): Screen => {
  const place = element("div", { class: "screen" });
  const showForm = () => {
    const showThanks = () => place.replaceChildren(thanksOf(stage, showForm));
    place.replaceChildren(formOf(stage, showThanks));
  };
  showForm();
  const title = wordsOf(stage, "feedbackTitle", "Feedback");
  const node = element(
    "section",
    { class: "screen" },
    headerOf(stage, title),
    place
  );
  return { kind: "feedback", node };
};
