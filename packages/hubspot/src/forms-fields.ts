import type { Fields } from "@ownside/core/values";

import { formatDay } from "./forms-calendar.js";
import { countryChoices, dialCodeOf } from "./forms-countries.js";
import { decodeText, isBlank } from "./forms-field.js";
import type {
  FormChoice,
  FormEntry,
  FormProblem,
  FormValue,
} from "./forms-field.js";
import { fill } from "./forms-texts.js";
import type { FormTexts } from "./forms-texts.js";
import type { View, ViewChild } from "./forms-view.js";

/** What fields need from their form. */
export interface FieldHost {
  act: (entry: FormEntry, info: FormProblem) => void;
  blur: (entry: FormEntry) => void;
  calendar: (entry: FormEntry, isOpen: boolean) => View;
  change: (entry: FormEntry, value: FormValue) => void;
  chooseCountry: (entry: FormEntry, country: string) => void;
  countryOf: (entry: FormEntry) => string | undefined;
  focus: (entry: FormEntry) => void;
  isInvalid: (entry: FormEntry) => boolean;
  isOpen: (entry: FormEntry) => boolean;
  key: string;
  openCalendar: (entry: FormEntry, isOpen: boolean) => void;
  options: Fields;
  pressDate: (entry: FormEntry, event: KeyboardEvent) => void;
  prepare: (element: HTMLElement, changed: () => void) => void;
  texts: FormTexts;
}
type Attributes = NonNullable<View["attributes"]>;

const completions = new Map([
  ["address", "address-line1"],
  ["city", "address-level2"],
  ["company", "organization"],
  ["country", "country-name"],
  ["email", "email"],
  ["fax", "fax"],
  ["firstname", "given-name"],
  ["jobtitle", "organization-title"],
  ["lastname", "family-name"],
  ["mobilephone", "tel"],
  ["phone", "tel"],
  ["salutation", "honorific-prefix"],
  ["state", "address-level1"],
  ["zip", "postal-code"],
]);
const star: View = {
  attributes: { class: "hs-form-required" },
  children: ["*"],
  tag: "span",
};
// SAFETY: The listeners below only run on controls that carry a value.
const controlOf = ({ target }: Event) => target as HTMLInputElement;
export const names = (...parts: (string | false | undefined)[]) =>
  parts.filter(Boolean).join(" ");
const textIn = (value: FormValue) =>
  Array.isArray(value) ? value.join(";") : String(value ?? "");
const hintOf = ({ field }: FormEntry, label: string, more = "") =>
  `${decodeText(field.placeholder || more)}${field.required && !label ? "*" : ""}`;

const errorClass = (host: FieldHost, entry: FormEntry) =>
  host.isInvalid(entry) && String(host.options.errorClass ?? "invalid error");
/** Attributes and listeners that all controls share. */
const control = (
  host: FieldHost,
  entry: FormEntry,
  attributes: Attributes,
  read: (event: Event) => FormValue
): View => {
  const { field } = entry;
  const change = (event: Event) => {
    const next = read(event);
    // Browsers repeat the last input as a change when the visitor moves on.
    if (event.type === "input" || next !== entry.value) {
      host.change(entry, next);
    }
  };
  return {
    attributes: {
      autocomplete: completions.get(field.name),
      class: names("hs-input", errorClass(host, entry)),
      id: `${field.id}-${host.key}`,
      name: field.id,
      required: field.required,
      ...attributes,
    },
    mounted: (element) =>
      host.prepare(element, () => {
        element.dispatchEvent(new Event("input"));
      }),
    on: {
      blur: (event) => {
        host.change(entry, read(event));
        host.blur(entry);
      },
      change,
      focus: () => host.focus(entry),
      input: change,
    },
    tag: "input",
    value: textIn(entry.value),
  };
};
const textField = (
  host: FieldHost,
  entry: FormEntry,
  label: string,
  attributes: Attributes = {}
) =>
  control(
    host,
    entry,
    {
      inputmode: entry.field.name === "website" ? "url" : "text",
      placeholder: hintOf(entry, label),
      type: "text",
      ...attributes,
    },
    (event) => controlOf(event).value
  );
