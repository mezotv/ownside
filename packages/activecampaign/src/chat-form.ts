import type { Answer } from "./chat-api.js";
import type { Builder } from "./dom.js";
import type { ChatLabels } from "./labels.js";
import type { FormField, FormPart } from "./resources.js";

const kinds = new Map([
  ["email", "email"],
  ["phone", "tel"],
]);
const texts = (labels: ChatLabels, id: string) =>
  new Map([
    ["account", { error: labels.accountError, label: labels.accountLabel }],
    ["email", { error: labels.emailError, label: labels.emailLabel }],
    ["name", { error: labels.nameError, label: labels.nameLabel }],
    ["phone", { error: labels.phoneError, label: labels.phoneLabel }],
  ]).get(id) ?? { error: "", label: id };

const createField = (
  { make }: Builder,
  labels: ChatLabels,
  field: FormField,
  disabled: boolean
) => {
  const { error, label } = texts(labels, field.id);
  const input = make("input", "widget_messages_capture-form-message_input");
  input.type = kinds.get(field.id) ?? "text";
  input.name = field.id;
  input.required = field.required;
  input.value = field.response;
  input.disabled = disabled;
  const problem = make("div", "widget_messages_capture-form-message_error");
  problem.role = "alert";
  return {
    check() {
      const invalid =
        (field.required && !input.value.trim()) ||
        (field.id === "email" && !input.validity.valid);
      problem.textContent = invalid ? error : "";
      input.ariaInvalid = String(invalid);
      return !invalid;
    },
    id: field.id,
    input,
    node: make("label", "widget_messages_capture-form-message_field", [
      label,
      field.required ? "*" : "",
      input,
      problem,
    ]),
  };
};

/** A form that asks for contact details inside a message. */
export const createCaptureForm = (
  builder: Builder,
  labels: ChatLabels,
  part: FormPart,
  color: string,
  submit: (values: Answer) => void
) => {
  const { make } = builder;
  if (part.answered) {
    return make(
      "div",
      "",
      part.fields
        .filter(({ response }) => response)
        .map(({ response }) =>
          make("div", "widget_messages_submitted", [response])
        )
    );
  }
  const fields = part.fields.map((field) =>
    createField(builder, labels, field, part.submitting)
  );
  const button = make("button", "widget_messages_capture-form-message_submit", [
    part.submitting ? "" : labels.submit,
  ]);
  button.type = "submit";
  button.disabled = part.submitting;
  button.style.backgroundColor = color;
  const form = make("form", "", [...fields.map(({ node }) => node), button]);
  form.noValidate = true;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const invalid = fields.filter(({ check }) => !check());
    if (invalid.length > 0) {
      invalid[0]?.input.focus();
      return;
    }
    submit(
      Object.fromEntries(fields.map(({ id, input }) => [id, input.value]))
    );
  });
  return form;
};
