import { memberOf } from "@ownside/core/forms";

import { describeElement } from "./elements.js";
import {
  callbackFields,
  concerned,
  onceOrAfter,
  readWaiting,
  sharedListener,
} from "./listener.js";
import type { ListenerContext, Waiting } from "./listener.js";

type SubmitButton = HTMLButtonElement | HTMLInputElement;

// Fields hide the members of their form, which must not keep the form from being sent.
const readFrom = (form: HTMLFormElement, name: string) =>
  memberOf(form, "getAttribute").call(form, name);
const writeTo = (form: HTMLFormElement, name: string, value: string | null) => {
  if (value === null) {
    memberOf(form, "removeAttribute").call(form, name);
  } else {
    memberOf(form, "setAttribute").call(form, name, value);
  }
};

const staysInFrame = (form: HTMLFormElement) => {
  const target = readFrom(form, "target");
  return !target || /^_(?:self|parent|top)$/u.test(target);
};
const namedButton = (target: EventTarget | null) => {
  const button =
    target instanceof Element ? target.closest("button, input") : null;
  const isButton =
    button instanceof HTMLButtonElement || button instanceof HTMLInputElement;
  return isButton &&
    ["image", "submit"].includes(button.type) &&
    button.name &&
    button.hasAttribute("value")
    ? button
    : undefined;
};

const overrides = ["action", "enctype", "method", "target"];
/** Send a form with everything that its button adds to it. */
const submitWith = (
  form: HTMLFormElement,
  submit: () => void,
  button?: SubmitButton
) => {
  if (!button) {
    submit.call(form);
    return;
  }
  const field = document.createElement("input");
  field.type = "hidden";
  field.name = button.name;
  field.value = button.value;
  memberOf(form, "append").call(form, field);
  const before = overrides
    .filter((name) => button.hasAttribute(`form${name}`))
    .map((name) => {
      const value = readFrom(form, name);
      writeTo(form, name, button.getAttribute(`form${name}`) ?? "");
      return [name, value] as const;
    });
  submit.call(form);
  field.remove();
  for (const [name, value] of before) {
    writeTo(form, name, value);
  }
};

const attach = (
  { push, signal, subscribers }: ListenerContext,
  triggers: readonly Waiting[]
) => {
  const buttons = new WeakMap<HTMLFormElement, SubmitButton>();
  const native = HTMLFormElement.prototype.submit;
  /** Report a form. The answer tells whether it can go now. */
  const report = (
    form: HTMLFormElement,
    {
      button,
      isPrevented = false,
      proceed,
    }: { button?: SubmitButton; isPrevented?: boolean; proceed: () => void }
  ) => {
    const { ids, wait } = concerned(triggers, isPrevented);
    const described = describeElement("gtm.formSubmit", form, ids);
    if (
      !ids.length ||
      described["gtm.elementUrl"] === "https://www.facebook.com/tr/"
    ) {
      return true;
    }
    const name = readFrom(form, "name");
    const message = {
      ...described,
      "gtm.formCanceled": isPrevented,
      ...(name !== null && { "gtm.interactedFormName": name }),
      ...(button && {
        "gtm.formSubmitElement": button,
        "gtm.formSubmitElementText": button.value,
      }),
    };
    if (!wait || isPrevented || !staysInFrame(form)) {
      push(Object.assign(message, callbackFields(wait)));
      return true;
    }
    return push(
      Object.assign(
        message,
        callbackFields(wait, onceOrAfter(wait, subscribers(), proceed))
      )
    );
  };
  document.addEventListener(
    "click",
    ({ target }) => {
      const button = namedButton(target);
      if (button?.form) {
        buttons.set(button.form, button);
      }
    },
    { signal }
  );
  document.addEventListener(
    "submit",
    (event) => {
      const { defaultPrevented: isPrevented, target: form } = event;
      if (!(form instanceof HTMLFormElement)) {
        return;
      }
      const button = buttons.get(form);
      let isHeld = true;
      const proceed = () => {
        if (isHeld) {
          submitWith(form, native, button);
        }
      };
      if (report(form, { isPrevented, proceed, ...(button && { button }) })) {
        isHeld = false;
      } else {
        event.preventDefault();
      }
    },
    { signal }
  );
  const submit = function submit(this: HTMLFormElement) {
    let isHeld = true;
    const proceed = () => {
      if (isHeld) {
        native.call(this);
      }
    };
    if (signal.aborted || report(this, { proceed })) {
      isHeld = false;
      native.call(this);
    }
  };
  HTMLFormElement.prototype.submit = submit;
  signal.addEventListener(
    "abort",
    () => {
      // Another script may have replaced the method in the meantime.
      if (HTMLFormElement.prototype.submit === submit) {
        HTMLFormElement.prototype.submit = native;
      }
    },
    { once: true }
  );
};

export const listenForForms = sharedListener(readWaiting, attach);
