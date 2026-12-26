import { isPresent } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { EmbedProblem } from "./embed-check.js";
import type { Part } from "./embed-parts.js";

/** Where an answer comes from. Later sources win over earlier ones. */
export type Origin =
  | "api"
  | "default"
  | "known"
  | "none"
  | "query"
  | "stored"
  | "visitor";
const weights: Record<Origin, number> = {
  api: 5,
  default: 1,
  /** HubSpot recognized the visitor. */
  known: 3,
  none: 0,
  query: 4,
  stored: 2,
  visitor: 5,
};
export const outranks = (one: Origin, other: Origin) =>
  weights[one] > weights[other];

export interface Answer {
  isChecking: boolean;
  /** The visitor left the field, or something else filled it. */
  isDirty: boolean;
  isFocused: boolean;
  isTouched: boolean;
  origin: Origin;
  part: Part;
  problems: readonly EmbedProblem[];
  value: Value;
}

const mailbox = /^[^\s@]+(?:\s+[^\s@]+)*@[^\s@]+\.[^\s@]{2,}$/u;
/** Addresses in a query lose their plus signs, which arrive as spaces. */
const repair = (value: string) =>
  mailbox.test(value) ? value.trim().replaceAll(" ", "+") : value;
const isoDay = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u;
/** Midnight of a day in UTC, as HubSpot keeps dates. */
export const momentOf = (day: string) => {
  const time = isoDay.test(day) ? Date.parse(`${day}T00:00:00Z`) : Number.NaN;
  // The 31st of a short month would otherwise become a day of the next one.
  return !Number.isNaN(time) &&
    new Date(time).toISOString().slice(0, 10) === day
    ? String(time)
    : "NaN";
};
/** Turn texts from an address or from HubSpot into an answer to a question. */
export const adoptAnswer = (
  { kind, options }: Part,
  values: readonly string[]
): Value => {
  const [first = ""] = values;
  const wanted = new Set(values.map((value) => value.toLowerCase()));
  const matching = options
    .filter(
      ({ label, value }) =>
        wanted.has(value.toLowerCase()) || wanted.has(label.toLowerCase())
    )
    .map(({ value }) => value);
  switch (kind) {
    case "date": {
      if (isoDay.test(first)) {
        return momentOf(first);
      }
      return /^\d+$/u.test(first) ? first : "";
    }
    case "singleCheckbox": {
      return first === "true";
    }
    case "multipleCheckbox": {
      return matching;
    }
    case "dropdownSelect":
    case "radioSelect": {
      return matching[0];
    }
    case "email": {
      return repair(first);
    }
    case "phoneNumber": {
      const number = first.trim();
      return !number || number.startsWith("+") ? number : `+${number}`;
    }
    case "hidden": {
      return values.map(repair);
    }
    default: {
      return first;
    }
  }
};
const callingCode = /^\+\d{1,4}$/u;
/** The answer that the account chose, if any. */
const presetOf = ({ kind, options, source }: Part): Value => {
  const chosen = options
    .filter(({ isSelected }) => isSelected)
    .map(({ value }) => value);
  switch (kind) {
    case "legalBasisForProcessing": {
      return options[0]?.value ?? "";
    }
    case "dropdownSelect":
    case "radioSelect": {
      return chosen[0];
    }
    case "hidden": {
      return source.values;
    }
    case "phoneNumber": {
      // A calling code alone only chooses the country.
      return callingCode.test(String(source.defaultValue))
        ? undefined
        : source.defaultValue;
    }
    default: {
      return (
        source.checked ??
        source.defaultValue ??
        (Array.isArray(source.options) ? chosen : undefined)
      );
    }
  }
};
/** Find a parameter by the name of a property, with or without its type. */
const findParameter = (query: ReadonlyMap<string, string>, name: string) => {
  const short = name.split("/")[1] ?? name;
  const ignoringCase = (wanted: string) =>
    [...query].find(([key]) => key.toLowerCase() === wanted.toLowerCase())?.[1];
  return (
    query.get(name) ||
    query.get(short) ||
    ignoringCase(name) ||
    ignoringCase(short)
  );
};
/** The first state of an answer, before the visitor arrives at the form. */
export const createAnswer = (
  part: Part,
  query: ReadonlyMap<string, string>
): Answer => {
  const given =
    part.kind === "legalBasisForProcessing"
      ? undefined
      : findParameter(query, part.name);
  const value = given
    ? adoptAnswer(part, given.includes(";") ? given.split(";") : [given])
    : presetOf(part);
  const presetOrigin = value === undefined ? "none" : "default";
  return {
    isChecking: false,
    isDirty: Boolean(given),
    isFocused: false,
    isTouched: false,
    origin: given ? "query" : presetOrigin,
    part,
    problems: [],
    value,
  };
};

const lists = new Set(["hidden", "multipleCheckbox"]);
export const takesList = ({ kind }: Part) => lists.has(kind);
/** The answers in the form in which pages receive them. */
export const publicValues = (answers: Iterable<Answer>, hidden: string) =>
  [...answers]
    .filter(({ part }) => part.kind !== "file" && part.name !== hidden)
    .map(({ part, value }) => ({
      name: part.name,
      value: takesList(part) ? (value ?? []) : String(value || ""),
    }));
/** The answers in the form in which HubSpot receives them besides the fields. */
export const knownValues = (answers: Iterable<Answer>): Fields =>
  Object.fromEntries(
    [...answers].flatMap(({ part, value }): [string, Value][] => {
      if (part.kind === "hidden") {
        return [[part.name, value ?? []]];
      }
      return isPresent(value) ? [[part.name, value]] : [];
    })
  );