const numberField = (host: FieldHost, entry: FormEntry, label: string) => {
  const view = textField(host, entry, label, {
    inputmode: "decimal",
    type: "number",
  });
  return {
    ...view,
    on: {
      ...view.on,
      keydown: (event: Event) => {
        // SAFETY: Browsers send keyboard events under this name.
        if ((event as KeyboardEvent).key.toLowerCase() === "e") {
          event.preventDefault();
        }
      },
      // Turning the wheel would change the number by accident.
      wheel: (event: Event) => controlOf(event).blur(),
    },
  };
};
const choices = (
  options: readonly FormChoice[],
  first: string
): readonly View[] => [
  {
    attributes: { disabled: true, value: "" },
    children: [first],
    key: "first",
    tag: "option",
  },
  ...options.map(({ label, value }) => ({
    attributes: { value },
    children: [decodeText(label)],
    key: value,
    tag: "option",
  })),
];
const selectField = (
  host: FieldHost,
  entry: FormEntry,
  label: string
): View => ({
  ...control(
    host,
    entry,
    {
      class: names(
        "hs-input",
        errorClass(host, entry),
        isBlank(entry.value) && "is-placeholder"
      ),
    },
    (event) => controlOf(event).value
  ),
  children: choices(
    entry.field.choices,
    hintOf(entry, label, host.texts.text("defaultSelectOptionLabel"))
  ),
  tag: "select",
});
const plainQuotes = (html: string) =>
  html.replaceAll(/[\u2018\u2019]/gu, "'").replaceAll(/[\u201C\u201D]/gu, '"');
interface Box {
  index?: number;
  isChecked: boolean;
  kind: string;
  label: string;
  read: (event: Event) => FormValue;
  type: "checkbox" | "radio";
  value: string;
}
const box = (
  host: FieldHost,
  entry: FormEntry,
  { index, isChecked, kind, label, read, type, value }: Box
): View => {
  const id = `${entry.field.id}${index ?? ""}-${host.key}`;
  let isNoted = isChecked;
  const apply = (event: Event) => {
    const isNow = controlOf(event).checked;
    if (isNow !== isNoted) {
      isNoted = isNow;
      host.change(entry, read(event));
    }
  };
  return {
    attributes: { class: `hs-form-${kind}-display`, for: id },
    children: [
      {
        attributes: {
          class: "hs-input",
          id,
          name: entry.field.id,
          type,
          value,
        },
        checked: isChecked,
        mounted: (element) =>
          host.prepare(element, () => {
            element.dispatchEvent(new Event("change"));
          }),
        on: {
          blur: () => host.blur(entry),
          change: apply,
          click: (event) => {
            // Moving the focus draws again, which would undo a choice not yet noted.
            apply(event);
            controlOf(event).focus();
            host.focus(entry);
          },
        },
        tag: "input",
      },
      { html: plainQuotes(label), tag: "span" },
    ],
    tag: "label",
  };
};
const choiceField = (host: FieldHost, entry: FormEntry): View => {
  const { field, value } = entry;
  const type = field.fieldType === "checkbox" ? "checkbox" : "radio";
  const columns = field.metaData.get("numColumns");
  return {
    attributes: {
      class: names(
        "inputs-list multi-container",
        columns && `inline-list inline-list-${columns}`,
        errorClass(host, entry)
      ),
      role: "checkbox",
    },
    children: field.choices.map((choice, index) => ({
      attributes: { class: `hs-form-${type}`, role: type },
      children: [
        box(host, entry, {
          index,
          isChecked: Array.isArray(value)
            ? value.some((item) => item === choice.value)
            : value === choice.value,
          kind: type,
          label: choice.label,
          read: (event) => controlOf(event).value,
          type,
          value: choice.value,
        }),
      ],
      key: choice.value,
      tag: "li",
    })),
    tag: "ul",
  };
};
const flagField = (host: FieldHost, entry: FormEntry, label: string): View => ({
  attributes: { class: "inputs-list" },
  children: [
    {
      attributes: { class: "hs-form-booleancheckbox" },
      children: [
        box(host, entry, {
          isChecked: String(entry.value) === "true",
          kind: "booleancheckbox",
          label: `${label}${entry.field.required ? '<span class="hs-form-required">*</span>' : ""}`,
          read: (event) => controlOf(event).checked,
          type: "checkbox",
          value: "true",
        }),
      ],
      tag: "li",
    },
  ],
  tag: "ul",
});
const fileField = (host: FieldHost, entry: FormEntry): View => {
  const {
    on,
    value: _value,
    ...view
  } = control(
    host,
    entry,
    {
      autocomplete: undefined,
      class: "hs-input",
      multiple: entry.field.isMultiple,
      size: 30,
      type: "file",
    },
    (event) => [...(controlOf(event).files ?? [])]
  );
  return {
    ...view,
    on: {
      blur: () => host.blur(entry),
      change: on?.change,
      focus: on?.focus,
    },
  };
};
const hiddenField = (host: FieldHost, entry: FormEntry): View => {
  const view = control(
    host,
    entry,
    {
      autocomplete: undefined,
      class: "hs-input",
      required: undefined,
      type: "hidden",
      value: textIn(entry.value),
    },
    (event) => controlOf(event).value
  );
  return { ...view, on: { change: view.on?.change, input: view.on?.input } };
};
const hasTouch = () => {
  try {
    document.createEvent("TouchEvent");
    return true;
  } catch {
    return false;
  }
};
const dateField = (host: FieldHost, entry: FormEntry): View => {
  const { field } = entry;
  const value = textIn(entry.value);
  if (hasTouch()) {
    const view = textField(host, entry, "", {
      autocomplete: undefined,
      inputmode: undefined,
      placeholder: undefined,
      type: "date",
    });
    return {
      attributes: { class: "hs-dateinput" },
      children: [{ ...view, on: { ...view.on, blur: () => host.blur(entry) } }],
      tag: "div",
    };
  }
  const isOpen = host.isOpen(entry);
  return {
    attributes: {
      class: names("hs-dateinput", isOpen && "hs-datepicker-open"),
    },
    children: [
      {
        attributes: {
          class: names("hs-input", errorClass(host, entry)),
          id: `${field.id}-${host.key}`,
          readonly: true,
          required: field.required,
          type: "text",
        },
        key: "shown",
        on: {
          blur: (event) => {
            // SAFETY: Browsers send focus events under this name.
            const next = (event as FocusEvent).relatedTarget as Element | null;
            if (!next?.classList.contains("pika-select")) {
              host.openCalendar(entry, false);
            }
          },
          click: () => host.openCalendar(entry, true),
          focus: () => host.openCalendar(entry, true),
          // SAFETY: Browsers send keyboard events under this name.
          keydown: (event) => host.pressDate(entry, event as KeyboardEvent),
        },
        tag: "input",
        value: formatDay(
          value,
          field.metaData.get("format"),
          field.metaData.get("separator")
        ),
      },
      {
        attributes: {
          class: "hs-input",
          name: field.id,
          type: "hidden",
          value,
        },
        key: "sent",
        tag: "input",
        value,
      },
      {
        attributes: {
          class: "hs-datepicker",
          style: "position: absolute; z-index: 10000;",
        },
        children: [host.calendar(entry, isOpen)],
        tag: "div",
      },
    ],
    tag: "div",
  };
};
const readPhone = (event: Event) =>
  controlOf(event).value.replaceAll(/\s/gu, "");
