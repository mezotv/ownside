import { element, iconButton } from "./dom.js";

export interface ComposerOptions {
  label: string;
  placeholder: string;
  sendLabel: string;
  attachLabel: string;
  maxLength?: number;
  accept?: string;
  onSend: (text: string) => void;
  onInput?: (text: string) => void;
  /** Omit this handler to leave out the attachment button. */
  onFiles?: (files: readonly File[]) => void;
}

export const createComposer = (
  container: HTMLElement,
  options: ComposerOptions
) => {
  const input = element("textarea", {
    "aria-label": options.label,
    maxlength: options.maxLength,
    placeholder: options.placeholder,
    rows: 1,
  });
  const send = iconButton("send", options.sendLabel);
  send.type = "submit";
  const picker = element("input", {
    accept: options.accept,
    "aria-label": options.attachLabel,
    hidden: true,
    multiple: true,
    type: "file",
  });
  const attach = iconButton("attach", options.attachLabel);
  attach.hidden = !options.onFiles;
  const form = element(
    "form",
    { class: "composer" },
    picker,
    attach,
    input,
    send
  );
  let enabled = true;
  let ready = false;
  const update = () => {
    send.disabled = !enabled || (!ready && !input.value.trim());
  };
  const submit = () => {
    const text = input.value.trim();
    if (!enabled || (!ready && !text)) {
      return;
    }
    input.value = "";
    update();
    options.onSend(text);
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
  input.addEventListener("input", () => {
    update();
    options.onInput?.(input.value);
  });
  input.addEventListener("keydown", (event) => {
    // Enter also confirms an input method candidate. Do not send in that case.
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
  attach.addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => {
    const files = [...(picker.files ?? [])];
    picker.value = "";
    if (files.length) {
      options.onFiles?.(files);
    }
  });
  update();
  container.append(form);
  return {
    /** Add a button beside the attachment button. The glyph is decorative. */
    addTool(label: string, glyph: string, onSelect: () => void) {
      const button = element(
        "button",
        { "aria-label": label, class: "icon", title: label, type: "button" },
        element("span", { "aria-hidden": "true" }, glyph)
      );
      button.addEventListener("click", onSelect);
      input.before(button);
      return button;
    },
    dispose: () => form.remove(),
    element: form,
    focus: () => input.focus({ preventScroll: true }),
    /** Insert a word at the caret, with a space on each side that needs one. */
    insert(text: string) {
      const before = input.value.slice(0, input.selectionStart);
      const after = input.value.slice(input.selectionStart);
      const head = `${before}${/\S$/u.test(before) ? " " : ""}${text}`;
      input.value = `${head}${/^\S/u.test(after) ? " " : ""}${after}`;
      input.setSelectionRange(head.length, head.length);
      update();
      options.onInput?.(input.value);
    },
    setAttachVisible(visible: boolean) {
      attach.hidden = !visible || !options.onFiles;
    },
    setEnabled(next: boolean) {
      enabled = next;
      input.disabled = !next;
      attach.disabled = !next;
      update();
    },
    setPlaceholder(text: string) {
      input.placeholder = text;
    },
    /** Allow a message without text, for example while a file is attached. */
    setReady(next: boolean) {
      ready = next;
      update();
    },
    setValue(text: string) {
      input.value = text;
      update();
    },
    setVisible(visible: boolean) {
      form.hidden = !visible;
    },
    submit,
    get value() {
      return input.value;
    },
  };
};

export type Composer = ReturnType<typeof createComposer>;
