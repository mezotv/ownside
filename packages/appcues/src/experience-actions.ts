import { isSecret, memberOf } from "@ownside/core/forms";
import {
  fieldsOf,
  isFields,
  isPresent,
  isText,
  listOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { findAll } from "./elements.js";
import type { ActionCallback, TraitContext } from "./experience-types.js";
import { actionsIn, localized, selectorOf } from "./experience-types.js";

/** Survey answers by experience, then by the name of the question. */
const surveyAnswers = new Map<string, Map<string, string>>();
const surveyPrefix = "survey-";
const position = "data-appcues-survey-index";

const joined = (values: string[]) =>
  values.length > 1 ? JSON.stringify(values) : (values[0] ?? "");
const inputsIn = (form: HTMLFormElement, selector: string) =>
  findAll(form, selector).filter((item) => item instanceof HTMLInputElement);
/** The answers under one name. Shuffled options keep the order of the account. */
export const readField = (form: HTMLFormElement, name: string) => {
  const chosen = inputsIn(form, ":checked:not(:disabled)").filter(
    (input) => input.name === name
  );
  if (chosen.some((input) => input.hasAttribute(position))) {
    const rank = (input: HTMLInputElement) =>
      Number(input.getAttribute(position) ?? Infinity);
    return chosen
      .toSorted((one, two) => rank(one) - rank(two))
      .map(({ value }) => value);
  }
  return new FormData(form)
    .getAll(name)
    .map((value) => (value instanceof File ? value.name : value));
};
export const saveAnswers = (experienceId: string, form: HTMLFormElement) => {
  const known = surveyAnswers.get(experienceId) ?? new Map<string, string>();
  for (const name of new Set(new FormData(form).keys())) {
    if (name.startsWith(surveyPrefix)) {
      known.set(name.slice(surveyPrefix.length), joined(readField(form, name)));
    }
  }
  surveyAnswers.set(experienceId, known);
};
export const forgetAnswers = (experienceId: string) =>
  surveyAnswers.delete(experienceId);

const formOf = (cause: Event | string | undefined) => {
  const target = cause instanceof Event ? cause.target : undefined;
  if (!(target instanceof Element)) {
    return;
  }
  const form = "form" in target ? target.form : undefined;
  if (form instanceof HTMLFormElement) {
    return form;
  }
  const around = memberOf(target, "closest").call(target, "form");
  return around instanceof HTMLFormElement ? around : undefined;
};
const answerTo = (
  block: string,
  experienceId: string,
  cause: Event | string | undefined
) => {
  const form = formOf(cause);
  const given = form ? readField(form, `${surveyPrefix}${block}`) : [];
  return given.length > 0
    ? joined(given)
    : surveyAnswers.get(experienceId)?.get(block);
};

const numeric = (value: Value) => {
  const text = String(value ?? "");
  const number = text.trim() === "" ? Number.NaN : Number(text);
  return Number.isFinite(number) ? number : Number.NaN;
};
type Test = (item: string, wanted: string) => boolean;
const textTests = new Map<string, Test>([
  ["", (item, wanted) => item === wanted],
  ["$", (item, wanted) => item.endsWith(wanted)],
  ["*", (item, wanted) => item.includes(wanted)],
  ["^", (item, wanted) => item.startsWith(wanted)],
]);
const numberTests = new Map<string, (one: number, two: number) => boolean>([
  ["<", (one, two) => one < two],
  ["<=", (one, two) => one <= two],
  [">", (one, two) => one > two],
  [">=", (one, two) => one >= two],
]);
const matchesExpression: Test = (item, wanted) => {
  try {
    return new RegExp(wanted, "u").test(item);
  } catch {
    return false;
  }
};
/** Compare a value, or any entry of a stored list, with what the account wants. */
export const compares = (value: Value, operator: string, wanted: Value) => {
  const text = String(value ?? "");
  const target = String(wanted ?? "");
  const byNumber = numberTests.get(operator);
  if (byNumber) {
    return byNumber(numeric(text), numeric(target));
  }
  const list = parseValue(text);
  const items = [...(Array.isArray(list) ? list.map(String) : []), text];
  if (operator === "regex") {
    return items.some((item) => matchesExpression(item, target));
  }
  if (["!=", "=="].includes(operator)) {
    return items.includes(target) === (operator === "==");
  }
  const isNegated = operator.startsWith("!");
  const test = textTests.get(isNegated ? operator.slice(1) : operator);
  return test && operator !== "" && operator !== "!"
    ? items.some((item) => test(item, target)) !== isNegated
    : false;
};

const npsCategory = (score: Value) => {
  const points = numeric(score);
  if (points >= 0 && points <= 6) {
    return "detractor";
  }
  if (points === 7 || points === 8) {
    return "passive";
  }
  return points >= 9 && points <= 10 ? "promoter" : undefined;
};
const tokenName = (token: Value) =>
  String(token ?? "")
    .replaceAll(/^\{\{|\}\}$/gu, "")
    .replace(/^user\./u, "");

const holds = (
  condition: Value,
  context: TraitContext,
  cause: Event | string | undefined
) => {
  if (condition === null) {
    return true;
  }
  const { nps, survey, token } = fieldsOf(condition);
  if (isFields(survey)) {
    const { block, operator, value } = survey;
    if (!block || !operator) {
      return false;
    }
    const given = answerTo(String(block), context.getExperienceId(), cause);
    const isEmptyMatch = operator === "==" && String(value ?? "") === "";
    return given === undefined || (given === "" && !isEmptyMatch)
      ? false
      : compares(given, String(operator), value);
  }
  const profile = context.getUserProfile();
  if (isFields(token)) {
    const name = tokenName(token.token);
    const value = profile[name];
    return Boolean(
      name &&
      token.operator &&
      isPresent(value) &&
      compares(value, String(token.operator), token.value)
    );
  }
  const score = profile._appcuesSatisfaction_MostRecentNPSScore;
  const category = npsCategory(score);
  return category !== undefined && category === fieldsOf(nps).category;
};

const absolute = (address: string) =>
  URL.canParse(address, location.origin)
    ? new URL(address, location.origin).href
    : address;
const openable = /^(?:https?|mailto|tel):/iu;

/** Actions that every experience can use. */
export const standardActions = new Map<string, ActionCallback>([
  [
    "@appcues/close",
    ({ markComplete = true }, { step, stopExperience }) =>
      markComplete ? stopExperience() : step.dismissExperience(),
  ],
  [
    "@appcues/conditional",
    ({ checks }, context, cause) => {
      const { actions } =
        listOf(checks)
          .map(fieldsOf)
          .find(({ condition }) => holds(condition, context, cause)) ?? {};
      for (const { config, type } of actionsIn(actions)) {
        const own = localized(config, context.getLocaleId());
        void context.getAction(type)?.(own, context, cause);
      }
    },
  ],
  [
    "@appcues/redirectTo",
    ({ openInNewWindow, url }, { reportError }) => {
      const address = textOf(url);
      if (!address) {
        reportError("Can't redirect to undefined URL");
        return;
      }
      const target = absolute(address);
      if (openable.test(target)) {
        window.open(target, openInNewWindow ? "_blank" : "_self", "noopener");
      }
    },
  ],
  [
    "@appcues/setUserProperties",
    (properties, { updateUserProfile }) => {
      const entries = Object.entries(properties).map(
        ([name, value]): [string, Value] => [
          name,
          value === "{date.now}" ? Date.now() : value,
        ]
      );
      if (entries.length > 0) {
        updateUserProfile(Object.fromEntries(entries));
      }
    },
  ],
  [
    "@appcues/toggleActions",
    ({ actions, target }, context) => {
      const [found] = context.querySelector(selectorOf(target));
      if (!found) {
        return;
      }
      for (const entry of listOf(actions).map(fieldsOf)) {
        const mark = `toggleActions_${String(entry.id)}`;
        const isOn = found.hasAttribute(mark);
        const action = context.getAction(String(entry.type));
        if (action && !isOn) {
          void action(fieldsOf(entry.config), context);
          found.setAttribute(mark, "true");
        } else if (isOn) {
          found.removeAttribute(mark);
        }
      }
    },
  ],
  [
    "@appcues/trackEvent",
    ({ name, properties }, { sendCustomEvent }) =>
      sendCustomEvent(String(name), fieldsOf(properties)),
  ],
  [
    "@appcues/triggerFlow",
    ({ flowId, prefetch = false, url }, { showFlow }) =>
      showFlow({ flowId, prefetch, url }),
  ],
]);

const isSecretField = (value: EventTarget | null) =>
  value instanceof HTMLInputElement && isSecret(value);
const formData = "formData.";
/** Fill a config with values of the browser's event, such as a form field. */
export const withEventData = (
  config: Fields,
  mapping: Fields,
  event: Event
) => {
  const result = structuredClone(config);
  const read = (path: string): Value => {
    if (path.startsWith(formData)) {
      const form =
        event.target instanceof HTMLFormElement ? event.target : undefined;
      const field = path.slice(formData.length);
      const isPrivate =
        form !== undefined &&
        inputsIn(form, "input").some(
          (input) => input.name === field && isSecret(input)
        );
      const values = form && !isPrivate ? readField(form, field) : [];
      return values.length > 1 ? JSON.stringify(values) : values[0];
    }
    // SAFETY: The account names a member of the event or its target, where only text, numbers and flags are used.
    let value = {
      detail: event instanceof CustomEvent ? event.detail : undefined,
      target: event.target,
    } as never;
    for (const name of path.split(".")) {
      // SAFETY: A missing member ends the search with nothing.
      value = value?.[name] as never;
      // Passwords, card numbers and tokens stay in the page.
      if (isSecretField(value)) {
        return;
      }
    }
    return value;
  };
  for (const [source, destination] of Object.entries(mapping)) {
    const value = read(source);
    if (value && isText(destination)) {
      let holder = result;
      const names = destination.split(/[.[\]]+/u).filter(Boolean);
      const last = names.pop() ?? "";
      for (const name of names) {
        const inner = fieldsOf(holder[name]);
        holder[name] = inner;
        holder = inner;
      }
      holder[last] = value;
    }
  }
  return result;
};
