import { holdsLogin, isSecret, memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import { isEmail } from "./text.js";

const secret = "password";
const buttons = new Set(["button", "submit"]);
const longest = 2048;
const inputsOf = (form: Element) =>
  // SAFETY: The selector names inputs only.
  memberOf(form, "querySelectorAll").call(
    form,
    "input"
  ) as NodeListOf<HTMLInputElement>;
/** The values of a form by the ID or the name of each input. */
export const valuesOf = (form: Element) => {
  const values: Fields = {};
  for (const input of inputsOf(form)) {
    const name = input.id || input.name;
    if (
      name &&
      !buttons.has(input.type) &&
      !isSecret(input) &&
      input.value.length <= longest
    ) {
      values[name] = input.value;
    }
  }
  return values;
};
const refused = [secret, "unsubscribe"];
/** The last email address in a form that is neither a login nor an opt-out. */
export const leadOf = (form: Element) => {
  if (
    window.location.href.toLowerCase().includes("unsubscribe") ||
    [...inputsOf(form)].some((input) => holdsLogin(input))
  ) {
    return;
  }
  const button = memberOf(form, "querySelector").call(form, '[type="submit"]');
  const label = button?.textContent ?? "";
  if (refused.some((word) => label.toLowerCase().includes(word))) {
    return;
  }
  const values = valuesOf(form);
  const email = Object.values(values).findLast((value) =>
    isEmail(String(value))
  );
  return email ? { email: String(email), values } : undefined;
};
