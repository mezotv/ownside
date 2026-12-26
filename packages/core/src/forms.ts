import { isCallable } from "./callable.js";

export type FormField =
  | HTMLButtonElement
  | HTMLInputElement
  | HTMLSelectElement
  | HTMLTextAreaElement;

export interface FormStart {
  field: FormField;
  form: HTMLFormElement;
  /** The place of the field in the form. The first field is 1. */
  position: number;
}

const isField = (target: EventTarget | null): target is FormField =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLSelectElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLButtonElement;

// Forms of another frame belong to another constructor.
const isForm = (target: Node): target is HTMLFormElement =>
  typeof HTMLFormElement !== "undefined" &&
  (target instanceof HTMLFormElement ||
    Object.prototype.toString.call(target) === "[object HTMLFormElement]");

/**
 * Read a member that a form field can hide, such as `closest` in a form with
 * `<input name="closest">`. Call a method with the element as its receiver.
 */
export const memberOf = <Target extends Node, Key extends keyof Target>(
  target: Target,
  key: Key
): Target[Key] => {
  if (!isForm(target) || !(key in HTMLFormElement.prototype)) {
    return target[key];
  }
  // The prototype is the only read that a field cannot replace.
  // oxlint-disable-next-line anti-slop/no-reflect-get
  return Reflect.get(HTMLFormElement.prototype, key, target);
};

// A field hides the form member with the same name, so ask the prototypes.
const actionOf = (form: HTMLFormElement) =>
  isCallable(form.getAttribute)
    ? form.getAttribute("action")
    : Element.prototype.getAttribute.call(form, "action");
const fieldsIn = (form: HTMLFormElement): Iterable<Element> =>
  Object.getOwnPropertyDescriptor(
    HTMLFormElement.prototype ?? {},
    "elements"
  )?.get?.call(form) ?? form.elements;

/** What `isFormToken` needs to know. Every input element has these members. */
export interface NamedField {
  readonly id?: string;
  readonly name?: string;
  readonly type?: string;
}
const guards =
  /csrf|xsrf|anti[_-]?forgery|authenticity[_-]?token|request[_-]?verification[_-]?token/iu;
/** These names are only clear when the visitor cannot see the field. */
const hiddenGuards =
  /token|nonce|^form_(?:build_id|key)$|^sesskey$|^__(?:eventvalidation|viewstate)/iu;
/**
 * Whether a field holds a value that protects the site's own requests, such as a
 * CSRF token. Code that reads forms by itself must leave these fields out.
 */
export const isFormToken = ({ id = "", name = "", type = "" }: NamedField) =>
  [id, name].some(
    (text) =>
      guards.test(text) || (/^hidden$/iu.test(type) && hiddenGuards.test(text))
  );

const secret = "password";
/** Fields that were made for a secret and that a button of the page made readable. */
const shown = new WeakSet<Element>();
/** Remember fields for secrets, also after the page shows what is in them. */
export const watchSecrets = (signal: AbortSignal) => {
  const observer = new MutationObserver((records) => {
    for (const { oldValue, target } of records) {
      if (oldValue?.toLowerCase() === secret && target instanceof Element) {
        shown.add(target);
      }
    }
  });
  observer.observe(document, {
    attributeFilter: ["type"],
    attributeOldValue: true,
    subtree: true,
  });
  signal.addEventListener("abort", () => observer.disconnect(), {
    once: true,
  });
};
/** Whether a field is for a login secret. It stays one after the page shows it. */
export const holdsLogin = (input: HTMLInputElement) =>
  input.type === secret ||
  shown.has(input) ||
  input.autocomplete.includes(secret);
/** Whether a field is for a secret, a payment card or a token of the site. */
export const isSecret = (input: HTMLInputElement) =>
  holdsLogin(input) ||
  /(?:^|\s)(?:cc-|one-time-code)/iu.test(input.autocomplete) ||
  isFormToken(input);

/** The address a form sends to. Without an action, that is the page itself. */
export const formAction = (form: HTMLFormElement) => {
  const action = actionOf(form);
  if (!action) {
    return document.URL;
  }
  return URL.canParse(action, document.baseURI)
    ? new URL(action, document.baseURI).href
    : action;
};

/** Report every changed form field. The caller decides which change comes first. */
export const observeFormChanges = (
  signal: AbortSignal,
  listener: (change: FormStart) => void
) => {
  document.addEventListener(
    "change",
    ({ target }) => {
      if (isField(target) && target.form) {
        const { form } = target;
        const position = [...fieldsIn(form)].indexOf(target) + 1;
        listener({ field: target, form, position });
      }
    },
    { signal }
  );
};

/** Report submitted forms with the button that sent them. */
export const observeFormSubmits = (
  signal: AbortSignal,
  listener: (
    form: HTMLFormElement,
    event: SubmitEvent,
    button?: HTMLElement
  ) => void
) => {
  document.addEventListener(
    "submit",
    (event) => {
      if (event.target instanceof HTMLFormElement) {
        listener(event.target, event, event.submitter ?? undefined);
      }
    },
    { signal }
  );
};
