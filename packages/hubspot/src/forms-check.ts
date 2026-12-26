import { textOf } from "@ownside/core/values";

import { flagOf, isBlank, isFile } from "./forms-field.js";
import type { FormField, FormProblem, FormValue } from "./forms-field.js";

const largestFile = 104_857_600;
const longestFollowUp = 1500;
const mail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export const isEmail = (value: string) => mail.test(value.trim());
export const isPhone = ({ fieldType, name }: FormField) =>
  fieldType === "phonenumber" || name === "phone" || name === "mobilephone";
/** The limits of a value, which HubSpot stores as `lowest:highest:isUsed`. */
const limitsOf = ({ validation }: FormField) => {
  const [lowest, highest, isUsed] = (textOf(validation.data) ?? "").split(":");
  return flagOf(isUsed) ? { highest, lowest } : {};
};
const isDate = (value: string) => {
  const parts = /^(?<year>\d{4})-(?<month>\d\d)-(?<date>\d\d)$/u.exec(value);
  if (!parts?.groups) {
    return false;
  }
  const { date, month } = parts.groups;
  // A day that does not exist rolls over into the next month.
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    parsed.getUTCMonth() + 1 === Number(month) &&
    parsed.getUTCDate() === Number(date)
  );
};
const checkNumber = (field: FormField, value: string): FormProblem[] => {
  if (!/^-?\d*\.?\d{0,2}$/u.test(value)) {
    return [{ key: "invalidNumber" }];
  }
  const { highest, lowest } = limitsOf(field);
  if (highest && Number(value) > Number(highest)) {
    return [{ key: "invalidNumberRangeTooLarge", values: { max: highest } }];
  }
  return lowest && Number(value) < Number(lowest)
    ? [{ key: "invalidNumberRangeTooSmall", values: { min: lowest } }]
    : [];
};
const checkPhone = (field: FormField, value: string): FormProblem[] => {
  const plain = value.replaceAll(/\s/gu, "");
  // Digits with single marks between them. Brackets may enclose a part.
  if (!/^\+?(?:(?:\(x?\d+\)|x?\d)[-.]?)+$/iu.test(plain)) {
    return [{ key: "phoneInvalidCharacters" }];
  }
  const { highest, lowest } = limitsOf(field);
  const { length } = value.replaceAll(/\D/gu, "");
  const isOutside =
    (highest && length > Number(highest)) ||
    (lowest && length < Number(lowest));
  return isOutside ? [{ key: "numberOutOfRange" }] : [];
};
const checkFormat = (field: FormField, value: string): FormProblem[] => {
  const { fieldType, id, name } = field;
  if (name === "email") {
    return isEmail(value) ? [] : [{ key: "invalidEmailFormat" }];
  }
  if (fieldType === "number") {
    return checkNumber(field, value);
  }
  if (fieldType === "date") {
    return isDate(value) ? [] : [{ key: "invalidDate" }];
  }
  if (isPhone(field)) {
    return checkPhone(field, value);
  }
  const isFollowUp =
    fieldType === "textarea" &&
    /^FEEDBACK_SUBMISSION\.hs_(?:negative|neutral|positive)_follow_up$/u.test(
      id
    );
  return isFollowUp && value.length > longestFollowUp
    ? [{ key: "inputTooLarge", values: { length: String(longestFollowUp) } }]
    : [];
};
const missing = ({ fieldType, type }: FormField) => {
  if (type !== "enumeration" || fieldType === "booleancheckbox") {
    return "required";
  }
  return fieldType === "select" ? "missingSelect" : "missingOptionSelection";
};

/** What is wrong with a value. A dial code alone does not count as a number. */
export const checkValue = (
  field: FormField,
  value: FormValue,
  dialCode = ""
): FormProblem[] => {
  const plain = Array.isArray(value) ? "" : String(value ?? "").trim();
  const own =
    dialCode && plain.startsWith(dialCode)
      ? plain.slice(dialCode.length)
      : plain;
  const isEmpty = Array.isArray(value)
    ? value.length === 0
    : value === false || isBlank(own);
  if (isEmpty && field.required) {
    return [{ key: missing(field) }];
  }
  if (field.fieldType === "file") {
    const files = Array.isArray(value) ? value : [];
    return files.some((file) => isFile(file) && file.size > largestFile)
      ? [{ key: "fileTooLarge" }]
      : [];
  }
  return plain && value !== true ? checkFormat(field, plain) : [];
};
