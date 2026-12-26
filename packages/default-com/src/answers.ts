import { isFormToken } from "@ownside/core/forms";
import type { Fields, Value } from "@ownside/core/values";

import {
  controlsOf,
  hostsBetween,
  isInput,
  isSecret,
  isSelect,
} from "./form-dom.js";
import type { Control } from "./form-dom.js";
import { isChoice } from "./form-fields.js";
import { isAnswer, isEmailName, plainName } from "./names.js";

type Item = boolean | number | string;
type Answer = Item | string[];
type Raw = File | Value;
const isItem = (value: Raw): value is Item =>
  ["boolean", "number", "string"].some(
    (kind) =>
      Object.prototype.toString.call(value).toLowerCase() === `[object ${kind}]`
  );
/** The texts and numbers in a value. Files have none. */
const itemsOf = (value: Raw): Item[] => {
  if (Array.isArray(value)) {
    return value.flatMap(itemsOf);
  }
  if (isItem(value)) {
    return [value];
  }
  return value instanceof File || value === null || value === undefined
    ? []
    : [String(value)];
};
/** Several answers to one question become a list without repetitions. */
const combine = (items: Item[]): Answer | undefined => {
  const unique = new Map(
    items.filter((item) => item !== "").map((item) => [String(item), item])
  );
  const [first] = unique.values();
  return unique.size > 1 ? [...unique.keys()] : first;
};
const isEmail = (name: string) =>
  isEmailName(name) || isEmailName(plainName(name));

/** Read answers. Empty ones count only for the visitor's address. */
export const readAnswers = (entries: Iterable<[string, Raw]>) => {
  const groups = new Map<string, Item[]>();
  for (const [name, value] of entries) {
    const items = itemsOf(value);
    if (isAnswer(name) && items.length > 0) {
      groups.set(name, [...(groups.get(name) ?? []), ...items]);
    }
  }
  const answers: Record<string, Answer> = {};
  for (const [name, items] of groups) {
    const answer =
      combine(items) ?? (isEmail(name) && items.includes("") ? "" : undefined);
    if (answer !== undefined) {
      answers[name] = answer;
    }
  }
  return answers;
};
/** Repeat HubSpot's answers under names without their object's prefix. */
export const withPlainNames = (answers: ReturnType<typeof readAnswers>) => {
  const names = Object.keys(answers);
  const all: ReturnType<typeof readAnswers> = {};
  for (const [name, answer] of Object.entries(answers)) {
    all[name] = answer;
    const plain = plainName(name);
    const isUnique =
      names.filter((other) => plainName(other) === plain).length === 1;
    if (plain !== name && isUnique && isAnswer(plain)) {
      all[plain] ??= answer;
    }
  }
  return all;
};
/** The answers of services that send one value per question, even an empty one. */
export const mergeAnswers = (entries: Iterable<[string, Value]>) => {
  const answers: Record<string, Answer> = {};
  for (const [name, value] of entries) {
    const items = itemsOf(value);
    if (isAnswer(name) && items.length > 0) {
      const known = answers[name];
      const own = Array.isArray(value) ? combine(items) : items[0];
      const all =
        known === undefined ? own : combine([...[known].flat(), ...items]);
      if (all !== undefined) {
        answers[name] = all;
      }
    }
  }
  return answers;
};

const nameOf = (control: Element) =>
  control.getAttribute("name") || control.id || undefined;
const typeOf = (control: Element) => {
  if (isSecret(control)) {
    return "password";
  }
  return isInput(control) ? control.type : control.localName;
};
const plainValue = (control: Element) => {
  if (isInput(control) && control.type === "file") {
    const count = control.files?.length;
    return count ? `${count} file(s) selected` : "";
  }
  return "value" in control ? String(control.value) : "";
};
const choiceValue = (control: HTMLInputElement) =>
  control.checked ? control.value || "true" : undefined;
const chosen = (control: HTMLSelectElement) =>
  [...control.selectedOptions].map(({ value }) => value).filter(Boolean);
const isList = (control: Element): control is HTMLSelectElement =>
  isSelect(control) && control.multiple;

/** What a visitor has entered into a form so far. */
const currentAnswers = (form: HTMLFormElement) => {
  const answers: Record<string, Answer> = {};
  const controls = controlsOf(form)
    .map((control) => [nameOf(control), control] as const)
    .filter(
      ([name, control]) =>
        name && isAnswer(name, typeOf(control)) && !isFormToken(control)
    );
  const choices = new Map<string, string[]>();
  for (const [name = "", control] of controls) {
    if (isChoice(control)) {
      const value = choiceValue(control);
      choices.set(name, [
        ...(choices.get(name) ?? []),
        ...(value === undefined ? [] : [value]),
      ]);
    }
  }
  for (const [name, values] of choices) {
    const answer = combine(values);
    if (answer !== undefined) {
      answers[name] = answer;
    }
  }
  for (const [name = "", control] of controls) {
    if (!isChoice(control)) {
      const value = isList(control)
        ? combine(chosen(control))
        : plainValue(control);
      if (value !== undefined && (value !== "" || isEmail(name))) {
        answers[name] = value;
      }
    }
  }
  return answers;
};

/** The name of a field. Custom elements name the field in their shadow root. */
export const fieldNameOf = (field: Element, form: HTMLFormElement) => {
  const outer = hostsBetween(field, form).at(-1);
  return (outer && nameOf(outer)) || nameOf(field);
};
export const isEmailField = (field: Element, name: string | undefined) =>
  typeOf(field) === "email" ||
  [nameOf(field), name].some((text) => text?.toLowerCase().includes("email"));

/** Describe what a visitor changed. Values of secret fields are left out. */
export const describeChange = (
  form: HTMLFormElement,
  field: Control | Element,
  eventType: string
): Fields => {
  const fieldName = fieldNameOf(field, form);
  const fieldType = typeOf(field);
  const names = [field, ...hostsBetween(field, form)].flatMap((node) => [
    node.getAttribute("name"),
    node.id,
  ]);
  const isReadable =
    fieldName !== undefined &&
    [fieldName, ...names].every((name) => !name || isAnswer(name, fieldType));
  const isOption = isInput(field) && ["checkbox", "radio"].includes(field.type);
  const responses: Fields = currentAnswers(form);
  let fieldValue: string | undefined;
  if (isReadable && isOption) {
    fieldValue = choiceValue(field) ?? "";
  } else if (isReadable && isList(field)) {
    fieldValue = chosen(field).join(";");
  } else if (isReadable) {
    fieldValue = plainValue(field);
    responses[fieldName] = fieldValue;
  }
  return {
    interaction: { eventType, fieldName, fieldType, fieldValue },
    responses: Object.keys(responses).length > 0 ? responses : undefined,
  };
};
