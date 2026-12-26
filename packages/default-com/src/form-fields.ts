import type { Fields } from "@ownside/core/values";

import {
  controlsOf,
  formDetails,
  idOf,
  isArea,
  isButton,
  isInput,
  isSecret,
  isSelect,
  shadowOf,
  submittersOf,
  withAncestors,
} from "./form-dom.js";
import type { Control } from "./form-dom.js";
import { isCollectable, isTechnical } from "./names.js";

interface FieldOption {
  label: string;
  value: string;
}
/** A field as the catalog describes it. */
export interface CatalogField {
  fieldOrder: number;
  inputType: string | null;
  label: string | null;
  name: string;
  options: FieldOption[] | null;
  placeholder: string | null;
  required: boolean;
  type: string;
}
export interface FormCatalog {
  fields: CatalogField[];
  formIdentifier: string | null;
  formName: string | null;
  formType: string;
}

/** Fields in the format of requests. */
export const asRecords = (fields: CatalogField[]): Fields[] =>
  fields.map(({ options, ...field }) => ({
    ...field,
    options: options?.map((option) => ({ ...option })) ?? null,
  }));

const silent = new Set(["button", "file", "image", "submit"]);
const longestName = 100;
const read = (text: string | null | undefined) => text?.trim() || undefined;
/** The text of an element without the values of the fields in it. */
const ownText = (element: Element) => {
  const copy = element.cloneNode(true);
  if (!("querySelectorAll" in copy)) {
    return;
  }
  const inner = element.querySelectorAll("input, select, textarea");
  let text = element.textContent ?? "";
  for (const { textContent } of inner) {
    text = textContent ? text.replace(textContent, "") : text;
  }
  return read(text);
};
const treeOf = (element: Element) => shadowOf(element) ?? element.ownerDocument;
const referenced = (element: Element) => {
  const ids = element.getAttribute("aria-labelledby")?.split(/\s+/u) ?? [];
  const texts = ids
    .filter(Boolean)
    .map((id) =>
      read(treeOf(element).querySelector(`#${CSS.escape(id)}`)?.textContent)
    )
    .filter(Boolean);
  return texts.length > 0 ? texts.join(" ") : undefined;
};
const labelOf = (control: Control, form: HTMLFormElement) => {
  if (control.id) {
    const selector = `label[for="${CSS.escape(control.id)}"]`;
    const label =
      form.querySelector(selector) ?? treeOf(control).querySelector(selector);
    if (label?.textContent) {
      return label.textContent.trim();
    }
  }
  const around = control.closest("label");
  return (
    (around && ownText(around)) ||
    control.getAttribute("aria-label")?.trim() ||
    referenced(control) ||
    null
  );
};
/** The question of a group of choices. */
const groupLabel = (control: Control) => {
  const group = control.closest("fieldset");
  if (!group) {
    return;
  }
  const names = [
    ...group.querySelectorAll("input[name], textarea[name], select[name]"),
  ]
    .map((node) => node.getAttribute("name"))
    .filter(Boolean);
  if (names.length === 0 || names.some((name) => name !== control.name)) {
    return;
  }
  const legend = [...group.children].find(
    ({ localName }) => localName === "legend"
  );
  return (legend && ownText(legend)) || referenced(group);
};
export const isChoice = (control: Control): control is HTMLInputElement =>
  isInput(control) && (control.type === "checkbox" || control.type === "radio");
const optionsOf = (control: Control, form: HTMLFormElement) => {
  if (isSelect(control)) {
    const options = [...control.options].map(({ textContent, value }) => ({
      label: textContent.trim(),
      value,
    }));
    return options.length > 0 ? options : null;
  }
  if (!isChoice(control)) {
    return null;
  }
  const group = controlsOf(form)
    .filter(isChoice)
    .filter(({ name, type }) => name === control.name && type === control.type);
  return group.length > 1
    ? group.map((item) => ({
        label: labelOf(item, form) || item.value,
        value: item.value,
      }))
    : null;
};
export const inputTypeOf = (control: Control) => {
  if (isInput(control)) {
    return control.type;
  }
  return isSelect(control) && control.multiple ? "select-multiple" : null;
};
/** Whether the catalog and the submissions of a form include a field. */
const isListed = (control: Control, isLegacy: boolean) =>
  Boolean(control.name) &&
  !(isInput(control) && silent.has(control.type)) &&
  !isSecret(control) &&
  (isCollectable(control.name) || (isLegacy && isTechnical(control.name)));

