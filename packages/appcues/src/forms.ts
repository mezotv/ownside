import { isPresent } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { node } from "./nodes.js";

export interface FormField {
  customReportingLabel: string | null;
  fieldId: string;
  formFieldIndex: number;
  label: string;
  maxSelection: string | null;
  minSelection: string | null;
  required: boolean;
  validation: string | null;
  value: string | null;
}
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const controls = (root: ParentNode) => [
  ...root.querySelectorAll<Control>("input, textarea, select"),
];
const isChoice = ({ type }: Control) => type === "checkbox" || type === "radio";
const isTicked = (control: Control) =>
  "checked" in control && Boolean(control.checked);

const valueOf = (used: Control[]) =>
  used.length > 1
    ? used.map(({ value }) => value).join(" ")
    : used[0]?.value || null;
const labelOf = (field: HTMLElement, frame: HTMLElement) => {
  const text = field.querySelector(".field-label label")?.textContent;
  if (text && text.trim() !== "*") {
    return text;
  }
  const [, kind = ""] = (frame.getAttribute("class") ?? "").split(" ");
  const name = kind.replace("form-field-", "");
  const isRating =
    name.includes("radio") && frame.querySelector(".rating-options");
  return `${isRating ? name.replace("radio", "rating") : name}-${String(field.dataset.fieldId)}`;
};
const readField = (field: HTMLElement, formFieldIndex: number): FormField => {
  const frame = field.querySelector<HTMLElement>(".form-field") ?? field;
  const used = controls(field).filter(
    (control) => !isChoice(control) || isTicked(control)
  );
  const own = field.dataset.fieldId ?? "";
  const named = Object.hasOwn(field.dataset, "formField")
    ? undefined
    : used[0]?.name;
  const reporting = frame.dataset.customReportingLabel;
  return {
    customReportingLabel:
      reporting && reporting !== "undefined" ? reporting : null,
    fieldId: named || own,
    formFieldIndex,
    label: labelOf(field, frame),
    maxSelection: frame.dataset.maxSelection ?? null,
    minSelection: frame.dataset.minSelection ?? null,
    required: frame.dataset.appcuesRequired === "true",
    validation: frame.dataset.appcuesValidation ?? null,
    value: valueOf(used),
  };
};
export const readForm = (root: ParentNode) => ({
  fields: [
    ...root.querySelectorAll<HTMLElement>(
      "form.step-action-form .field[data-field-id]"
    ),
  ].map(readField),
  id:
    root.querySelector<HTMLElement>("form.step-action-form")?.dataset.formId ??
    null,
});
export type FormContent = ReturnType<typeof readForm>;

const phone =
  /^(?!(?<zeros>0)\k<zeros>+$)(?:\+?\d{1,3}[ .-]?)?\(?\d{3}\)?(?<gap>[ .-]?)\d{3}\k<gap>\d{4}$/u;
