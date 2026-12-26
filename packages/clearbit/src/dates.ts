import { isDate, isFields, isNumber, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

const isoDate =
  /^(?<year>\d{4})(?:-?(?<month>\d{2})(?:-?(?<day>\d{2}))?)?(?:(?<gap>[ T])(?<hour>\d{2}):?(?<minute>\d{2})(?::?(?<second>\d{2})(?:[,.](?<fraction>\d+))?)?(?:(?<utc>Z)|(?<sign>[+-])(?<zoneHour>\d{2})(?::?(?<zoneMinute>\d{2}))?)?)?$/u;
const minuteLength = 60_000;

const offsetOf = ({
  gap,
  sign,
  zoneHour = "0",
  zoneMinute = "0",
}: Record<string, string | undefined>) => {
  // A space means local time, and a "T" without a zone means UTC.
  if (gap === " ") {
    return new Date().getTimezoneOffset();
  }
  const minutes = Number(zoneHour) * 60 + Number(zoneMinute);
  return sign === "+" ? -minutes : minutes;
};
const parseIso = (text: string) => {
  const parts = isoDate.exec(text)?.groups;
  if (!parts) {
    return;
  }
  const { day, fraction = "", hour, minute, month, second, year } = parts;
  const time = Date.UTC(
    Number(year),
    (Number(month) || 1) - 1,
    Number(day) || 1,
    Number(hour ?? 0),
    Number(minute ?? 0),
    Number(second ?? 0),
    Number(fraction.padEnd(3, "0").slice(0, 3))
  );
  return new Date(time + offsetOf(parts) * minuteLength);
};

const fromCount = (text: string, unit: number) => new Date(Number(text) * unit);

/** Read a time as a date, ISO text, or a number of seconds or milliseconds. */
export const toDate = (value: Value) => {
  if (isDate(value)) {
    return value;
  }
  if (isNumber(value)) {
    return new Date(value < 31_557_600_000 ? value * 1000 : value);
  }
  const text = String(value);
  const [digits] = /\d{13}|\d{10}/u.exec(text) ?? [];
  return (
    parseIso(text) ??
    (digits
      ? fromCount(digits, digits.length === 13 ? 1 : 1000)
      : new Date(text))
  );
};

/** Turn text that starts with a full ISO date into a date, at any depth. */
export const withDates = (value: Value): Value => {
  if (isFields(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withDates(item)])
    );
  }
  if (Array.isArray(value)) {
    // Lists inside lists stay as they are.
    return value.map((item) => (Array.isArray(item) ? item : withDates(item)));
  }
  return isText(value) && /^\d{4}-\d{2}-\d{2}/u.test(value)
    ? (parseIso(value) ?? value)
    : value;
};