const listFields = (form: HTMLFormElement, isLegacy: boolean) => {
  const fields = new Map<string, CatalogField>();
  for (const [fieldOrder, control] of controlsOf(form).entries()) {
    const { name } = control;
    const known = fields.get(name);
    const inputType = inputTypeOf(control);
    const isBetter = known?.inputType === "hidden" && inputType !== "hidden";
    if (isListed(control, isLegacy) && (!known || isBetter)) {
      const options = optionsOf(control, form);
      const question =
        options && isChoice(control) ? groupLabel(control) : undefined;
      fields.set(name, {
        fieldOrder,
        inputType,
        label: question ?? labelOf(control, form),
        name,
        options,
        placeholder:
          ((isInput(control) || isArea(control)) && control.placeholder) ||
          null,
        required: control.required,
        type: control.localName,
      });
    }
  }
  return [...fields.values()];
};

const headings = "h1, h2, h3, h4";
const title = (element: Element | undefined) => {
  const text = read(element?.textContent);
  return text && text.length < longestName ? text : undefined;
};
const names = new WeakMap<HTMLFormElement, string | undefined>();
const findName = (form: HTMLFormElement) => {
  const inside = title(form.querySelector(headings) ?? undefined);
  if (inside) {
    return inside;
  }
  const before = [
    form.previousElementSibling,
    form.previousElementSibling?.previousElementSibling,
  ].filter((node) => node !== null && node !== undefined);
  const heading = before.find((node) => node.matches(headings));
  const buttons = submittersOf(form)
    .filter(({ type }) => type === "submit")
    .map((button) => (isButton(button) ? button.textContent : button.value))
    .map((text) => read(text))
    .find((text) => text && text.length < longestName);
  return title(heading) ?? buttons;
};
export const nameOf = (form: HTMLFormElement) => {
  if (!names.has(form)) {
    names.set(form, findName(form));
  }
  return (
    form.dataset.formName ||
    names.get(form) ||
    form.getAttribute("name") ||
    idOf(form) ||
    undefined
  );
};

const endsWith = (host: string, sites: string[]) =>
  sites.some((site) => host === site || host.endsWith(`.${site}`));
export { endsWith as isHostOf };
/** Read the address in a form's markup. A relative one has no host. */
const actionHost = (form: HTMLFormElement) => {
  const { form_action: action } = formDetails(form);
  return form.getAttribute("action") && URL.canParse(action)
    ? new URL(action).hostname
    : "";
};
export type FormKind = "html" | "hubspot" | "marketo" | "pardot";
/** Which service made a form. Its own events report submissions. */
export const kindOf = (form: HTMLFormElement): FormKind => {
  const id = idOf(form);
  const className = form.getAttribute("class") ?? "";
  const host = actionHost(form);
  if (
    id.startsWith("hsForm_") ||
    /\bhs-form\b/iu.test(className) ||
    endsWith(host, ["hsforms.com", "hubspot.com"]) ||
    form.querySelector('[name="hs_context"]')
  ) {
    return "hubspot";
  }
  if (
    id.startsWith("mktoForm_") ||
    /\bmktoForm\b/iu.test(className) ||
    endsWith(host, ["marketo.com", "mktoweb.com"]) ||
    form.querySelector('[name="munchkinId"], [id^="Mkto"]')
  ) {
    return "marketo";
  }
  return endsWith(host, ["pardot.com"]) ||
    form.getAttribute("name")?.includes("pardot") ||
    id.includes("pardot") ||
    form.querySelector('[name*="pardot"]')
    ? "pardot"
    : "html";
};

/** Describe a form without its answers. */
export const catalogOf = (
  form: HTMLFormElement,
  identify: (form: HTMLFormElement, fields: CatalogField[]) => string
): FormCatalog => {
  const fields = listFields(form, false);
  return {
    fields,
    formIdentifier: identify(form, fields) || null,
    formName: nameOf(form) ?? null,
    formType: kindOf(form),
  };
};
export const fieldsOfForm = (form: HTMLFormElement) => listFields(form, false);
/** Older catalogs contain technical fields. */
export const legacyFields = (form: HTMLFormElement) =>
  controlsOf(form).some(({ name }) => isTechnical(name))
    ? listFields(form, true)
    : undefined;

const isShown = (element: Element) =>
  withAncestors(element).every(
    (node) =>
      !node.hasAttribute("hidden") &&
      (!["iframe", element.localName].includes(node.localName) ||
        node.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }))
  );
/** Fields that a visitor could fill in now. */
export const openControls = (form: HTMLFormElement) =>
  controlsOf(form).filter(
    (control) =>
      !control.matches(":disabled") &&
      control.type !== "reset" &&
      isListed(control, false)
  );
export const isUsable = (control: Control) =>
  control.type !== "hidden" &&
  (isShown(control) ||
    ((isSelect(control) || isChoice(control)) &&
      [...(control.labels ?? [])].some(isShown)));

export const describeForm = (form: HTMLFormElement): Fields => ({
  form_name: nameOf(form),
  ...formDetails(form),
});
