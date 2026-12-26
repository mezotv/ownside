import { isFormToken } from "@ownside/core/forms";

import type { Json, JsonObject } from "./json.js";
import { isText } from "./json.js";

export interface FormDetails {
  formId: string;
  formName: string;
  key: string;
  provider: "hubspot" | "native";
}
export type FormHandler = (data: JsonObject, details: FormDetails) => void;

/** Vector ignores the same person submitting the same form again within four seconds. */
export const recentSubmissions = () => {
  const times = new Map<string, number>();
  return {
    claim(key: string) {
      const now = Date.now();
      if (now - (times.get(key) ?? 0) < 4000) {
        return false;
      }
      times.set(key, now);
      return true;
    },
    release: (key: string) => times.delete(key),
  };
};

const names = [
  "email",
  "first_name",
  "firstname",
  "last_name",
  "lastname",
  "firstName",
  "lastName",
];
const contactFields = [
  "input[type='email']",
  ...names.flatMap((name) => [
    `input[name*='${name}']`,
    `input[id*='${name}']`,
  ]),
].join(",");

export const fieldKey = (name: string) =>
  name
    .toLowerCase()
    .replaceAll("firstname", "first_name")
    .replaceAll("lastname", "last_name")
    .replaceAll(/[\s-]+/gu, "_")
    .replaceAll(/_{2,}/gu, "_")
    .replaceAll(/^_|_$/gu, "");

const fieldValue = (input: HTMLInputElement): Json => {
  if (input.type === "checkbox") {
    return input.checked;
  }
  if (input.type === "radio") {
    return input.checked ? input.value : null;
  }
  return input.value;
};

const secretName =
  /pass(?:code|phrase|wd|word)|pwd|(?:^|[^a-z])pass(?:$|[^a-z])/iu;
const isSecret = (input: HTMLInputElement) =>
  isFormToken(input) ||
  input.type === "password" ||
  [input.name, input.id, input.autocomplete].some((text) =>
    secretName.test(text)
  );

const readForm = (form: HTMLFormElement) => {
  const data: JsonObject = {
    data_source: "form_listener",
    form_provider: "native",
  };
  const inputs = form.querySelectorAll<HTMLInputElement>(contactFields);
  for (const [index, input] of inputs.entries()) {
    if (isSecret(input)) {
      continue;
    }
    const key = fieldKey(
      input.name || input.id || `${form.id || "form"}_field_${index}`
    );
    if (
      input.type === "email" ||
      ["email", "first_name", "last_name"].some((name) => key.includes(name))
    ) {
      data[key] = fieldValue(input);
    }
  }
  return data;
};

/**
 * Read the email and name fields of forms submitted within one part of the page.
 * Other fields are never read.
 */
export const observeForms = (
  signal: AbortSignal,
  scope: Document | Element,
  handle: FormHandler
) => {
  scope.addEventListener(
    "submit",
    (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) {
        return;
      }
      const data = readForm(form);
      const formId = form.id || form.dataset.formId || "unnamed_form";
      const email = isText(data.email) ? data.email : "no-email";
      handle(data, {
        formId,
        formName: form.getAttribute("name") || "unnamed_form",
        key: `${formId}:${email}`,
        provider: "native",
      });
    },
    { capture: true, signal }
  );
};
