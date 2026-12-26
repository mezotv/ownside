import { isFormToken } from "@ownside/core/forms";
import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const skippedTypes = new Set([
  "submit",
  "button",
  "reset",
  "password",
  "hidden",
]);
const sensitive = [
  "password",
  "passcode",
  "passphrase",
  "passwd",
  "pwd",
  "credit",
  "card",
  "ccn",
  "cvv",
  "secret",
  "token",
  "ssn",
  "social",
  "auth",
  "private",
  "security",
  "pin",
];

export const isField = (node: EventTarget | null): node is Field =>
  // Fields of a frame belong to other classes, so their names are compared.
  Boolean(
    node &&
    "tagName" in node &&
    ["INPUT", "SELECT", "TEXTAREA"].includes(String(node.tagName))
  );

const secrets = new WeakSet<Element>();
const secretPurpose = /password|one-time-code|\bcc-/iu;
/** Whether a field holds a secret, also after a button shows it as text. */
export const isSecret = (field: Element) => {
  if (field.matches('[type="password" i]')) {
    secrets.add(field);
  }
  return (
    secrets.has(field) ||
    secretPurpose.test(field.getAttribute("autocomplete") ?? "")
  );
};
const shortSecret = /(?:^|[^a-z])pass(?:$|[^a-z])/u;

const labelOf = (field: Field) => {
  const previous = field.previousElementSibling;
  const label =
    field.labels?.[0] ??
    field.closest("label") ??
    (previous?.tagName === "LABEL" ? previous : undefined) ??
    ["label", "form-label", "control-label", "field-label"]
      .map((name) => field.parentElement?.querySelector(`.${name}`))
      .find(Boolean);
  return label?.textContent?.trim();
};
const valueOf = (field: Field) => {
  if ("options" in field) {
    const option = field.options[field.selectedIndex];
    return option ? option.text || option.value : "";
  }
  if ("checked" in field && ["checkbox", "radio"].includes(field.type)) {
    return field.checked ? field.value || "on" : "";
  }
  return field.value;
};

export interface FieldRecord {
  id: string;
  label?: string;
  name: string;
  tagName: string;
  type: string;
  value: string;
}
/** The name under which a form keeps a field. */
export const keyOf = (field: Field) =>
  field.name || field.id || labelOf(field) || undefined;
/** What a visitor entered, unless the field is empty, hidden or looks sensitive. */
export const readField = (field: Field): FieldRecord | undefined => {
  if (isSecret(field) || isFormToken(field) || skippedTypes.has(field.type)) {
    return;
  }
  const label = labelOf(field);
  const names = [
    field.name,
    field.id,
    field.getAttribute("aria-label") ?? "",
    label ?? "",
  ].map((name) => name.toLowerCase());
  if (
    names.some(
      (name) =>
        shortSecret.test(name) || sensitive.some((word) => name.includes(word))
    )
  ) {
    return;
  }
  const value = valueOf(field);
  if (value) {
    return {
      id: field.id,
      ...(label !== undefined && { label }),
      name: field.name,
      tagName: field.tagName.toLowerCase(),
      type: field.type,
      value,
    };
  }
};

const has = (names: string[], ...words: string[]) =>
  names.some((name) => words.some((word) => name.includes(word)));
/** Guess who the visitor is from the names of the fields. */
export const traitsOf = (fields: Map<string, FieldRecord>): Fields => {
  const traits = new Map<string, string>();
  for (const [key, { id, name, value }] of fields) {
    const names = [name.toLowerCase(), id.toLowerCase()];
    const hasFullName =
      has(names, "name") && !traits.has("firstName") && !traits.has("lastName");
    const rules: [string, boolean][] = [
      ["email", has([...names, key.toLowerCase()], "email")],
      ["firstName", has(names, "firstname") || names.includes("fname")],
      ["lastName", has(names, "lastname") || names.includes("lname")],
      ["name", hasFullName],
      ["phone", has(names, "phone", "tel")],
      ["company", has(names, "company", "organization")],
      ["title", has(names, "title", "position")],
      ["username", has(names, "username")],
    ];
    const trait = rules.find(([, matches]) => matches)?.[0];
    if (trait) {
      traits.set(trait, value);
    }
  }
  return Object.fromEntries(traits);
};

const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
/** Encode the domain of an email address. Each domain is reported once per page. */
export const domainObserver = (report: (domain: string) => void) => {
  const seen = new Set<string>();
  return (text: string) => {
    if (!isEmail.test(text)) {
      return;
    }
    const domain = text.slice(text.indexOf("@") + 1);
    if (!seen.has(domain)) {
      seen.add(domain);
      const bytes = new TextEncoder().encode(domain);
      const isLatin = [...domain].every((letter) => letter <= "\u00FF");
      report(btoa(isLatin ? domain : String.fromCodePoint(...bytes)));
    }
  };
};
export const fieldRecords = (fields: Map<string, FieldRecord>): Fields =>
  Object.fromEntries(
    [...fields].map(([name, field]) => [name, compact({ ...field })])
  );
