import { element } from "./dom.js";

export interface MessageField {
  placeholder: string;
  /** Text to start with. What the visitor typed stays until this changes. */
  value?: string;
  error?: string;
  /** Name and type of the input, so that browsers can fill it in. */
  name?: string;
  type?: "text" | "email" | "tel" | "number";
  /** Add a button that submits the text. Enter always does. */
  submitLabel?: string;
  /** Submit as soon as the text has this many characters. */
  length?: number;
}

export interface FieldView {
  element: HTMLElement;
  field: MessageField;
  input: HTMLInputElement;
  submit: HTMLButtonElement | undefined;
}

/** Tell whether two fields ask for the same thing. */
export const isSameField = (
  { field: next }: FieldView,
  { field: last }: FieldView
) =>
  next.name === last.name &&
  next.placeholder === last.placeholder &&
  next.type === last.type;

const continueFrom = ({ field, input }: FieldView, last: FieldView) => {
  if (field.value !== undefined && field.value !== last.field.value) {
    return;
  }
  input.value = last.input.value;
  const { selectionDirection, selectionEnd, selectionStart } = last.input;
  // Fields for email addresses and numbers have no readable selection.
  if (selectionStart !== null) {
    input.setSelectionRange(
      selectionStart,
      selectionEnd,
      selectionDirection ?? undefined
    );
  }
};

/** Draw a field. It continues where the visitor was in the one that it replaces. */
export const renderField = (
  field: MessageField,
  onSubmit: (value: string) => void,
  last?: FieldView
): FieldView => {
  const { error, length, name, placeholder, submitLabel, type } = field;
  const { value = "" } = field;
  const input = element("input", {
    "aria-invalid": error ? "true" : undefined,
    "aria-label": placeholder,
    name,
    placeholder,
    type,
  });
  input.value = value;
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      onSubmit(input.value.trim());
    }
  });
  if (length) {
    input.maxLength = length;
    let isComposing = false;
    const check = () => {
      if (!isComposing && input.value.trim().length === length) {
        onSubmit(input.value.trim());
      }
    };
    input.addEventListener("input", check);
    // An input method shows letters that the visitor has not chosen yet.
    input.addEventListener("compositionstart", () => {
      isComposing = true;
    });
    input.addEventListener("compositionend", () => {
      isComposing = false;
      check();
    });
  }
  const submit = submitLabel
    ? element("button", { type: "button" }, submitLabel)
    : undefined;
  submit?.addEventListener("click", () => onSubmit(input.value.trim()));
  const view = element(
    "div",
    { class: submit ? "field actions" : "field" },
    input,
    submit,
    error ? element("div", { class: "meta", role: "alert" }, error) : undefined
  );
  const next = { element: view, field, input, submit };
  if (last && isSameField(next, last)) {
    continueFrom(next, last);
  }
  return next;
};