const rules = new Map<string, [RegExp, string]>([
  ["date", [/^\d{4}(?:-\d{1,2}){2}$/u, "Please enter a valid date."]],
  [
    "email",
    [
      /^[\w%+.-]+@[\d.A-Za-z-]+\.[A-Za-z]{2,}$/u,
      "This field should be an email address.",
    ],
  ],
  ["number", [/^\d+$/u, "This field should be a number."]],
  ["tel", [phone, "This field should be a phone number."]],
  [
    "url",
    [
      /^(?:https?:\/\/)?[\d.a-z-]+\.[.a-z]{2,6}(?:\/[^\s?#]*)?(?:\?[^\s#]*)?(?:#\S*)?$/u,
      "This field should be a URL.",
    ],
  ],
]);
const selectionProblem = (field: FormField) => {
  if (!field.value) {
    return;
  }
  const chosen = field.value.split(" ").length;
  const least = Number(field.minSelection ?? Number.NaN);
  const most = Number(field.maxSelection ?? Number.NaN);
  if (!field.required && chosen > most) {
    return `Select a maximum of ${most} items`;
  }
  return (least > chosen && least > 0) || chosen > most
    ? `Select between ${least} and ${most} items`
    : undefined;
};
const problemsOf = (field: FormField) => {
  const messages: string[] = [];
  if (field.required && !field.value) {
    messages.push("This field is required.");
  }
  if (field.validation === "checkbox") {
    const problem = selectionProblem(field);
    return problem ? [...messages, problem] : messages;
  }
  const [pattern, message] = rules.get(field.validation ?? "") ?? [];
  const valid = !pattern || pattern.test(field.value ?? "");
  // An optional date that is empty is reported too, as in Appcues' own form.
  const applies =
    field.validation === "date"
      ? !field.value && !field.required
      : Boolean(field.value) || field.required;
  if (!valid && message && applies) {
    messages.push(message);
  }
  return messages;
};
/** The messages by field. Without entries the form can be sent. */
export const validate = (fields: FormField[]) =>
  new Map(
    fields
      .map((field): [string, string[]] => [field.fieldId, problemsOf(field)])
      .filter(([, messages]) => messages.length > 0)
  );

/** A field as Appcues receives it. */
export const describeField = (field: FormField): Fields => ({
  customReportingLabel: field.customReportingLabel,
  fieldId: field.fieldId,
  fieldRequired: field.required,
  fieldType: field.validation,
  formFieldIndex: field.formFieldIndex,
  label: field.label,
  value: field.value,
});
const slug = (label: string) =>
  label
    .toLowerCase()
    .replaceAll(/\s+/gu, "-")
    .replaceAll(/[^\w-]+/gu, "")
    .replaceAll(/--+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
/** The answers as properties of the visitor. */
export const profileOf = (fields: FormField[]): Fields =>
  Object.fromEntries(
    fields.map(({ label, value }) => [`_appcuesForm_${slug(label)}`, value])
  );

const fieldFrame = (root: ParentNode, id: string) =>
  [...root.querySelectorAll<HTMLElement>(".form-field")].find(
    (frame) =>
      frame.closest<HTMLElement>("[data-field-id]")?.dataset.fieldId === id ||
      frame.querySelector(".label-display")?.getAttribute("for") === id
  );
const firstControl = (frame: Element) =>
  frame.querySelector<HTMLElement>(
    ".form-control, .rating-options, .field-options input"
  );
/** Show what is wrong below each field, and go to the first problem. */
export const showProblems = (
  root: ParentNode,
  problems: Map<string, string[]>
) => {
  for (const frame of root.querySelectorAll<HTMLElement>(".form-field")) {
    frame.classList.remove("appcues-error");
    frame.querySelector("ul.messages")?.remove();
    const control = frame.querySelector(".form-control");
    if (control && "value" in control && control.value) {
      control.setAttribute("value", String(control.value));
    }
  }
  let first: HTMLElement | null = null;
  for (const [id, messages] of problems) {
    const frame = fieldFrame(root, id);
    if (!frame) {
      continue;
    }
    frame.classList.add("appcues-error");
    const names = messages.map((_, index) => `error-for-${id}-${index}`);
    const control = frame.querySelector(".field-controls > *");
    control?.setAttribute("aria-invalid", "true");
    control?.setAttribute(
      "aria-describedby",
      names.map((name) => `${name} `).join("")
    );
    frame.append(
      node(
        "ul",
        { class: "messages" },
        ...messages.map((message, index) =>
          node("li", {}, node("span", { id: names[index] }, message))
        )
      )
    );
    first ??= firstControl(frame);
  }
  first?.focus();
};

const limitSelection = (options: HTMLInputElement[], most: number) => {
  const update = () => {
    const full = options.filter(({ checked }) => checked).length >= most;
    for (const option of options) {
      option.disabled = full && !option.checked;
    }
  };
  for (const option of options) {
    option.addEventListener("change", update);
  }
};
const wireRating = (options: HTMLElement) => {
  options.tabIndex = 0;
  const items = [...options.children].filter(
    (item): item is HTMLElement => "focus" in item
  );
  const move = (index: number) =>
    items[(index + items.length) % items.length]?.focus();
  for (const [index, item] of items.entries()) {
    item.tabIndex = 0;
    item.setAttribute("role", "radio");
    item.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") {
        event.stopPropagation();
        item.querySelector("input")?.click();
      } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        move(index + 1);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        move(index - 1);
      }
    });
  }
};
const restore = (frame: Element, value: string) => {
  const control = frame.querySelector(".form-control");
  if (control && "value" in control) {
    control.value = value;
    control.setAttribute("value", value);
  }
  for (const option of frame.querySelectorAll<HTMLInputElement>(
    ".field-options input"
  )) {
    option.checked = option.value === value;
  }
};

const wireChoices = (frame: HTMLElement, label: string | null) => {
  const choices = frame.querySelector<HTMLElement>(".field-options");
  const group = choices ?? frame.querySelector<HTMLElement>(".rating-options");
  if (!group) {
    return;
  }
  group.setAttribute("role", group.dataset.typeRole ?? "radiogroup");
  if (label) {
    group.setAttribute("aria-labelledby", `label-${label}`);
  }
  if (group.classList.contains("rating-options")) {
    wireRating(group);
  }
  if (!choices) {
    return;
  }
  const options = [...choices.querySelectorAll("input")];
  const most = Number(frame.dataset.maxSelection);
  if (most > 0) {
    limitSelection(options, most);
  }
  for (const option of options) {
    option.parentElement?.addEventListener("keypress", ({ key }) => {
      if (key === "Enter") {
        option.click();
      }
    });
  }
};
/** Give the fields of account content their roles, keys and earlier values. */
export const wireForm = (
  root: ParentNode,
  earlier: FormField[],
  submit: () => void
) => {
  for (const frame of root.querySelectorAll<HTMLElement>(".form-field")) {
    const display = frame.querySelector(".label-display");
    const id = display?.getAttribute("for") ?? null;
    if (display) {
      display.id = `label-${String(id)}`;
    }
    const control = frame.querySelector(".form-control");
    control?.setAttribute("aria-invalid", "false");
    if (control && id) {
      control.id = id;
    }
    wireChoices(frame, id);
    const value = earlier.find(({ fieldId }) => fieldId === id)?.value;
    if (isPresent(value)) {
      restore(frame, value);
    }
  }
  for (const form of root.querySelectorAll<HTMLElement>("form")) {
    form.addEventListener("submit", (event) => event.preventDefault());
    form.addEventListener("keypress", (event) => {
      const { target } = event;
      if (event.key !== "Enter" || !target || !("closest" in target)) {
        return;
      }
      // SAFETY: Only elements have a `closest` method.
      const source = target as Element;
      if (
        source.matches("textarea, input[type=radio], input[type=checkbox]") ||
        source.closest(".rating-options, .rating-option")
      ) {
        return;
      }
      event.preventDefault();
      submit();
    });
  }
  root.querySelector<HTMLElement>(".form-control")?.focus();
};
