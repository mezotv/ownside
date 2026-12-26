import { memberOf } from "@ownside/core/forms";
import type { Value } from "@ownside/core/values";

import { attributeOf } from "./collected-scan.js";

const boundMark = "data-hs-cf-bound";
const refusal = "hs-do-not-collect";

const attribute = (form: Element, name: string) =>
  attributeOf(form, name) ?? "";
const find = (form: Element, selector: string) =>
  memberOf(form, "querySelector").call(form, selector);
/** Gravity Forms sends forms by itself since version 2.9. */
const isNewGravity = () => {
  const script = document.querySelector<HTMLScriptElement>(
    "#gform_gravityforms-js"
  );
  if (!script?.src || !URL.canParse(script.src)) {
    return false;
  }
  const version = new URL(script.src).searchParams.get("ver") ?? "";
  const [major = Number.NaN, minor = 0] = version.split(".").map(Number);
  return (
    !version || Number.isNaN(major) || major > 2 || (major === 2 && minor >= 9)
  );
};
const mayCollect = (form: Element) =>
  ![boundMark, "hs-cf-bound", refusal, `data-${refusal}`].some(
    (name) => attributeOf(form, name) !== null
  ) && !attribute(form, "class").includes(refusal);

interface FormKind {
  /** The button that sends the form. Without one, HubSpot cannot follow it. */
  button?: (form: Element) => Element | null | undefined;
  isIgnored?: boolean;
  test: (form: Element, portalId: Value) => boolean;
}
/** Form builders that send a form without a submit event. The first match counts. */
const kinds: FormKind[] = [
  {
    button: () =>
      document.querySelector("a.lp-pom-button") ??
      document.querySelector('button[type="submit"]'),
    test: (form) => attribute(form, "action").includes("/fsg?pageId"),
  },
  {
    button: (form) =>
      find(form, "div.submit-container")?.querySelector(
        "input.ninja-forms-field"
      ),
    test: (form) => attribute(form, "class").includes("nf-form-cont"),
  },
  {
    button: (form) => find(form, "a"),
    test: (form) => attribute(form, "action").includes("weebly.com"),
  },
  {
    isIgnored: true,
    test: (form, portalId) =>
      /^\s*(?<digits>\d*)/u.exec(attribute(form, "data-portal-id"))?.groups
        ?.digits === portalId ||
      attribute(form, "action").includes("/hs-search-results") ||
      attribute(form, "id") === "email-prefs-form",
  },
  {
    button: (form) => find(form, 'input[type="submit"].webform-button--submit'),
    test: (form) => attributeOf(form, "data-drupal-form-fields") !== null,
  },
  {
    button: (form) => find(form, ".gform_button"),
    test: (form) => find(form, "div.gform_body") !== null && isNewGravity(),
  },
];

export interface BindingHost {
  bound: (count: number) => void;
  portalId: string;
  scope: Element;
  signal: AbortSignal;
  submitted: (form: Element) => void;
}
/** Follow the forms in the scope, now and later. */
export const bindForms = (host: BindingHost) => {
  const { portalId, scope, signal, submitted } = host;
  const bind = (form: Element) => {
    if (!mayCollect(form)) {
      return false;
    }
    const kind = kinds.find(({ test }) => test(form, portalId));
    if (!kind) {
      memberOf(form, "addEventListener").call(
        form,
        "submit",
        () => submitted(form),
        { signal }
      );
    } else if (!kind.isIgnored) {
      kind
        .button?.(form)
        ?.addEventListener("click", () => submitted(form), { signal });
    }
    memberOf(form, "setAttribute").call(form, boundMark, "true");
    signal.addEventListener(
      "abort",
      () => memberOf(form, "removeAttribute").call(form, boundMark),
      { once: true }
    );
    return true;
  };
  const count = [
    ...memberOf(scope, "querySelectorAll").call(scope, "form"),
    ...memberOf(scope, "querySelectorAll").call(scope, ".nf-form-cont"),
    ...(memberOf(scope, "matches").call(scope, "form") ? [scope] : []),
  ].filter((form) => bind(form)).length;
  if (count > 0) {
    host.bound(count);
  }
  const observer = new MutationObserver((records) => {
    for (const { addedNodes } of records) {
      for (const added of addedNodes) {
        if (added instanceof Element) {
          const forms = memberOf(added, "matches").call(added, "form")
            ? [added]
            : added.querySelectorAll("form");
          for (const form of forms) {
            if (bind(form)) {
              host.bound(1);
            }
          }
        }
      }
    }
  });
  const frame = requestAnimationFrame(() =>
    observer.observe(scope, { childList: true, subtree: true })
  );
  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    },
    { once: true }
  );
};
