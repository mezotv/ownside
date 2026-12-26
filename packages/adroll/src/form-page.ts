import { isFormToken } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import { cardField, redactCards } from "./redaction.js";

export type Field =
  | HTMLButtonElement
  | HTMLInputElement
  | HTMLSelectElement
  | HTMLTextAreaElement;
const fieldNames = new Set(["button", "input", "select", "textarea"]);
/** Compare tag names, because elements of another frame have other constructors. */
export const isField = (target: EventTarget | null): target is Field =>
  target !== null &&
  "tagName" in target &&
  fieldNames.has(String(target.tagName).toLowerCase());
export const isForm = (target: EventTarget | null): target is HTMLFormElement =>
  target !== null &&
  "tagName" in target &&
  String(target.tagName).toLowerCase() === "form";
export const isElement = (target: EventTarget | null): target is Element =>
  target !== null && "tagName" in target;

/** Pages turn a password field into a text field to show what was typed. */
const secretField = /pass(?:code|phrase|w(?:or)?d)|pwd|one-time-code/iu;
const isSecret = (field: Field) =>
  [field.name, field.id, field.getAttribute("autocomplete") ?? ""].some(
    (text) => secretField.test(text)
  );

/** Fields that are never read. */
export const isPrivate = (field: Field) => {
  const type = field.type.toLowerCase();
  return (
    isSecret(field) ||
    isFormToken(field) ||
    !type ||
    type === "password" ||
    type === "file" ||
    cardField.test(field.name.toLowerCase())
  );
};

const mailchimp = 'form[action*="list-manage.com/subscribe/form-post"]';
/** AdRoll's name for a form or field. */
export const describe = (element: Element | null, popups = false) => {
  if (!element) {
    return "";
  }
  const tag = element.tagName.toLowerCase();
  const name = element.getAttribute("name");
  const classes = element.getAttribute("class");
  if (element.id) {
    return `${tag}#${element.id}`;
  }
  if (name) {
    return `${tag}[name="${name}"]`;
  }
  if (classes) {
    return `${tag}.${classes.replaceAll(" ", ".")}`;
  }
  return popups && element.matches(mailchimp)
    ? `${tag}:mc-popup-form-pa`
    : `${tag}:not(:is([id],[class],[name]))`;
};

/** The document of a frame, if it has the page's own origin. */
export const frameDocument = (frame: Element | null) => {
  try {
    // SAFETY: Only frame and object elements have `contentDocument`, and both give a document or null.
    return frame && "contentDocument" in frame
      ? (frame as HTMLIFrameElement).contentDocument
      : null;
  } catch {
    return null;
  }
};

export interface FieldValue extends Fields {
  auth: boolean | number | null;
  val: boolean | string;
}
/** What the pixel knows about one form. */
export interface FormRecord {
  contact: Map<string, string>;
  data: Map<string, FieldValue>;
  kind: Map<string, FieldValue>;
}
export const formRecords = () => {
  const records = new Map<string, FormRecord>();
  return (name: string) => {
    const known = records.get(name);
    if (known) {
      return known;
    }
    const created: FormRecord = {
      contact: new Map(),
      data: new Map(),
      kind: new Map(),
    };
    records.set(name, created);
    return created;
  };
};

/** The JSON of a form, without card numbers. */
export const serializeForm = (
  name: string,
  { contact, data, kind }: FormRecord,
  contacts = [...contact.keys()]
) => {
  const parts = [
    `"data":{${JSON.stringify(name)}:${JSON.stringify(Object.fromEntries(data))}}`,
    `"kind":${JSON.stringify(Object.fromEntries(kind))}`,
  ];
  if (contacts.length > 0) {
    parts.unshift(`"contact":${JSON.stringify(contacts)}`);
  }
  return redactCards(`{${parts.join(",")}}`);
};

export interface FormListeners {
  changed: (field: Field) => void;
  clicked: (target: Element) => void;
  submitted?: (form: HTMLFormElement) => void;
}
export const observeForms = (
  signal: AbortSignal,
  target: Document | Element,
  { changed, clicked, submitted }: FormListeners
) => {
  const change = (event: Event) => {
    if (isField(event.target)) {
      changed(event.target);
    }
  };
  target.addEventListener("change", change, { signal });
  target.addEventListener("focusout", change, { signal });
  target.addEventListener(
    "click",
    (event) => {
      if (isElement(event.target)) {
        clicked(event.target);
      }
    },
    { signal }
  );
  if (submitted) {
    target.addEventListener(
      "submit",
      (event) => {
        if (isForm(event.target)) {
          submitted(event.target);
        }
      },
      { signal }
    );
  }
};
