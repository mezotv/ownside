import { memberOf } from "@ownside/core/forms";

import {
  ancestor,
  cleanLabel,
  isList,
  labelFor,
  labelReader,
  plainName,
} from "./collected-labels.js";

/** An answer that a visitor gave in a form that HubSpot does not own. */
export interface CollectedField {
  attributes: Record<string, string>;
  label: string;
  name: string;
  type: string;
  value: string;
}
export interface CollectedForm {
  action: string | null;
  className: string | null;
  classes: string;
  fields: CollectedField[];
  id: string | null;
  selector: string;
}

type Answer = HTMLInputElement | HTMLTextAreaElement;
const skipped = new Set([
  "submit",
  "button",
  "hidden",
  "radio",
  "password",
  "reset",
  "image",
]);
const states = new Set(["sent", "invalid", "failed", "spam"]);

const keyOf = (element: Answer | HTMLSelectElement) => {
  const { id, name, parentNode, type } = element;
  if (isList(name)) {
    return parentNode?.textContent ?? "";
  }
  return (
    name || (id ? `#${id}` : `${type}-${Math.floor(100 * Math.random() + 1)}`)
  );
};
const attributesOf = (element: Element) =>
  Object.fromEntries(
    [...element.attributes]
      .filter(({ name }) =>
        /^(?:autocomplete|placeholder|data-leadin|data-hs-cf)/iu.test(name)
      )
      .map(({ name, value }) => [name, value])
  );
const answerOf = (element: Answer) => {
  if (element.type === "checkbox" && element instanceof HTMLInputElement) {
    return element.checked ? "Checked" : "Not Checked";
  }
  return element.type === "file"
    ? element.value.replace("C:\\fakepath\\", "")
    : element.value;
};
const chosenText = (element: HTMLSelectElement) => {
  const chosen = [...element.options]
    .filter(({ selected, textContent }) => selected && textContent)
    .map(({ textContent }) => textContent);
  return element.multiple ? chosen.join(", ") : (chosen[0] ?? "");
};

const fieldsIn = (form: Element) => {
  const read = labelReader(form);
  const fields: Record<string, CollectedField> = {};
  // SAFETY: Each selector below names the elements of its type.
  const find = <Found extends Element>(selector: string) =>
    memberOf(form, "querySelectorAll").call(
      form,
      selector
    ) as NodeListOf<Found>;
  for (const element of find<Answer>("input,textarea")) {
    if (!skipped.has(element.type) && element.style.display !== "none") {
      fields[keyOf(element)] = {
        attributes: attributesOf(element),
        label: read(element),
        name: element.name,
        type: element.type,
        value: answerOf(element),
      };
    }
  }
  for (const element of find<HTMLSelectElement>("select")) {
    const value = chosenText(element);
    if (value) {
      fields[keyOf(element)] = {
        attributes: attributesOf(element),
        label: read(element),
        name: plainName(element.name),
        type: "select",
        value,
      };
    }
  }
  for (const element of find<HTMLInputElement>('input[type="radio"]')) {
    if (element.checked) {
      const value = read(element);
      const legend = ancestor(form, element, "fieldset")?.querySelector(
        "legend"
      );
      fields[element.name.replace(/\[\]$/u, "")] = {
        attributes: attributesOf(element),
        label: legend
          ? cleanLabel(legend.textContent)
          : cleanLabel(labelFor(form, element, "name")) || read(element),
        name: element.name,
        type: element.type,
        value,
      };
    }
  }
  return Object.values(fields);
};

/** Read an attribute, also where a field hides the members of its form. */
export const attributeOf = (form: Element, name: string) =>
  memberOf(form, "getAttribute").call(form, name);

/** A selector for the form that stays the same between visits. */
const selectorOf = (form: Element) => {
  const action = attributeOf(form, "action") ?? "";
  const id = attributeOf(form, "id");
  if (action.includes("squarespace.com")) {
    const [first] = memberOf(form, "querySelectorAll").call(
      form,
      "input,textarea,select,button"
    );
    const match = /^[^_]+_(?<number>[\d_]+)/u.exec(first?.id ?? "");
    return match?.groups?.number
      ? `#squarespace_${match.groups.number}`
      : "#SquarespaceForm";
  }
  if (action.startsWith("/fsg?")) {
    return `${location.hostname}${location.pathname}`;
  }
  if (id?.startsWith("hsForm")) {
    return `#${id.split("_").slice(0, 2).join("_")}`;
  }
  return id === null || id.startsWith("iphorm") ? "" : `#${id}`;
};
const classesOf = (form: Element) => {
  const className = attributeOf(form, "class");
  if (!className) {
    return "";
  }
  if (!className.includes("wpcf7-form")) {
    return `.${className}`.split(" ").join(", .");
  }
  return `.${className}`
    .split(" ")
    .filter((name) => name && !states.has(name))
    .join(", .");
};

/** Read the answers of a form the way HubSpot does. */
export const scanForm = (form: Element): CollectedForm => ({
  action: attributeOf(form, "action"),
  className: attributeOf(form, "class"),
  classes: classesOf(form),
  fields: fieldsIn(form),
  id: attributeOf(form, "id"),
  selector: selectorOf(form),
});
