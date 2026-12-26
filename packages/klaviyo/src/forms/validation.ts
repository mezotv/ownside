import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import type { Block } from "./data.js";

const pad = (value: number, length = 2) => String(value).padStart(length, "0");
const emailFormat =
  /^(?:[^\s"(),.:;<>@[\]\\]+(?:\.[^\s"(),.:;<>@[\]\\]+)*|".+")@(?:\[(?:\d{1,3}\.){3}\d{1,3}\]|(?:[\d\-A-Za-z]+\.)+[A-Za-z]{2,})$/u;

const partNames = { Y: "YYYY", d: "DD", m: "MM" } as const;
type Part = keyof typeof partNames;
const isPart = (value: Value): value is Part =>
  isText(value) && value in partNames;

const readFormat = (data: Fields) => {
  const parts = listOf(data.format).filter(isPart);
  return {
    delimiter: textOf(data.delimiter) || "/",
    parts: parts.length > 0 ? parts : (["m", "d", "Y"] as const),
  };
};
/** How the visitor should write a date, such as MM/DD/YYYY. */
export const dateHint = (data: Fields) => {
  const { delimiter, parts } = readFormat(data);
  return parts.map((part) => partNames[part]).join(delimiter);
};

/** Turn a written date into YYYY-MM-DD. A date without a year gets this one. */
export const parseDate = (text: string, data: Fields) => {
  const { parts } = readFormat(data);
  const numbers = text.trim().split(/\D+/u).map(Number);
  if (numbers.length !== parts.length || !/^[\d\s./-]+$/u.test(text)) {
    return;
  }
  const read = (part: Part) => numbers[parts.indexOf(part)];
  const year = parts.includes("Y") ? read("Y") : new Date().getFullYear();
  const month = read("m");
  const day = read("d");
  if (year === undefined || month === undefined || day === undefined) {
    return;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1000 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? `${pad(year, 4)}-${pad(month)}-${pad(day)}`
    : undefined;
};

const today = () => {
  const now = new Date();
  return {
    day: now.getDate(),
    month: now.getMonth(),
    year: now.getFullYear(),
  };
};
/** The latest day that is this long ago. A short month ends on its last day. */
const daysAgo = (offset: Fields) => {
  const { day, month, year } = today();
  const first = new Date(
    Date.UTC(
      year - (numberOf(offset.years) ?? 0),
      month - (numberOf(offset.months) ?? 0),
      1
    )
  );
  const length = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)
  ).getUTCDate();
  first.setUTCDate(Math.min(day, length) - (numberOf(offset.days) ?? 0));
  return first.toISOString().slice(0, 10);
};

const isDateAllowed = (date: string, data: Fields) => {
  const { parts } = readFormat(data);
  if (data.dateRestrictionEnabled !== true || !parts.includes("Y")) {
    return true;
  }
  if (data.dateRestrictionMode === "RELATIVE") {
    return date <= daysAgo(fieldsOf(data.dateRestrictionOffset));
  }
  const earliest = textOf(data.dateRestrictionDate);
  return !earliest || date >= earliest.trim().replaceAll(/[./]/gu, "-");
};

const adult = 21;
const ageOf = (date: string) => {
  const { day, month, year } = today();
  const [years = 0, months = 0, days = 0] = date.split("-").map(Number);
  const hadBirthday =
    month + 1 > months || (month + 1 === months && day >= days);
  return year - years - (hadBirthday ? 0 : 1);
};

const isMissing = (value: Value) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

const explainDate = (date: string, data: Fields, isWellFormed: boolean) => {
  if (!isWellFormed) {
    return (
      textOf(data.invalidErrorMessage) || "Enter the date in the format shown"
    );
  }
  if (isDateAllowed(date, data)) {
    return;
  }
  return (
    textOf(data.dateRestrictionErrorMessage)?.trim() ||
    (data.dateRestrictionMode === "RELATIVE"
      ? "Enter an earlier date"
      : "Enter a later date")
  );
};

/** One box for everything cannot be split, so it is never required. */
const lacksMarketing = (data: Fields, value: Value) =>
  data.requireMarketingConsent === true &&
  !textOf(fieldsOf(data.marketingTrackingConsent).selectedModel)?.includes(
    "COMBINED"
  ) &&
  !listOf(value).includes("MARKETING");

/** Explain what is wrong with an answer. Returns undefined for a good one. */
export const explainProblem = (
  { data, type }: Block,
  value: Value,
  isWellFormed: boolean
): string | undefined => {
  if (type === "MARKETING_TRACKING_CONSENT_CHECKBOX") {
    return lacksMarketing(data, value)
      ? textOf(data.requiredErrorMessage) || "Fill in this field"
      : undefined;
  }
  if (isMissing(value)) {
    return data.required === true
      ? textOf(data.requiredErrorMessage) || "Fill in this field"
      : undefined;
  }
  const custom = textOf(data.invalidErrorMessage);
  const text = String(value);
  switch (type) {
    case "EMAIL": {
      return emailFormat.test(text)
        ? undefined
        : custom || "Enter a valid email address";
    }
    case "PHONE_NUMBER": {
      return isWellFormed ? undefined : custom || "Enter a valid phone number";
    }
    case "AGE_GATE": {
      const minimum = numberOf(data.smsMinimumAge) ?? adult;
      return isWellFormed && ageOf(text) >= minimum
        ? undefined
        : custom || `You need to be at least ${minimum} years old`;
    }
    case "DATE": {
      return explainDate(text, data, isWellFormed);
    }
    default: {
      return undefined;
    }
  }
};
