import {
  fieldsOf,
  isFields,
  listOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { wholeNumberOf } from "./embed-numbers.js";
import { nameOf } from "./embed-parts.js";
import type { Part } from "./embed-parts.js";

export interface EmbedProblem {
  key: string;
  message?: string;
  values?: Record<string, string>;
}
type Problems = readonly EmbedProblem[];
export type EmbedCheck = (
  values: readonly string[]
) => Problems | Promise<Problems>;

export const isEmpty = (values: readonly string[]) =>
  values.every((value) => value.trim() === "");
/** The answers as texts. No answer at all counts as one empty text. */
export const answersOf = (value: Value): string[] => {
  if (Array.isArray(value)) {
    return value.map(String);
  }
  return [value === undefined || value === null ? "" : String(value)];
};
const problem = (key: string, isWrong: boolean): Problems =>
  isWrong ? [{ key }] : [];
const single =
  (key: string, isWrong: (value: string) => boolean): EmbedCheck =>
  (values) =>
    problem(key, !isEmpty(values) && isWrong(values[0] ?? ""));

const hasAnswer: EmbedCheck = (values) =>
  problem("REQUIRED_FIELD", isEmpty(values));
const isAgreed: EmbedCheck = (values) =>
  problem(
    "REQUIRED_FIELD",
    isEmpty(values) || values.some((value) => value !== "true")
  );
const address = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
/** Whether a text looks like the address of a mailbox. */
export const isEmail = (value: string) => address.test(value);
const isSecureUrl = (value: string) =>
  URL.canParse(value) && new URL(value).protocol === "https:";
const decimal = /^-?\d*(?:\.\d*)?$/u;

const day = 86_400_000;
const weekdays = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
];
const startOfDay = (time: number) => Math.floor(time / day) * day;
/** Today where the visitor is, as a UTC day. */
const today = () => {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
};
const inDays = (duration: string) =>
  today() + Number(/^P(?<days>\d+)D$/u.exec(duration)?.groups?.days ?? 0) * day;
/** The days that an account accepts for a property. */
export const readDays = (options: Fields) => {
  const rules = listOf(options.validationRules).map((item) => {
    const { ruleArguments, ruleType } = fieldsOf(item);
    return { given: listOf(ruleArguments).map(nameOf), type: ruleType };
  });
  const limit = (duration: string, date: string) => {
    const rule = rules.find(({ type }) => type === duration || type === date);
    const [text = ""] = rule?.given ?? [];
    if (!rule) {
      return;
    }
    return rule.type === duration
      ? inDays(text || "P0D")
      : startOfDay(wholeNumberOf(text));
  };
  const open = rules.find(({ type }) => type === "DAYS_OF_WEEK")?.given;
  const from = limit("AFTER_DURATION", "START_DATE");
  const until = limit("BEFORE_DURATION", "END_DATE");
  return {
    from,
    isClosed(time: number) {
      const date = startOfDay(time);
      return (
        (from !== undefined && date < from) ||
        (until !== undefined && date > until) ||
        (open !== undefined &&
          !open.includes(weekdays[new Date(date).getUTCDay()] ?? ""))
      );
    },
    until,
  };
};
export type EmbedDays = ReturnType<typeof readDays>;

export interface LiveHost {
  locale: string;
  signal: AbortSignal;
  updatedAt: Value;
  url: string;
}
const remembered = 30;
/** Ask HubSpot about an answer. The same answer is asked for only once. */
export const createLiveCheck = ({
  locale,
  signal,
  updatedAt,
  url,
}: LiveHost) => {
  const known = new Map<string, Promise<Problems>>();
  const ask = async (name: string, values: readonly string[]) => {
    const response = await fetch(url, {
      body: JSON.stringify({
        fieldValueValidationRequests: [{ propertyReference: name, values }],
        formDefinitionUpdatedAt: updatedAt,
        locale: locale.toUpperCase().replace("-", "_"),
      }),
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      method: "POST",
      mode: "cors",
      signal,
    });
    const answer = parseValue(await response.text());
    if (!Array.isArray(answer)) {
      throw new TypeError("HubSpot did not answer with a list");
    }
    return answer.filter(isFields).map((item) => {
      const message = textOf(item.localizedVisitorErrorMessage);
      return {
        key: nameOf(item.formSubmissionValidationType),
        ...(message && { message }),
      };
    });
  };
  return (name: string): EmbedCheck =>
    (values) => {
      if (isEmpty(values) || !updatedAt) {
        return [];
      }
      const key = JSON.stringify([name, values]);
      const before = known.get(key);
      if (before) {
        return before;
      }
      const answer = (async () => {
        try {
          return await ask(name, values);
        } catch {
          known.delete(key);
          return [];
        }
      })();
      if (known.size > remembered) {
        const [oldest = ""] = known.keys();
        known.delete(oldest);
      }
      known.set(key, answer);
      return answer;
    };
};
type LiveCheck = ReturnType<typeof createLiveCheck>;

/** What a form checks about each answer, in this order. */
export const checksOf = (
  { isRequired, kind, name, source }: Part,
  live: LiveCheck,
  days?: EmbedDays
): readonly EmbedCheck[] => {
  const required = isRequired ? [hasAnswer] : [];
  switch (kind) {
    case "email": {
      return [
        ...required,
        single("INVALID_EMAIL_FORMAT", (value) => !isEmail(value)),
        live(name),
      ];
    }
    case "url": {
      return [
        ...required,
        single("INVALID_URL_FORMAT", (value) => !isSecureUrl(value)),
        live(name),
      ];
    }
    case "number": {
      return [
        ...required,
        single(
          "INVALID_NUMBER",
          (value) => !decimal.test(value.replaceAll(/\s/gu, ""))
        ),
        live(name),
      ];
    }
    case "date": {
      return [
        ...required,
        single("INVALID_DATE", (value) => Number.isNaN(wholeNumberOf(value))),
        days
          ? single("INVALID_DATE", (value) =>
              days.isClosed(wholeNumberOf(value))
            )
          : live(name),
      ];
    }
    case "phoneNumber":
    case "text":
    case "textarea": {
      return [...required, live(name)];
    }
    case "singleCheckbox": {
      return isRequired ? [isAgreed] : [];
    }
    case "multipleCheckbox": {
      const max = Number(fieldsOf(source.selectionLimits).max) || Infinity;
      return [
        ...required,
        (values) =>
          values.length > max
            ? [
                {
                  key: "MAX_SELECTION_LIMIT_EXCEEDED",
                  values: { max: String(max) },
                },
              ]
            : [],
      ];
    }
    default: {
      return required;
    }
  }
};
/** Run checks one after the other. The first problem ends them. */
export const runChecks = async (
  checks: readonly EmbedCheck[],
  values: readonly string[]
): Promise<Problems> => {
  const [first, ...rest] = checks;
  if (!first) {
    return [];
  }
  const problems = await first(values);
  return problems.length > 0 ? problems : runChecks(rest, values);
};