const phoneField = (host: FieldHost, entry: FormEntry, label: string): View => {
  const country = host.countryOf(entry);
  const attributes = {
    inputmode: "tel",
    placeholder: hintOf(entry, label),
    type: "tel",
  };
  if (!country) {
    return control(host, entry, attributes, readPhone);
  }
  const code = dialCodeOf(country);
  const value = textIn(entry.value);
  const rest = value.startsWith(code) ? value.slice(code.length) : value;
  const number = control(host, entry, { ...attributes, name: "" }, (event) => {
    const typed = readPhone(event);
    if (typed === code) {
      return "";
    }
    return typed.startsWith(code) ? typed : `${code}${typed}`;
  });
  return {
    attributes: { class: "hs-input hs-fieldtype-intl-phone" },
    children: [
      {
        attributes: {
          class: "hs-input",
          id: `${entry.field.id}_ext-${host.key}`,
          name: "",
          required: entry.field.required,
        },
        children: choices(countryChoices(), entry.field.required ? "*" : ""),
        on: {
          change: (event) => host.chooseCountry(entry, controlOf(event).value),
        },
        tag: "select",
        value: country,
      },
      {
        ...number,
        on: {
          ...number.on,
          // The caret stays behind the code of the country.
          keydown: (event) => {
            const input = controlOf(event);
            const start = input.selectionStart ?? 0;
            const end = input.selectionEnd ?? 0;
            if (start <= code.length || end < code.length) {
              input.setSelectionRange(
                code.length + 1,
                Math.max(code.length + 1, end)
              );
            }
          },
        },
        value: `${code} ${rest}`,
      },
      {
        attributes: {
          class: "hs-input",
          name: entry.field.id,
          type: "hidden",
          value,
        },
        key: "sent",
        tag: "input",
        value,
      },
    ],
    tag: "div",
  };
};
type Draw = (host: FieldHost, entry: FormEntry, label: string) => View;
const kinds = new Map<string, Draw>([
  ["booleancheckbox", flagField],
  ["checkbox", choiceField],
  ["date", dateField],
  [
    "email",
    (host, entry, label) =>
      textField(host, entry, label, { inputmode: "email", type: "email" }),
  ],
  ["file", fileField],
  ["number", numberField],
  ["payment_link_radio", choiceField],
  ["phone", phoneField],
  ["radio", choiceField],
  ["select", selectField],
  [
    "textarea",
    (host, entry, label) => {
      const view = textField(host, entry, label, {
        class: names("hs-input hs-fieldtype-textarea", errorClass(host, entry)),
        inputmode: undefined,
        type: undefined,
      });
      return {
        ...view,
        isForeign: true,
        mounted(element) {
          // SAFETY: This view creates a text area, which resets to its first value.
          (element as HTMLTextAreaElement).defaultValue = view.value ?? "";
          view.mounted?.(element);
        },
        tag: "textarea",
      };
    },
  ],
]);
const messages = (
  className: string,
  items: readonly ViewChild[],
  labelClass?: string
): View => ({
  attributes: { class: `no-list ${className}`, role: "alert" },
  children: items.map((item) => ({
    children: [
      { attributes: { class: labelClass }, children: [item], tag: "label" },
    ],
    tag: "li",
  })),
  key: labelClass ? "errors" : "infos",
  tag: "ul",
});
const problems = (host: FieldHost, entry: FormEntry): View[] => {
  const { texts } = host;
  const [error] = entry.errors;
  const [info] = entry.infos;
  const lists: View[] = [];
  if (error && host.isInvalid(entry)) {
    lists.push(
      messages(
        String(host.options.errorMessageClass ?? "hs-error-msgs inputs-list"),
        [fill(texts.problem(error.key, error.message), error.values)],
        "hs-error-msg hs-main-font-element"
      )
    );
  }
  if (info) {
    const text = fill(texts.text(info.key), info.values);
    lists.push(
      messages("hs-error-msgs inputs-list", [
        info.isAction
          ? {
              children: [text],
              on: {
                click: (event) => {
                  event.preventDefault();
                  host.act(entry, info);
                },
              },
              tag: "a",
            }
          : text,
      ])
    );
  }
  return lists;
};
const labelOf = (
  { key }: FieldHost,
  { field }: FormEntry,
  label: string
): View | false => {
  const { fieldType, id, isLabelHidden, required } = field;
  const hasStar =
    label !== "" || ["checkbox", "date", "file", "radio"].includes(fieldType);
  return (
    fieldType !== "booleancheckbox" && {
      attributes: {
        class: isLabelHidden ? "hs-hidden" : "",
        for: fieldType === "radio" ? undefined : `${id}-${key}`,
        id: `label-${id}-${key}`,
      },
      children: [{ html: label, tag: "span" }, required && hasStar && star],
      tag: "label",
    }
  );
};

