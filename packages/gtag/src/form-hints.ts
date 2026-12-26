import { visibleText } from "./visible-text.js";

type Field = HTMLInputElement | HTMLSelectElement;

const textOf = (element?: Element | null) => visibleText(element).trim();

/** The words next to a field that tell a visitor what to enter. */
export const labelOf = (field: Field) => {
  const named = (field.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/u)
    .filter(Boolean)
    .map((id) => textOf(document.querySelector(`#${CSS.escape(id)}`)))
    .filter(Boolean)
    .join(" ");
  const before = field.previousElementSibling;
  return (
    [...(field.labels ?? [])].map((label) => textOf(label)).find(Boolean) ||
    named ||
    (before instanceof HTMLLabelElement && !before.htmlFor
      ? textOf(before)
      : "")
  );
};

/** What a field says about itself, in the order in which the tag reads it. */
export const hintsOf = (field: Field) =>
  [
    field.name,
    field.id,
    field.ariaLabel,
    field.getAttribute("placeholder"),
    labelOf(field),
  ].flatMap((hint) => (hint?.trim() ? [hint] : []));

const secretPurposes = new Set([
  "cc-csc",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-number",
  "cc-type",
  "current-password",
  "new-password",
  "one-time-code",
]);
const secretWords =
  /pass(?:word|code|wd|phrase)|senha|contrase(?:n|ñ)a|last4ssn|\b(?:pass|passport|pwd|pin|pincode|otp|secret|cv[cv]|csc|card\s*num\w*|account\s*num\w*|routing|iban|ssn|social\s*(?:sec|ins)\w*|tax\s*id|pan\s*(?:no|num\w*|card)|aadhaa?r|dni|cpf|cnpj|curp|rut|rg|cedula|licen[cs]e\s*(?:no|nbr|num\w*)|dl\s*(?:no|num\w*)|f(?:ü|ue)hrerschein\w*|cnh)\b|パスワード|暗証番号|口座番号|密码|密碼|身份证|비밀번호|주민등록번호/iu;
const cardWords = /\b(?:credit\s*card|tarjeta|cartao)\b|银行卡/iu;

/** Whether a field asks for a password, a payment card or an official number. */
export const isSensitive = (field: Field, kind: string) => {
  const purposes = (field.getAttribute("autocomplete") ?? "")
    .toLowerCase()
    .split(/\s+/u);
  if (
    field.type === "password" ||
    purposes.some((name) => secretPurposes.has(name))
  ) {
    return true;
  }
  const words = [field.getAttribute("formcontrolname") ?? "", ...hintsOf(field)]
    .join(" ")
    .replaceAll(/(?<end>[a-z0-9])(?<start>[A-Z])/gu, "$<end> $<start>")
    .replaceAll(/[-_.]/gu, " ")
    .toLowerCase();
  const isName = ["fn", "ln", "name"].includes(kind);
  return (
    secretWords.test(
      kind === "pc" ? words.replaceAll(/\bpin\s*code\b/gu, " ") : words
    ) ||
    (!isName && cardWords.test(words))
  );
};
