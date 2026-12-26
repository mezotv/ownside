import type { MessageField } from "@ownside/widget/chat";

import type { App } from "./app.js";

const pattern = /^[^\s@<>()[\]\\,;:"]+@(?:[\da-z-]+\.)+[a-z]{2,}$/iu;
export const isEmail = (value: string) => pattern.test(value.trim());

/** Return the message for an address that cannot be used. */
export const emailError = (app: App, value: string) => {
  if (!value.trim()) {
    return app.texts.app("requiredEmail");
  }
  return isEmail(value) ? undefined : app.texts.portal("invalidEmail");
};

/** An input for an address, with the message about a wrong one. */
export const emailField = (
  { texts }: App,
  value = "",
  error?: string
): MessageField => ({
  ...(error && { error }),
  name: "email",
  placeholder: texts.app("emailCapturePlaceholder"),
  submitLabel: texts.portal("submit"),
  type: "email",
  value,
});
