import {
  describe,
  formRecords,
  frameDocument,
  isPrivate,
  observeForms,
  serializeForm,
} from "./form-page.js";
import type { Field } from "./form-page.js";
import type { FormFieldRule } from "./types.js";

export interface FormReport {
  /** An address that may be used for matching. */
  email?: string;
  json: string;
  provider?: string;
}
export type SendForm = (report: FormReport) => void;

const always = ":is(*)";
const plainSelector = (selector: string) =>
  selector.replace(/\s*(?::not\(:is\(.*?\)\)|:is\(.*?\))/u, "");
const matches = (element: Element, selector: string) => {
  try {
    return selector !== "" && element.matches(selector);
  } catch {
    return false;
  }
};

/** Whether the element that records permission is present or checked. */
const isPresent = (selector: string, field: Field) => {
  try {
    if (field.querySelector(selector) || field.matches(selector)) {
      return true;
    }
  } catch {
    // Some rules contain more than the browser accepts. Try their inner part.
  }
  const found = /(?<space>\s*):is\((?<inner>[^)]*)\)/u.exec(selector)?.groups;
  return found?.inner !== undefined && !found.space
    ? matches(field, found.inner)
    : false;
};

const valueOf = (field: Field) => {
  if ("selectedIndex" in field) {
    return field.options[field.selectedIndex]?.value;
  }
  return field.tagName.toLowerCase() === "button"
    ? field.value || field.textContent
    : field.value;
};

/** Read the fields that the account's rules name, and send a form when it is submitted. */
export const observeRuledForms = (
  signal: AbortSignal,
  scope: Element,
  rules: Record<string, FormFieldRule>,
  send: SendForm
) => {
  const record = formRecords();
  const known = new WeakMap<Field, FormFieldRule[]>();
  const submitters = Object.entries(rules)
    .filter(([, { type }]) => type === "submit")
    .map(([selector]) => selector)
    .join(",");
  const find = (field: Field) => {
    if (isPrivate(field)) {
      return [];
    }
    const name = `${describe(field.form)} ${describe(field)}`.trim();
    const exact = rules[name];
    const permission = rules[`${name}${always}`];
    if (exact) {
      return permission ? [exact, permission] : [exact];
    }
    return Object.entries(rules)
      .filter(
        ([selector]) =>
          !selector.includes(":noconsent") &&
          matches(field, plainSelector(selector))
      )
      .map(([, rule]) => rule);
  };
  const rulesOf = (field: Field) => {
    const found = known.get(field) ?? find(field);
    known.set(field, found);
    return found;
  };
  const read = (field: Field) => {
    const { contact, data, kind } = record(describe(field.form));
    const name = describe(field);
    const found = rulesOf(field);
    if (found.length === 0) {
      contact.delete(name);
    }
    for (const { auth = 0, sel = "", type } of found) {
      const val = valueOf(field);
      if (type === ":contact") {
        if (sel.endsWith(always) || isPresent(sel, field)) {
          contact.set(name, sel);
        } else {
          contact.delete(name);
        }
      } else if (val) {
        data.set(name, { auth, val });
        if (type) {
          kind.set(type, { auth, val });
        }
      } else {
        data.delete(name);
        if (type) {
          kind.delete(type);
        }
      }
    }
  };
  const submitted = (form: HTMLFormElement) => {
    const name = describe(form);
    const state = record(name);
    if (state.data.size === 0) {
      return;
    }
    const email = state.kind.get("email");
    send({
      ...(email?.auth && { email: String(email.val) }),
      json: serializeForm(name, state),
    });
  };
  const listeners = {
    changed: read,
    clicked(target: Element) {
      const form = submitters && target.closest(submitters)?.closest("form");
      if (form) {
        submitted(form);
      }
    },
    submitted,
  };
  for (const field of scope.querySelectorAll<Field>("input,select,textarea")) {
    read(field);
  }
  observeForms(signal, scope, listeners);
  for (const frame of scope.querySelectorAll("iframe")) {
    const inner = frameDocument(frame);
    if (inner?.querySelector("form")) {
      observeForms(signal, inner, listeners);
    }
  }
};
