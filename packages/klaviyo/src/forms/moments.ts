import type { Value } from "@ownside/core/values";
import { isNumber, isText } from "@ownside/core/values";

/** A time in microseconds, and the day that was written. */
interface Reading {
  day: number;
  moment: number;
}
/** The parts of a written date. Months start at one. */
interface Parts {
  day: number;
  hour?: number;
  micro?: number;
  minute?: number;
  month: number;
  /** Minutes east of Greenwich. */
  offset?: number;
  second?: number;
  year: number;
}

const daySeconds = 86_400;
const million = 1_000_000;
const firstSecond = 946_684_800;
const lastSecond = 3_155_760_000;
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

const daysOf = ({ day, month, year }: Parts) => {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return year >= 1 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.getTime() / (daySeconds * 1000)
    : undefined;
};

const combine = (parts: Parts): Reading | undefined => {
  const { hour = 0, micro = 0, minute = 0, offset = 0, second = 0 } = parts;
  const day = daysOf(parts);
  if (
    day === undefined ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    Math.abs(offset) >= 1440
  ) {
    return;
  }
  const clock = hour * 3600 + minute * 60 + second - offset * 60;
  return { day, moment: (day * daySeconds + clock) * million + micro };
};

const clock =
  /^(?<hour>\d{1,2}):(?<minute>\d{1,2})(?::(?<second>\d{1,2})(?:[.,](?<rest>\d+))?)?(?:(?<zulu>[Zz]| UTC)|(?<sign>[+-])(?<zoneHour>\d{2}):?(?<zoneMinute>\d{2})?)?$/u;
const readClock = (text: string) => {
  const found = clock.exec(text)?.groups;
  if (!found) {
    return;
  }
  const { hour, minute, rest = "", second, sign, zoneHour, zoneMinute } = found;
  const zone = Number(zoneHour ?? 0) * 60 + Number(zoneMinute ?? 0);
  return {
    hour: Number(hour),
    micro: Number(rest.padEnd(6, "0").slice(0, 6)),
    minute: Number(minute),
    offset: sign === "-" ? -zone : zone,
    second: Number(second ?? 0),
  };
};

const withClock = (date: Parts, time: string | undefined) => {
  if (!time) {
    return combine(date);
  }
  const parts = readClock(time);
  return parts && combine({ ...date, ...parts });
};

/** Weeks start on Monday, and the first one holds January 4. */
const readWeek = (year: number, week: number, weekday: number) => {
  const fourth = new Date(Date.UTC(year, 0, 4));
  const monday = 4 - ((fourth.getUTCDay() + 6) % 7);
  const start = Date.UTC(year, 0, monday + (week - 1) * 7);
  const thursday = new Date(start + 3 * daySeconds * 1000);
  return week >= 1 &&
    weekday >= 1 &&
    weekday <= 7 &&
    thursday.getUTCFullYear() === year
    ? new Date(start + (weekday - 1) * daySeconds * 1000)
    : undefined;
};

const calendar =
  /^(?<year>\d{4})-(?:W(?<week>\d{2})(?:-(?<weekday>\d))?|(?<count>\d{3})|(?<month>\d{1,2})(?:-(?<day>\d{1,2}))?)(?:[Tt ]+(?<time>.+))?$/u;
const readCalendar = (text: string) => {
  const found = calendar.exec(text)?.groups;
  if (!found) {
    return;
  }
  const { count, day, month, time, week, weekday } = found;
  const year = Number(found.year);
  let date: Date | undefined;
  if (week) {
    date = readWeek(year, Number(week), Number(weekday ?? 1));
  } else if (count) {
    date = new Date(Date.UTC(year, 0, Number(count)));
  }
  if (week || count) {
    return date && (week || date.getUTCFullYear() === year)
      ? withClock(
          {
            day: date.getUTCDate(),
            month: date.getUTCMonth() + 1,
            year: date.getUTCFullYear(),
          },
          time
        )
      : undefined;
  }
  return withClock({ day: Number(day ?? 1), month: Number(month), year }, time);
};

const slashed =
  /^(?<month>\d{1,2})\/ ?(?<day>\d{1,2})\/(?<year>\d{4}|\d{2})(?: +(?<time>[\d:]+))?$/u;
const readSlashed = (text: string) => {
  const { day, month, time, year } = slashed.exec(text)?.groups ?? {};
  if (!year) {
    return;
  }
  const short = Number(year) + (Number(year) <= 68 ? 2000 : 1900);
  return withClock(
    {
      day: Number(day),
      month: Number(month),
      year: year.length === 2 ? short : Number(year),
    },
    time
  );
};

const spelled =
  /^(?<month>[a-z]{3}) +(?<day>\d{1,2}), +(?<year>\d{4}) +(?<hour>\d{1,2}):(?<minute>\d{1,2}) +(?<half>am|pm)(?: +(?:gmt|est|utc|edt))?$/iu;
const readSpelled = (text: string) => {
  const found = spelled.exec(text)?.groups;
  if (!found) {
    return;
  }
  const { day, half, hour, minute, month = "", year } = found;
  const isAfternoon = half?.toLowerCase() === "pm";
  return Number(hour) < 1 || Number(hour) > 12
    ? undefined
    : combine({
        day: Number(day),
        hour: (Number(hour) % 12) + (isAfternoon ? 12 : 0),
        minute: Number(minute),
        month: months.indexOf(month.toLowerCase()) + 1,
        year: Number(year),
      });
};

const readText = (text: string) => {
  const { length } = text;
  const hasClock = length >= 11 && length <= 37 && text.includes(":");
  if (!hasClock && !(length >= 6 && length <= 10)) {
    return;
  }
  if (text[4] === "-") {
    return readCalendar(text);
  }
  return text.includes("/") ? readSlashed(text) : readSpelled(text);
};

const numeral = /^[-+]?(?:\d(?:_?\d)*(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/iu;
/** Read a time as Klaviyo's segments do: seconds since 1970, or one of the usual spellings. */
const read = (value: Value): Reading | undefined => {
  const text = isText(value) ? value.trim() : "";
  const number = numeral.test(text) ? Number(text.replaceAll("_", "")) : value;
  if (isNumber(number) && number > firstSecond && number < lastSecond) {
    return {
      day: Math.floor(number / daySeconds),
      moment: Math.round(number * million),
    };
  }
  return text ? readText(text) : undefined;
};

export const readMoment = (value: Value) => read(value)?.moment;
export const readDay = (value: Value) => read(value)?.day;
