import { describeChange, fieldNameOf, isEmailField } from "./answers.js";
import {
  formOf,
  instanceOf,
  isControl,
  isElement,
  isIgnored,
  isInput,
  isWithin,
} from "./form-dom.js";
import { describeForm, kindOf } from "./form-fields.js";
import type { FormKit } from "./form-kit.js";
import { marksOf } from "./form-routes.js";

/** Tell Default an email address as soon as the visitor leaves its field. */
export const followEmailFields = (
  { identity, submitter }: FormKit,
  scope: ParentNode,
  signal: AbortSignal
) => {
  document.addEventListener(
    "focusout",
    (event) => {
      const [target] = event.composedPath();
      if (
        !isElement(target) ||
        !(isControl(target) || target.matches('div[contenteditable="true"]'))
      ) {
        return;
      }
      const form = formOf(target);
      if (
        !form ||
        !isWithin(scope, form) ||
        isIgnored(form) ||
        isIgnored(target)
      ) {
        return;
      }
      const name = fieldNameOf(target, form);
      if (!isEmailField(target, name)) {
        return;
      }
      void submitter.touched(
        {
          details: describeForm(form),
          id: identity.submissionId(form) || undefined,
          instance: instanceOf(form),
          kind: kindOf(form),
          marks: marksOf(form),
          responses: undefined,
        },
        describeChange(form, target, "focusout"),
        name
          ? { isEmail: isInput(target) && target.type === "email", name }
          : undefined
      );
    },
    { passive: true, signal }
  );
};
