import type { Attributes, Kit } from "./kit.js";

export interface FieldOptions {
  attributes?: Attributes;
  isMultiline?: boolean;
  label: string;
}
let count = 0;

/** A text field with a label and a place for an error. */
export const createField = (
  { make }: Kit,
  { attributes = {}, isMultiline = false, label }: FieldOptions
) => {
  count += 1;
  const id = `field-${count}`;
  const about = { id, placeholder: label, ...attributes };
  const input = isMultiline
    ? make("textarea", { rows: "3", ...about })
    : make("input", { type: "text", ...about });
  const error = make("small", { id: `${id}-error`, role: "alert" });
  const setError = (text: string) => {
    error.textContent = text;
    if (text) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", error.id);
    } else {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
  };
  input.addEventListener("input", () => setError(""));
  return {
    element: make(
      "div",
      { class: "field" },
      make("label", { for: id }, label),
      input,
      error
    ),
    input,
    setError,
  };
};
export type Field = ReturnType<typeof createField>;
