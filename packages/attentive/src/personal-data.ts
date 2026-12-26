import { isFormToken } from "@ownside/core/forms";

import type { Store } from "./cookies.js";
import { emailIn, phoneIn } from "./page-values.js";

/** Where phone numbers and email addresses may be read. */
export type PersonalDataScope = ParentNode | string;

export const resolveScope = (scope: PersonalDataScope) =>
  scope instanceof Node ? scope : document.querySelector(String(scope));

/** Keep a phone number or an email address that the visitor types into a field. */
export const watchFields = (
  scope: ParentNode,
  store: Store,
  signal: AbortSignal
) => {
  const fields = scope.querySelectorAll<HTMLInputElement>(
    "input:not([type=password]):not([type=submit])"
  );
  for (const field of fields) {
    field.addEventListener(
      "blur",
      () => {
        if (isFormToken(field)) {
          return;
        }
        const phone = phoneIn(field.value);
        const email = emailIn(field.value);
        if (phone) {
          store.write("phone", phone);
        }
        if (email) {
          store.write("email", email);
        }
      },
      { signal }
    );
  }
};
