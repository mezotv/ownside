import { isFormToken } from "@ownside/core/forms";

import { textOfElement } from "./dom.js";
import { longestName, shorten } from "./limits.js";

const longestText = 64;
const mask = "****";
/** The site uses these values to protect its own requests. */
const isGuard = (element: Element) =>
  (element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement) &&
  isFormToken(element);
/** The visible value of an element. Text is the fallback. */
export const shownValue = (element: Element) => {
  if (isGuard(element)) {
    return mask;
  }
  if (element instanceof HTMLInputElement) {
    if (element.type === "password") {
      return mask;
    }
    return ["checkbox", "radio"].includes(element.type)
      ? element.checked
      : element.value;
  }
  if (element instanceof HTMLSelectElement) {
    return element.options[element.selectedIndex]?.text;
  }
  return textOfElement(element);
};
const inputs = (type: string, name: string) => [
  ...document.querySelectorAll<HTMLInputElement>(
    `input[type=${type}][name=${name}]`
  ),
];
const checkboxValue = ({ checked, name }: HTMLInputElement) => {
  const group = inputs("checkbox", name);
  return group.length > 1
    ? group
        .filter((input) => input.checked)
        .map(({ value }) => value)
        .join(",")
    : String(checked);
};
const radioValue = ({ checked, name }: HTMLInputElement) => {
  const selected = inputs("radio", name).find((input) => input.checked);
  if (!selected) {
    return String(checked);
  }
  const label =
    selected.id && document.querySelector(`label#${selected.id}`)?.textContent;
  return label || selected.value;
};
const inputValue = (input: HTMLInputElement) => {
  switch (input.type) {
    case "date":
    case "email": {
      return input.validity.valid ? input.value : null;
    }
    case "password": {
      return mask;
    }
    case "checkbox": {
      return checkboxValue(input);
    }
    case "radio": {
      return radioValue(input);
    }
    default: {
      return input.value;
    }
  }
};
const optionValue = ({ options, selectedIndex }: HTMLSelectElement) => {
  const option = options[selectedIndex];
  if (!option?.value) {
    return null;
  }
  const isPlaceholder =
    /^\W/u.test(option.value) && option.value === option.innerHTML;
  return isPlaceholder ? null : option.value;
};
/** The value that a form field would submit. */
export const fieldValue = (element: Element) => {
  if (isGuard(element)) {
    return mask;
  }
  if (element instanceof HTMLInputElement) {
    return inputValue(element);
  }
  if (element instanceof HTMLTextAreaElement) {
    return element.value.slice(0, longestText);
  }
  return element instanceof HTMLSelectElement ? optionValue(element) : "N/A";
};
export const tidy = <Item>(value: Item | string) =>
  Object.prototype.toString.call(value) === "[object String]"
    ? shorten(String(value).trim(), longestName)
    : value;
