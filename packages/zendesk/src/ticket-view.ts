import { element } from "@ownside/widget/dom";

import type { ZendeskLabels } from "./labels.js";
import { uploadLimit } from "./talk.js";
import { fileLimit, visibleFields } from "./tickets.js";
import type { TicketAnswers, TicketField, TicketForm } from "./tickets.js";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export interface TicketViewOptions {
  attachments: boolean;
  form: TicketForm;
  labels: ZendeskLabels;
  name: { required: boolean; shown: boolean };
  known: { email?: string; name?: string };
  onSubmit: (answers: TicketAnswers) => Promise<void>;
  onUpload: (file: File) => Promise<string>;
}
interface Line {
  control: Control;
  error: HTMLElement;
  node: HTMLElement;
  field: TicketField;
}

const inputModes = new Map([
  ["decimal", "decimal"],
  ["integer", "numeric"],
]);
const inputTypes = new Map([
  ["checkbox", "checkbox"],
  ["date", "date"],
  ["email", "email"],
]);
const createControl = ({
  hint,
  options,
  type,
  value,
}: TicketField): Control => {
  if (options.length) {
    const select = element(
      "select",
      {},
      element("option", { value: "" }, "-"),
      ...options.map((option) =>
        element("option", { value: option.value }, option.label)
      )
    );
    select.value = value;
    return select;
  }
  if (type === "description" || type === "textarea") {
    return element("textarea", { rows: 4, title: hint || undefined });
  }
  const input = element("input", {
    autocomplete: ["email", "name"].includes(type) ? type : undefined,
    inputmode: inputModes.get(type),
    title: hint || undefined,
    type: inputTypes.get(type) ?? "text",
  });
  input.value = value;
  return input;
};
const read = (control: Control) =>
  control instanceof HTMLInputElement && control.type === "checkbox"
    ? String(control.checked)
    : control.value.trim();
const createLine = (field: TicketField, labels: ZendeskLabels): Line => {
  const control = createControl(field);
  const error = element("span", { hidden: true, role: "alert" });
  const label = field.required ? field.label : labels.optional(field.label);
  const node = element("label", {}, element("span", {}, label), control, error);
  return { control, error, field, node };
};
const plainField = (type: string, label: string, required = true) => ({
  hint: "",
  id: 0,
  label,
  options: [],
  required,
  type,
  value: "",
});
const patterns = new Map([
  ["decimal", /^[-+]?(?:\d+|\d*[.,]\d+)$/u],
  ["email", /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]+$/u],
  ["integer", /^[-+]?\d+$/u],
]);

/** Draw a form whose fields depend on the answers. */
export const createTicketView = (options: TicketViewOptions) => {
  const { form, known, labels } = options;
  const email = createLine(plainField("email", labels.email), labels);
  email.control.value = known.email ?? "";
  const name = createLine(
    plainField("name", labels.name, options.name.required),
    labels
  );
  name.control.value = known.name ?? "";
  const fields = form.fields.length
    ? form.fields
    : [plainField("description", labels.description)];
  const lines = fields.map((field) => createLine(field, labels));
  const values = () =>
    new Map(lines.map(({ control, field }) => [field.id, read(control)]));

  const files: { name: string; token: string }[] = [];
  const list = element("ul", { class: "files" });
  const failure = element("div", { hidden: true, role: "alert" });
  const fail = (text: string) => {
    failure.textContent = text;
    failure.hidden = !text;
  };
  const drawFiles = () => {
    list.replaceChildren(
      ...files.map((file) => {
        const remove = element(
          "button",
          {
            "aria-label": labels.removeFile(file.name),
            class: "secondary",
            type: "button",
          },
          "×"
        );
        remove.addEventListener("click", () => {
          files.splice(files.indexOf(file), 1);
          drawFiles();
        });
        return element("li", {}, file.name, " ", remove);
      })
    );
  };
  const picker = element("input", {
    "aria-label": labels.attachmentHint,
    multiple: true,
    type: "file",
  });
  let uploading: Promise<void> = Promise.resolve();
  const uploadAll = async (chosen: readonly File[]) => {
    for (const file of chosen) {
      if (file.size > uploadLimit) {
        fail(labels.fileTooLarge);
      } else if (files.length < fileLimit) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- Files keep the order in which the visitor chose them.
          const token = await options.onUpload(file);
          files.push({ name: file.name, token });
          drawFiles();
        } catch {
          fail(labels.formFailed);
        }
      }
    }
  };
  picker.addEventListener("change", () => {
    const chosen = [...(picker.files ?? [])];
    picker.value = "";
    fail("");
    uploading = uploadAll(chosen);
  });

  const container = element("div", { class: "fields" });
  const fixed = [email, ...(options.name.shown ? [name] : [])];
  let shown: Line[] = [];
  const arrange = () => {
    const wanted = new Map(
      (form.fields.length ? visibleFields(form, values()) : fields).map(
        (field) => [field.id, field]
      )
    );
    shown = [];
    for (const line of lines) {
      const field = wanted.get(line.field.id);
      if (field) {
        line.field = field;
        const caption = field.required
          ? field.label
          : labels.optional(field.label);
        line.node.firstElementChild?.replaceChildren(caption);
        shown.push(line);
      }
    }
    // Keep the nodes that stay, so that the visitor does not lose the focus.
    const nodes = [...fixed, ...shown].map(({ node }) => node);
    if (
      nodes.length !== container.children.length ||
      nodes.some((node, index) => container.children[index] !== node)
    ) {
      container.replaceChildren(...nodes);
    }
  };
  container.addEventListener("change", arrange);
  arrange();

  const check = ({ control, error, field }: Line) => {
    const value = read(control);
    const missing =
      field.required &&
      (!value || (value === "false" && field.type === "checkbox"));
    const pattern = patterns.get(field.type);
    const wrong = Boolean(value && pattern && !pattern.test(value));
    const badEmail = !missing && wrong && field.type === "email";
    const complaint = badEmail ? labels.emailInvalid : labels.fieldRequired;
    const text = missing || wrong ? complaint : "";
    error.textContent = text;
    error.hidden = !text;
    control.setAttribute("aria-invalid", String(Boolean(text)));
    return !text;
  };
  const valueOf = (type: string) => {
    const line = shown.find(({ field }) => field.type === type);
    return line ? read(line.control) : "";
  };
  const submit = element(
    "button",
    { class: "primary", type: "submit" },
    labels.sendForm
  );
  const node = element(
    "form",
    { class: "form", novalidate: true },
    container,
    ...(options.attachments
      ? [
          element(
            "label",
            {},
            element("span", {}, labels.attachmentHint),
            picker
          ),
          list,
        ]
      : []),
    failure,
    submit
  );
  node.addEventListener("submit", async (event) => {
    event.preventDefault();
    // Every field gets its message, so all of them are checked.
    const results = [...fixed, ...shown].map((line) => ({
      line,
      right: check(line),
    }));
    const first = results.find(({ right }) => !right)?.line;
    if (first) {
      first.control.focus();
      return;
    }
    submit.disabled = true;
    fail("");
    try {
      await uploading;
      const special = new Set(["subject", "description"]);
      await options.onSubmit({
        description: valueOf("description"),
        email: read(email.control),
        name: options.name.shown ? read(name.control) : "",
        subject: valueOf("subject"),
        uploads: files.map(({ token }) => token),
        values: new Map(
          shown
            .filter(({ field }) => !special.has(field.type))
            .map(({ control, field }) => [field.id, read(control)])
        ),
      });
    } catch {
      fail(labels.formFailed);
    } finally {
      submit.disabled = false;
    }
  });
  return node;
};