/** A field with its label, help text and problems. */
export const fieldView = (
  host: FieldHost,
  entry: FormEntry,
  {
    description,
    isSmart = false,
  }: { description?: string; isSmart?: boolean } = {}
): View => {
  const { field } = entry;
  const { fieldType, footer, hidden, id, name } = field;
  const label = host.texts.ownText(`fieldLabels.${id}`) ?? field.label ?? "";
  const help = description ?? field.description;
  const draw = hidden
    ? hiddenField
    : (kinds.get(name === "phone" || name === "email" ? name : fieldType) ??
      textField);
  return {
    attributes: {
      class: names(
        `hs_${id} hs-${id} hs-fieldtype-${fieldType} field hs-form-field`,
        isSmart && "smart-field"
      ),
      style: hidden ? "display: none;" : undefined,
    },
    children: [
      labelOf(host, entry, label),
      help
        ? { attributes: { class: "hs-field-desc" }, html: help, tag: "legend" }
        : false,
      {
        attributes: { class: "input" },
        children: [draw(host, entry, label)],
        key: "input",
        tag: "div",
      },
      footer
        ? {
            attributes: {
              class: "hs-richtext hs-form__field__footer",
              id: `${id}-${host.key}-footer`,
            },
            html: footer,
            key: "footer",
            tag: "div",
          }
        : false,
      ...problems(host, entry),
    ],
    key: id,
    tag: "div",
  };
};
