import { element } from "./dom.js";

export interface FormField {
  name: string;
  label: string;
  type?:
    | "text"
    | "email"
    | "tel"
    | "url"
    | "number"
    | "textarea"
    | "select"
    | "checkbox";
  required?: boolean;
  value?: string;
  options?: readonly { label: string; value: string }[];
}
export interface FormOptions {
  fields: readonly FormField[];
  submitLabel: string;
  errorLabel: string;
  onSubmit: (values: Record<string, string>) => Promise<void> | void;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const autocomplete = new Map([
  ["email", "email"],
  ["tel", "tel"],
]);
const createControl = (field: FormField): Control => {
  const shared = { name: field.name, required: field.required };
  if (field.type === "textarea") {
    const area = element("textarea", { ...shared, rows: 3 });
    area.value = field.value ?? "";
    return area;
  }
  if (field.type === "select") {
    const select = element(
      "select",
      shared,
      ...(field.options ?? []).map(({ label, value }) =>
        element("option", { value }, label)
      )
    );
    if (field.value !== undefined) {
      select.value = field.value;
    }
    return select;
  }
  const input = element("input", {
    ...shared,
    autocomplete: autocomplete.get(field.type ?? ""),
    type: field.type ?? "text",
  });
  if (field.type === "checkbox") {
    input.checked = field.value === "true";
  } else {
    input.value = field.value ?? "";
  }
  return input;
};

const readControl = (control: Control) =>
  control instanceof HTMLInputElement && control.type === "checkbox"
    ? String(control.checked)
    : control.value.trim();

/** Render typed fields with browser validation. It never accepts remote markup. */
export const createForm = (container: HTMLElement, options: FormOptions) => {
  const error = element("div", { hidden: true, role: "alert" });
  const submit = element(
    "button",
    { class: "primary", type: "submit" },
    options.submitLabel
  );
  const controls = options.fields.map((field) => ({
    control: createControl(field),
    field,
  }));
  const form = element(
    "form",
    { class: "form" },
    ...controls.map(({ control, field }) =>
      element("label", {}, element("span", {}, field.label), control)
    ),
    error,
    submit
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    error.hidden = true;
    try {
      await options.onSubmit(
        Object.fromEntries(
          controls.map(({ control, field }) => [
            field.name,
            readControl(control),
          ])
        )
      );
    } catch {
      error.textContent = options.errorLabel;
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
  container.append(form);
  return { dispose: () => form.remove(), element: form };
};
