import type { Fields } from "@ownside/core/values";

import { readProperties } from "./payload.js";

export type Report = (properties: Fields) => void;

const eventAttribute = "data-rybbit-event";
const repeatLimit = 1000;
const labelLimit = 100;
const copyLimit = 500;
const searchDepth = 3;

const isButton = (element: Element) =>
  element.tagName === "BUTTON" || element.getAttribute("role") === "button";
const isInputButton = (element: Element) =>
  element instanceof HTMLInputElement &&
  ["button", "submit"].includes(element.type);

const findButton = (target: Element) => {
  if (isButton(target) || isInputButton(target)) {
    return target;
  }
  let ancestor = target.parentElement;
  for (let depth = 0; ancestor && depth < searchDepth; depth += 1) {
    if (isButton(ancestor)) {
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }
};

const labelOf = (element: Element) => {
  const candidates = [
    element.textContent,
    element.getAttribute("aria-label"),
    element instanceof HTMLInputElement ? element.value : undefined,
    element.getAttribute("title"),
  ];
  return candidates
    .map((text) => text?.trim().slice(0, labelLimit))
    .find(Boolean);
};

export const observeButtons = (signal: AbortSignal, report: Report) => {
  const reportedAt = new WeakMap<Element, number>();
  document.addEventListener(
    "click",
    ({ target }) => {
      const button = target instanceof Element ? findButton(target) : undefined;
      // Marked buttons send their own event.
      if (!button || button.hasAttribute(eventAttribute)) {
        return;
      }
      const now = Date.now();
      if (now - (reportedAt.get(button) ?? -Infinity) >= repeatLimit) {
        reportedAt.set(button, now);
        report({ text: labelOf(button), ...readProperties(button) });
      }
    },
    { capture: true, signal }
  );
};

/** Report clicks on elements with a data-rybbit-event attribute. */
export const observeMarkedElements = (
  signal: AbortSignal,
  report: (name: string, properties: Fields) => void,
  onLink: ((link: HTMLAnchorElement) => void) | undefined
) => {
  document.addEventListener(
    "click",
    ({ target }) => {
      if (!(target instanceof Element)) {
        return;
      }
      const marked = target.closest(`[${eventAttribute}]`);
      const name = marked?.getAttribute(eventAttribute);
      if (marked && name && marked !== document.documentElement) {
        report(name, readProperties(marked));
      }
      const link = target.closest("a");
      if (link?.href) {
        onLink?.(link);
      }
    },
    { signal }
  );
};

export const observeCopies = (
  signal: AbortSignal,
  scope: Node,
  report: Report
) => {
  scope.addEventListener(
    "copy",
    () => {
      const selection = getSelection();
      const text = selection?.isCollapsed === false ? String(selection) : "";
      const anchor = selection?.anchorNode;
      const source =
        anchor instanceof HTMLElement ? anchor : anchor?.parentElement;
      if (text && source) {
        report({
          text: text.slice(0, copyLimit),
          ...(text.length > copyLimit && { textLength: text.length }),
          sourceElement: source.tagName.toLowerCase(),
        });
      }
    },
    { signal }
  );
};

/** Read a property of the form itself. A field named "action" would hide it. */
const formProperty = (
  form: HTMLFormElement,
  name: "action" | "elements" | "method"
) =>
  Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, name)?.get?.call(
    form
  );

const describeForm = (form: HTMLFormElement): Fields => ({
  ariaLabel: form.getAttribute("aria-label") ?? undefined,
  fieldCount: formProperty(form, "elements").length,
  formAction: String(formProperty(form, "action")),
  formId: form.getAttribute("id") ?? "",
  formName: form.getAttribute("name") ?? "",
  method: String(formProperty(form, "method")).toUpperCase(),
  ...readProperties(form),
});

const describeField = (element: Element): Fields | undefined => {
  const isInput = element instanceof HTMLInputElement;
  const isText = isInput || element instanceof HTMLTextAreaElement;
  if (!isText && !(element instanceof HTMLSelectElement)) {
    return;
  }
  const { disabled, form, id, name, type } = element;
  if (disabled || (isText && element.readOnly)) {
    return;
  }
  if (isInput && ["hidden", "password"].includes(type)) {
    return;
  }
  const label = element.getAttribute("aria-label");
  return {
    element: element.tagName.toLowerCase(),
    formId: form?.getAttribute("id") || undefined,
    formName: form?.getAttribute("name") || undefined,
    inputName: name || id || label || (isText && element.placeholder) || "",
    inputType: isInput ? type : undefined,
    ...readProperties(element),
  };
};

/** Report which fields change and which forms are submitted, never their values. */
export const observeForms = (
  signal: AbortSignal,
  scope: Node,
  onSubmit: Report,
  onChange: Report
) => {
  const settings = { capture: true, signal };
  scope.addEventListener(
    "submit",
    ({ target }) => {
      if (target instanceof HTMLFormElement) {
        onSubmit(describeForm(target));
      }
    },
    settings
  );
  scope.addEventListener(
    "change",
    ({ target }) => {
      const field = target instanceof Element && describeField(target);
      if (field) {
        onChange(field);
      }
    },
    settings
  );
};
