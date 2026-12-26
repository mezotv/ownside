import type { Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { submitForm } from "./bot.js";
import { isEmail, isPhone } from "./checks.js";
import { labelsOf } from "./context.js";
import type { Context } from "./context.js";
import { createDropdown } from "./dropdown.js";
import type { FrontChatLabels } from "./labels.js";
import { contactFields, fieldTitle, inputOf, isKnownField } from "./nodes.js";
import type { FormField } from "./nodes.js";
import type { Identity } from "./options.js";
import { redraws } from "./redraw.js";
import type { Part } from "./redraw.js";
import { currentProgress } from "./state.js";

const knownValue = (field: FormField, identity: Identity) =>
  field.id === contactFields.email ? identity.email : identity.name;
const emptyValue = (field: FormField): Value =>
  field.type === "boolean" ? undefined : "";

const problemOf = (field: FormField, value: Value) => {
  const text = String(value ?? "").trim();
  if (!text) {
    return field.required ? "required" : undefined;
  }
  if (field.type === "email" && !isEmail(text)) {
    return "This email address is not complete";
  }
  if (field.type === "phone_number" && !isPhone(text)) {
    return "This phone number is not complete";
  }
  return field.type === "number" && !Number.isFinite(Number(text))
    ? "required"
    : undefined;
};

const placeholderOf = (
  { id, name }: FormField,
  labels: FrontChatLabels,
  english: boolean
) => {
  if (!english) {
    return labels.fieldAdd;
  }
  return `${labels.fieldAdd} ${id < 0 ? name.toLowerCase() : name}`;
};
const inputTypes = {
  boolean: "text",
  email: "email",
  enum: "text",
  number: "text",
  phone_number: "tel",
  string: "text",
} as const;

/** The form that a step of the chatbot asks for. */
export const createForm = (context: Context): Part => {
  const node = element("form", { class: "fc-custom", novalidate: true });
  const fill = redraws(node);
  const values = new Map<number, Value>();
  let submit: (() => void) | undefined;
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    submit?.();
  });
  const build = (fields: readonly FormField[]) => {
    const labels = labelsOf(context);
    const { settings } = context.state;
    const { identity } = context.state;
    const asked = fields.filter((field) => !isKnownField(field, identity));
    values.clear();
    for (const field of asked) {
      values.set(field.id, emptyValue(field));
    }
    const isValid = () =>
      asked.every((field) => !problemOf(field, values.get(field.id)));
    const send = element(
      "button",
      { class: "fc-submit", disabled: !isValid(), type: "submit" },
      labels.formSend
    );
    const rows = asked.map((field) => {
      const title = fieldTitle(field.name, field.id);
      const label = element(
        "span",
        { class: "fc-label" },
        title,
        field.required ? element("span", { class: "fc-star" }, "*") : null
      );
      if (field.type === "boolean" || field.type === "enum") {
        const entries =
          field.type === "enum"
            ? field.choices
            : [
                { label: labels.yes, value: "true" },
                { label: labels.no, value: "false" },
              ];
        const select = createDropdown({
          className: "fc-field",
          entries,
          label: title,
          name: "dropdown",
          onChange(entry) {
            values.set(
              field.id,
              field.type === "boolean" ? entry.value === "true" : entry.value
            );
            select.setText(entry.label);
            send.disabled = !isValid();
          },
          text: labels.fieldSelect,
        });
        return element("div", { class: "fc-row" }, label, select.node);
      }
      const error = element("span", { class: "fc-problem", role: "alert" });
      const input = element("input", {
        "aria-label": title,
        class: "fc-field",
        inputmode: field.type === "number" ? "decimal" : undefined,
        placeholder: placeholderOf(field, labels, settings?.locale === "en"),
        type: inputTypes[field.type],
      });
      input.addEventListener("input", () => {
        const text = input.value;
        const amount = field.type === "number" && text.trim();
        const isAmount = amount && Number.isFinite(Number(amount));
        values.set(field.id, isAmount ? Number(amount) : text);
        error.textContent = "";
        send.disabled = !isValid();
      });
      input.addEventListener("blur", () => {
        const problem = problemOf(field, values.get(field.id));
        error.textContent = problem && problem !== "required" ? problem : "";
      });
      return element("label", { class: "fc-row" }, label, input, error);
    });
    submit = () => {
      if (!isValid()) {
        return;
      }
      void submitForm(
        context,
        fields.map((field) => {
          const known = isKnownField(field, identity);
          return {
            field,
            known,
            value: known ? knownValue(field, identity) : values.get(field.id),
          };
        })
      );
    };
    return [element("div", { class: "fc-card" }, ...rows), send];
  };
  const draw = () => {
    const { page, phase } = context.state;
    const progress = currentProgress(context.state);
    const input =
      page.name === "main" &&
      (phase === "chatbot" || phase === "engage") &&
      progress.status === "idle" &&
      progress.shown > progress.responses.length
        ? inputOf(progress)
        : undefined;
    const fields = input?.kind === "form" ? input.fields : undefined;
    node.hidden = !fields;
    fill([fields, progress.node?.id, progress.responses.length], () =>
      fields ? build(fields) : []
    );
  };
  return { draw, node };
};
