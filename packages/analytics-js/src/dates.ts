import { isFields, isNumber, isText } from "./values.js";
import type { Value } from "./values.js";

const pattern =
  /^(?<day>\d{4}-\d{2}-\d{2})(?:(?<separator>[ T])(?<time>\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?)(?<zone>Z|[+-]\d{2}(?::?\d{2})?)?)?$/u;

const zoneOf = (zone: string | undefined, separator: string | undefined) => {
  if (!zone) {
    // A space separates local times. Everything else without a zone is UTC.
    return separator === " " ? "" : "Z";
  }
  if (zone === "Z") {
    return zone;
  }
  const digits = zone.slice(1).replace(":", "").padEnd(4, "0");
  return `${zone.at(0)}${digits.slice(0, 2)}:${digits.slice(2)}`;
};

/** Parse an ISO 8601 date with all three parts of the day, or return nothing. */
export const parseDate = (text: string) => {
  const { day, separator, time, zone } = pattern.exec(text)?.groups ?? {};
  if (!day) {
    return;
  }
  const moment = time
    ? `${day}T${time.replace(",", ".")}${zoneOf(zone, separator)}`
    : day;
  const date = new Date(moment);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

/** Read a date from text or from a time in seconds or milliseconds. */
export const toDate = (value: Value) => {
  if (value instanceof Date) {
    return value;
  }
  const time =
    isText(value) && /^(?:\d{10}|\d{13})$/u.test(value) ? Number(value) : value;
  if (isNumber(time)) {
    // Smaller numbers are seconds, because they would all fall in 1970.
    return new Date(time < 31_557_600_000 ? time * 1000 : time);
  }
  return isText(time) && time ? (parseDate(time) ?? new Date(time)) : undefined;
};

/** Copy a value and turn ISO strings into dates, as classic destinations expect. */
export const withDates = (value: Value): Value => {
  if (isText(value)) {
    return parseDate(value) ?? value;
  }
  if (Array.isArray(value)) {
    return value.map(withDates);
  }
  if (isFields(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withDates(item)])
    );
  }
  return value;
};
